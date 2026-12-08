/**
 * Model Context Protocol (MCP) Streamable HTTP エンドポイント。
 *
 * 公式 `@modelcontextprotocol/sdk` の `McpServer` および
 * `WebStandardStreamableHTTPServerTransport` を利用し、Cloudflare Workers 上で
 * 完全ステートレスに動作する Remote MCP サーバーを提供する。
 *
 * 全リクエストに対してパーソナルアクセストークン(PAT)による認証を必須とし、
 * ドキュメントの新規公開(`publish_document`)、更新(`update_document`)、
 * 取得(`get_document`)、および認証情報確認(`whoami`)の4つのツールを公開する。
 *
 * 要求の回数は利用者単位で制限し、`get_document` のパスコード照合はさらに文書ごとに制限する。
 * 1 回の要求で複数回の呼び出しができる JSON-RPC のバッチは受け付けない。
 * カウンタは `CacheRateLimitStore` の制約を持ち、上限は保証しない。
 */

import { Buffer } from 'node:buffer';
import {
  MAX_MCP_CONTENT_BYTES,
  mcpGetDocumentSchema,
  mcpPublishDocumentBaseSchema,
  mcpPublishDocumentSchema,
  mcpUpdateDocumentBaseSchema,
  mcpUpdateDocumentSchema,
  RATE_LIMIT_EXCEEDED_MESSAGE,
  RATE_LIMIT_MCP_REQUEST_LIMIT,
  RATE_LIMIT_MCP_REQUEST_WINDOW_SECONDS,
  RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
  RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
} from '@patto-md/shared';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  readRequestBody,
  requestBodyTooLargeMessage,
  DEFAULT_MAX_REQUEST_BODY_SIZE,
} from '@modelcontextprotocol/sdk/server/requestBody.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono, type Context } from 'hono';
import {
  processAndUploadMcpImages,
  replaceMarkdownAssetPaths,
  resolvePublicUrl,
  rollbackUploadedR2Objects,
  type AssetPathMapping,
  type ProcessedMcpAttachmentRecord,
} from '../lib/mcp.ts';
import { hashPasscode, verifyPasscode } from '../lib/passcode.ts';
import { parseUserId, safelyGetExecutionCtx } from '../lib/pat.ts';
import {
  getExpirationPrefix,
  getR2Text,
  resolveDocumentExpectedPrefix,
  resolveR2FallbackCredentials,
} from '../lib/r2.ts';
import { createDocument, SlugCollisionError } from '../lib/document-store.ts';
import { createPatAuthMiddleware } from '../middlewares/pat-auth.ts';
import {
  checkRateLimit,
  createRateLimitMiddleware,
} from '../middlewares/rate-limit.ts';
import type { AppEnv, AuthenticatedDocument } from '../types.ts';

/** MCP 関連エンドポイントのサブルーター。 */
export const mcpRouter = new Hono<AppEnv>();

/**
 * 画像パスを置換した後の本文が、MCP の本文の上限を超えるかを判定する。
 *
 * 置換で本文は大きくなるため、入力の検査とは別に、保存する直前の本文を検査する。
 *
 * @param markdown - 置換後の Markdown 本文。
 * @returns UTF-8 のバイト数が上限を超える場合は true。
 */
function exceedsStoredContentLimit(markdown: string): boolean {
  return Buffer.byteLength(markdown, 'utf8') > MAX_MCP_CONTENT_BYTES;
}

/** 置換後の本文が上限を超えた場合の、ツールのエラーメッセージ。 */
const REPLACED_CONTENT_TOO_LARGE_MESSAGE = `画像パスを置換した後の本文は最大${MAX_MCP_CONTENT_BYTES / (1024 * 1024)}MiBまでです。`;

mcpRouter.use('*', createPatAuthMiddleware({ required: true }));

// PAT を発行し直して回避できないように、トークンではなく利用者の単位で数える。
mcpRouter.use(
  '*',
  createRateLimitMiddleware<AppEnv>({
    action: 'mcp',
    limit: RATE_LIMIT_MCP_REQUEST_LIMIT,
    windowSeconds: RATE_LIMIT_MCP_REQUEST_WINDOW_SECONDS,
    keyGenerator: (c) => (c as Context<AppEnv>).get('patUser')!.userId,
  }),
);

/**
 * GET リクエストの拒否ハンドラー。
 *
 * 本サーバーは Cloudflare Workers の完全ステートレス運用を維持するため、
 * 常時持続ストリーム(SSE)を排し、Streamable HTTP POST のみを受け付ける。
 */
mcpRouter.get('/', (c) => {
  return c.text(
    'Method Not Allowed: patto-md MCP はステートレス HTTP POST のみ対応しています。',
    405,
  );
});

/**
 * リクエストの `Accept` ヘッダーを検証し、SDK 要件を満たすよう補完した `Request` を構築する。
 *
 * `@modelcontextprotocol/sdk` の `WebStandardStreamableHTTPServerTransport` は、
 * POST リクエスト時に `Accept` ヘッダーへ `application/json` と `text/event-stream` の
 * 双方が含まれていることを要求する。各種クライアントの実装差異を吸収するため、
 * 不足している場合はヘッダーを安全に補完する。
 *
 * @param req - クライアントからの生のリクエスト。
 * @returns 補正済み `Request` インスタンス。
 */
function normalizeMcpRequest(req: Request): Request {
  const accept = req.headers.get('accept') || '';
  const needsJson = !accept.includes('application/json');
  const needsSse = !accept.includes('text/event-stream');

  if (!needsJson && !needsSse) {
    return req;
  }

  const newHeaders = new Headers(req.headers);
  newHeaders.set('accept', 'application/json, text/event-stream');

  return new Request(req, { headers: newHeaders });
}

/** 本文の読み取り結果。失敗時は、そのまま返せる応答を持つ。 */
type McpMessageResult = { message: unknown } | { errorResponse: Response };

/** JSON-RPC 2.0 のエラー応答を作る。 */
function jsonRpcError(status: number, code: number, message: string): Response {
  return Response.json(
    { jsonrpc: '2.0', error: { code, message }, id: null },
    { status },
  );
}

/**
 * 本文を読み取り、単一の JSON-RPC メッセージとして解析する。
 *
 * バッチ(配列)は、内包する呼び出しが並行に実行され、回数の制限をすり抜けるため拒否する。
 * 大きさの上限は SDK の既定値で、解析済みの値を渡すと SDK は検査しないため、ここで適用する。
 *
 * @param req - クライアントからのリクエスト。本文は消費される。
 * @returns 解析した値。大きさの超過、不正な JSON、バッチの場合はエラー応答。
 */
async function readMcpMessage(req: Request): Promise<McpMessageResult> {
  const body = await readRequestBody(req);
  if (body.tooLarge) {
    return {
      errorResponse: jsonRpcError(
        413,
        -32000,
        requestBodyTooLargeMessage(DEFAULT_MAX_REQUEST_BODY_SIZE),
      ),
    };
  }

  let message: unknown;
  try {
    message = JSON.parse(body.text);
  } catch {
    return {
      errorResponse: jsonRpcError(400, -32700, 'Parse error: Invalid JSON'),
    };
  }

  if (Array.isArray(message)) {
    return {
      errorResponse: jsonRpcError(
        400,
        -32600,
        'JSON-RPC のバッチには対応していません。',
      ),
    };
  }

  return { message };
}

/**
 * MCP リクエスト処理ハンドラー。
 *
 * リクエスト毎に使い捨ての `McpServer` および `WebStandardStreamableHTTPServerTransport` を構築し、
 * 単一の JSON-RPC 2.0 リクエストを処理してレスポンスを返却する。
 * バッチは 400、大きすぎる本文は 413 になる。
 */
mcpRouter.post('/', async (c) => {
  const patUser = c.get('patUser');
  if (!patUser) {
    return c.json(
      {
        error: {
          message: 'PAT認可情報が解決されていません。',
        },
      },
      401,
    );
  }

  // 本文を読んだ後は `Request` を作り直せないため、ヘッダーの補完を先に済ませる。
  const reqToHandle = normalizeMcpRequest(c.req.raw);
  const parsed = await readMcpMessage(reqToHandle);
  if ('errorResponse' in parsed) {
    return parsed.errorResponse;
  }

  const server = new McpServer({
    name: 'patto-md',
    version: '1.0.0',
  });

  server.registerTool(
    'publish_document',
    {
      description:
        'Markdownドキュメントおよび添付画像を patto-md へ新規公開し、閲覧用パーマリンクURLを発行します。',
      inputSchema: mcpPublishDocumentBaseSchema.shape,
    },
    async (params) => {
      if (!patUser.scopes.includes('documents:write')) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: '操作に必要な権限(スコープ: documents:write)がありません。',
            },
          ],
        };
      }

      const parseResult = mcpPublishDocumentSchema.safeParse(params);
      if (!parseResult.success) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text:
                parseResult.error.issues[0]?.message ??
                '入力パラメータの検証に失敗しました。',
            },
          ],
        };
      }

      const {
        title,
        content,
        description,
        expiration,
        visibility,
        passcode,
        images = [],
      } = parseResult.data;

      const expectedPrefix = getExpirationPrefix(expiration);
      const docUuid = crypto.randomUUID();
      const contentR2Key = `${expectedPrefix}uploads/${docUuid}/content.md`;
      const createdAt = new Date().toISOString();

      let pathMappings: AssetPathMapping[] = [];
      let attachmentRecords: ProcessedMcpAttachmentRecord[] = [];
      let uploadedImageKeys: string[] = [];

      if (images.length > 0) {
        const uploadResult = await processAndUploadMcpImages(
          c.env.BUCKET,
          images,
          expectedPrefix,
        );

        if (!uploadResult.success) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: uploadResult.error,
              },
            ],
          };
        }

        pathMappings = uploadResult.data.pathMappings;
        attachmentRecords = uploadResult.data.attachmentRecords;
        uploadedImageKeys = uploadResult.data.uploadedR2Keys;
      }

      const finalMarkdown = replaceMarkdownAssetPaths(content, pathMappings);

      if (exceedsStoredContentLimit(finalMarkdown)) {
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return {
          isError: true,
          content: [{ type: 'text', text: REPLACED_CONTENT_TOO_LARGE_MESSAGE }],
        };
      }

      try {
        await c.env.BUCKET.put(contentR2Key, finalMarkdown, {
          httpMetadata: { contentType: 'text/markdown; charset=utf-8' },
        });
      } catch (error) {
        console.error('MCP 本文保存エラー:', error);
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'Markdown 本文の保存処理中にエラーが発生しました。',
            },
          ],
        };
      }

      const parsedUser = parseUserId(patUser.userId);
      const ownerUserId = parsedUser?.providerUserId ?? null;
      const ownerProvider = parsedUser?.provider ?? null;

      let createResult;
      try {
        createResult = await createDocument(c.env.DB, {
          title,
          description,
          contentR2Key,
          expiration,
          visibility,
          passcode,
          ownerUserId,
          ownerProvider,
          attachments: attachmentRecords,
          createdAt,
        });
      } catch (error) {
        await rollbackUploadedR2Objects(c.env.BUCKET, [
          ...uploadedImageKeys,
          contentR2Key,
        ]);

        if (error instanceof SlugCollisionError) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'ドキュメントIDの採番に失敗しました。時間をおいて再試行してください。',
              },
            ],
          };
        }

        console.error('MCP D1 書き込みエラー:', error);
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'ドキュメント情報の永続化に失敗しました。',
            },
          ],
        };
      }

      const publicUrl = resolvePublicUrl(
        c.req.url,
        c.env.FRONTEND_ORIGIN,
        createResult.slug,
      );

      return {
        content: [
          {
            type: 'text',
            text: [
              'ドキュメントを正常に公開しました。',
              '',
              `- タイトル: ${title}`,
              `- 公開URL: ${publicUrl}`,
              `- ドキュメントID: ${createResult.slug}`,
              `- 公開範囲: ${visibility}`,
              `- 有効期限: ${createResult.expiresAt ?? '無期限'}`,
              images.length > 0 ? `- 添付画像数: ${images.length}件` : null,
              '',
              'このパーマリンクを共有することでWebブラウザから閲覧可能です。',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'update_document',
    {
      description:
        '既存のドキュメントの Markdown 本文やタイトル、メタデータを更新します。自身の PAT で作成したドキュメントのみ更新可能です。',
      inputSchema: mcpUpdateDocumentBaseSchema.shape,
    },
    async (params) => {
      if (!patUser.scopes.includes('documents:write')) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: '操作に必要な権限(スコープ: documents:write)がありません。',
            },
          ],
        };
      }

      const parseResult = mcpUpdateDocumentSchema.safeParse(params);
      if (!parseResult.success) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text:
                parseResult.error.issues[0]?.message ??
                '入力パラメータの検証に失敗しました。',
            },
          ],
        };
      }

      const {
        id,
        content,
        title,
        description,
        visibility,
        passcode,
        images = [],
      } = parseResult.data;

      const doc = await c.env.DB.prepare('SELECT * FROM documents WHERE id = ?')
        .bind(id)
        .first<AuthenticatedDocument>();

      if (!doc || doc.status === 'deleted') {
        return {
          isError: true,
          content: [{ type: 'text', text: 'ドキュメントが見つかりません。' }],
        };
      }

      if (doc.status === 'suspended') {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'このドキュメントは規約違反または通報により凍結されています。',
            },
          ],
        };
      }

      if (doc.expires_at && new Date(doc.expires_at).getTime() < Date.now()) {
        return {
          isError: true,
          content: [
            { type: 'text', text: 'このドキュメントは有効期限切れです。' },
          ],
        };
      }

      const parsedUser = parseUserId(patUser.userId);
      if (
        !parsedUser ||
        doc.owner_user_id !== parsedUser.providerUserId ||
        doc.owner_provider !== parsedUser.provider
      ) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'このドキュメントの更新権限がありません(所有者が一致しません)。',
            },
          ],
        };
      }

      const expectedPrefix = resolveDocumentExpectedPrefix(doc);
      let pathMappings: AssetPathMapping[] = [];
      let newAttachments: ProcessedMcpAttachmentRecord[] = [];
      let uploadedImageKeys: string[] = [];

      if (images.length > 0) {
        const uploadResult = await processAndUploadMcpImages(
          c.env.BUCKET,
          images,
          expectedPrefix,
        );

        if (!uploadResult.success) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: uploadResult.error,
              },
            ],
          };
        }

        pathMappings = uploadResult.data.pathMappings;
        newAttachments = uploadResult.data.attachmentRecords;
        uploadedImageKeys = uploadResult.data.uploadedR2Keys;
      }

      const finalMarkdown = replaceMarkdownAssetPaths(content, pathMappings);

      if (exceedsStoredContentLimit(finalMarkdown)) {
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return {
          isError: true,
          content: [{ type: 'text', text: REPLACED_CONTENT_TOO_LARGE_MESSAGE }],
        };
      }

      try {
        await c.env.BUCKET.put(doc.content_r2_key, finalMarkdown, {
          httpMetadata: { contentType: 'text/markdown; charset=utf-8' },
        });
      } catch (error) {
        console.error('MCP 本文更新エラー:', error);
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return {
          isError: true,
          content: [
            { type: 'text', text: 'Markdown 本文の更新に失敗しました。' },
          ],
        };
      }

      const nextTitle = title !== undefined ? title : doc.title;
      const nextDescription =
        description !== undefined ? description || null : doc.description;
      const nextVisibility =
        visibility !== undefined ? visibility : doc.visibility;

      let nextPasscodeHash = doc.passcode_hash;
      if (visibility === 'protected' && passcode) {
        nextPasscodeHash = await hashPasscode(passcode);
      } else if (visibility && visibility !== 'protected') {
        nextPasscodeHash = null;
      }

      if (nextVisibility === 'protected' && !nextPasscodeHash) {
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: '公開範囲を protected に設定する場合は、パスコードの指定が必須です。',
            },
          ],
        };
      }

      const updatedAt = new Date().toISOString();

      const updateDocStatement = c.env.DB.prepare(
        `UPDATE documents SET
          title = ?,
          description = ?,
          visibility = ?,
          passcode_hash = ?,
          updated_at = ?
        WHERE id = ?`,
      ).bind(
        nextTitle,
        nextDescription,
        nextVisibility,
        nextPasscodeHash,
        updatedAt,
        id,
      );

      const existingAttachments = await c.env.DB.prepare(
        'SELECT id, r2_key FROM attachments WHERE document_id = ?',
      )
        .bind(id)
        .all<{ id: string; r2_key: string }>();

      const unusedAttachmentIds: string[] = [];
      for (const att of existingAttachments.results ?? []) {
        if (!finalMarkdown.includes(att.r2_key)) {
          unusedAttachmentIds.push(att.id);
        }
      }

      const deleteUnusedStatements = unusedAttachmentIds.map((attId) =>
        c.env.DB.prepare('DELETE FROM attachments WHERE id = ?').bind(attId),
      );

      const attachmentStatements = newAttachments.map((att) => {
        return c.env.DB.prepare(
          `INSERT INTO attachments (
            id,
            document_id,
            file_name,
            file_size,
            mime_type,
            r2_key,
            created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          att.id,
          id,
          att.fileName,
          att.fileSize,
          att.mimeType,
          att.r2Key,
          updatedAt,
        );
      });

      try {
        await c.env.DB.batch([
          updateDocStatement,
          ...deleteUnusedStatements,
          ...attachmentStatements,
        ]);
      } catch (error) {
        console.error('MCP D1 更新エラー:', error);
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return {
          isError: true,
          content: [
            { type: 'text', text: 'ドキュメント情報の更新に失敗しました。' },
          ],
        };
      }

      const publicUrl = resolvePublicUrl(c.req.url, c.env.FRONTEND_ORIGIN, id);

      return {
        content: [
          {
            type: 'text',
            text: [
              'ドキュメントを正常に更新しました。',
              '',
              `- タイトル: ${nextTitle}`,
              `- 公開URL: ${publicUrl}`,
              `- 更新日時: ${updatedAt}`,
            ].join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'get_document',
    {
      description:
        '指定されたドキュメントの Markdown 本文原本およびメタデータ、添付ファイル一覧を取得します。',
      inputSchema: mcpGetDocumentSchema.shape,
    },
    async (params) => {
      if (!patUser.scopes.includes('documents:read')) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: '操作に必要な権限(スコープ: documents:read)がありません。',
            },
          ],
        };
      }

      const { id, passcode } = params;

      const doc = await c.env.DB.prepare('SELECT * FROM documents WHERE id = ?')
        .bind(id)
        .first<AuthenticatedDocument>();

      if (!doc || doc.status === 'deleted') {
        return {
          isError: true,
          content: [{ type: 'text', text: 'ドキュメントが見つかりません。' }],
        };
      }

      if (doc.status === 'suspended') {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'このドキュメントは規約違反または通報により凍結されています。',
            },
          ],
        };
      }

      if (doc.expires_at && new Date(doc.expires_at).getTime() < Date.now()) {
        return {
          isError: true,
          content: [
            { type: 'text', text: 'このドキュメントは有効期限切れです。' },
          ],
        };
      }

      if (doc.visibility === 'protected') {
        const parsedUser = parseUserId(patUser.userId);
        const isOwner =
          parsedUser &&
          doc.owner_user_id === parsedUser.providerUserId &&
          doc.owner_provider === parsedUser.provider;

        if (!isOwner) {
          if (!passcode) {
            return {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: 'このドキュメントはパスコードで保護されています。パスコードを指定してください。',
                },
              ],
            };
          }

          // 総当たりを抑えるため、成否を問わず、利用者と文書の組ごとに照合の回数を数える。
          const { allowed } = await checkRateLimit({
            action: 'mcp-verify-passcode',
            key: `${patUser.userId}:${id}`,
            limit: RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
            windowSeconds: RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
            executionCtx: safelyGetExecutionCtx(c) as
              ExecutionContext | undefined,
          });
          if (!allowed) {
            return {
              isError: true,
              content: [{ type: 'text', text: RATE_LIMIT_EXCEEDED_MESSAGE }],
            };
          }

          const isValid = await verifyPasscode(
            passcode,
            doc.passcode_hash || '',
          );
          if (!isValid) {
            return {
              isError: true,
              content: [
                { type: 'text', text: 'パスコードが正しくありません。' },
              ],
            };
          }
        }
      }

      const r2Creds = resolveR2FallbackCredentials(c.env);

      const markdownText = await getR2Text(
        c.env.BUCKET,
        doc.content_r2_key,
        r2Creds,
      );

      if (markdownText === null) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'ドキュメントの本文データが見つかりません。',
            },
          ],
        };
      }

      const attachments = await c.env.DB.prepare(
        'SELECT id, file_name, file_size, mime_type, r2_key, created_at FROM attachments WHERE document_id = ?',
      )
        .bind(id)
        .all<{
          id: string;
          file_name: string;
          file_size: number;
          mime_type: string;
          r2_key: string;
          created_at: string;
        }>();

      const attachmentList = (attachments.results || []).map((att) => ({
        fileName: att.file_name,
        fileSize: att.file_size,
        mimeType: att.mime_type,
        assetUrl: `/api/assets/${att.r2_key}`,
      }));

      const publicUrl = resolvePublicUrl(c.req.url, c.env.FRONTEND_ORIGIN, id);

      return {
        content: [
          {
            type: 'text',
            text: [
              `# ${doc.title}`,
              '',
              `- ドキュメントID: ${doc.id}`,
              `- 公開URL: ${publicUrl}`,
              `- 公開範囲: ${doc.visibility}`,
              `- 作成日時: ${doc.created_at}`,
              `- 更新日時: ${doc.updated_at}`,
              doc.expires_at
                ? `- 有効期限: ${doc.expires_at}`
                : '- 有効期限: 無期限',
              doc.description ? `- 概要: ${doc.description}` : null,
              attachmentList.length > 0
                ? `- 添付ファイル数: ${attachmentList.length}件`
                : null,
              '',
              '--- 本文開始 ---',
              markdownText,
              '--- 本文終了 ---',
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'whoami',
    {
      description:
        '現在設定されているPATトークンの所有者情報および認可スコープ一覧を取得します。',
      inputSchema: {},
    },
    async () => {
      const parsedUser = parseUserId(patUser.userId);
      return {
        content: [
          {
            type: 'text',
            text: [
              `ユーザーID: ${patUser.userId}`,
              `トークン名: ${patUser.name}`,
              parsedUser ? `認証プロバイダ: ${parsedUser.provider}` : null,
              `認可スコープ: ${patUser.scopes.join(', ')}`,
            ]
              .filter(Boolean)
              .join('\n'),
          },
        ],
      };
    },
  );

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });

  await server.connect(transport);

  return transport.handleRequest(reqToHandle, {
    parsedBody: parsed.message,
  });
});
