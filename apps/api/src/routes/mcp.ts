/**
 * Model Context Protocol (MCP) Streamable HTTP エンドポイント。
 *
 * 公式 `@modelcontextprotocol/sdk` の `McpServer` および
 * `WebStandardStreamableHTTPServerTransport` を利用し、Cloudflare Workers 上で
 * 完全ステートレスに動作する Remote MCP サーバーを提供する。
 *
 * 全リクエストに対してパーソナルアクセストークン(PAT)による認証を必須とし、
 * ドキュメントの新規公開(`publish_document`)、更新(`update_document`)、
 * 取得(`get_document`)、文書の一覧(`list_documents`)、タグの一覧(`list_tags`)、フォルダの一覧(`list_folders`)、フォルダの作成と変更(`manage_folder`)、フォルダのタグの削除(`remove_folder_tag`)、削除(`delete_document`)、および認証情報確認(`whoami`)のツールを公開する。
 *
 * 要求の回数は利用者単位で制限し、`get_document` のパスコード照合はさらに文書ごとに制限する。
 * 1 回の要求で複数回の呼び出しができる JSON-RPC のバッチは受け付けない。
 * カウンタは `CacheRateLimitStore` の制約を持ち、上限は保証しない。
 */

import { Buffer } from 'node:buffer';
import {
  calculateGraceEndsAt,
  EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE,
  type FolderRecord,
  resolveExpiryState,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_FOLDERS_PER_OWNER,
  MAX_MCP_CONTENT_BYTES,
  MAX_TAG_COUNT_LIMIT,
  MAX_TOTAL_FILE_SIZE,
  mcpDeleteDocumentSchema,
  mcpGetDocumentSchema,
  mcpListDocumentsBaseSchema,
  mcpListDocumentsSchema,
  mcpListFoldersSchema,
  mcpListTagsSchema,
  MCP_LIST_DEFAULT_LIMIT,
  mcpManageFolderBaseSchema,
  mcpRemoveFolderTagSchema,
  mcpManageFolderSchema,
  mcpPublishDocumentBaseSchema,
  mcpPublishDocumentSchema,
  mcpUpdateDocumentBaseSchema,
  mcpUpdateDocumentSchema,
  RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
  RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
  RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
  RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
  RATE_LIMIT_EXCEEDED_MESSAGE,
  RATE_LIMIT_FOLDER_CREATE_LIMIT,
  RATE_LIMIT_FOLDER_CREATE_WINDOW_SECONDS,
  RATE_LIMIT_FOLDER_UPDATE_LIMIT,
  RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
  RATE_LIMIT_MCP_REQUEST_LIMIT,
  RATE_LIMIT_MCP_REQUEST_WINDOW_SECONDS,
  RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
  RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
  tagCountQuerySchema,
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
  formatImageWarnings,
  isAssetReferenced,
  replaceMarkdownAssetPaths,
  resolvePublicUrl,
  rollbackUploadedR2Objects,
  type AssetPathMapping,
  type ProcessedMcpAttachmentRecord,
} from '../lib/mcp/mcp.ts';
import { revokeCollabSessions } from '../collab/collab-revoke.ts';
import {
  COLLAB_ACTIVE_MESSAGE,
  COLLAB_LEASE_FREE_SQL,
  isCollabLeaseActive,
} from '../collab/collab-lease.ts';
import { NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE } from '../lib/policy/expiration-policy.ts';
import {
  checkOwnerStorageQuota,
  type DocumentOwner,
  type StorageAddition,
} from '../lib/storage/storage-quota.ts';
import {
  FOLDER_TAG_LIMIT_MESSAGE,
  FolderDepthError,
  FolderLimitError,
  FolderNotFoundError,
  FolderParentInvalidError,
  FolderSlugTakenError,
  FolderStaleError,
  isFolderTagLimitError,
} from '../lib/folders/errors.ts';
import { isForeignKeyError } from '../lib/d1-errors.ts';
import {
  findFolderById,
  findFolderBySlug,
  listFolders,
  resolveAccessRoot,
} from '../lib/folders/read.ts';
import {
  createFolder,
  removeTagFromFolderDocuments,
  updateFolder,
} from '../lib/folders/write.ts';
import {
  buildManagedScope,
  listManagedDocuments,
} from '../lib/documents/managed-documents.ts';
import { countTags } from '../lib/documents/tag-counts.ts';
import {
  formatFolder,
  formatManagedDocument,
  formatPageSummary,
  toSingleLine,
} from '../lib/mcp/mcp-format.ts';
import { isEditAllowedInFolder } from '../lib/policy/edit-scope.ts';
import { authorizeFolderPost } from '../lib/folders/folder-access.ts';
import {
  INVALID_SITE_CONFIG_RESPONSE_MESSAGE,
  InvalidSiteConfigError,
} from '../lib/policy/site-config.ts';
import {
  MANAGE_FOLDER_GUIDANCE,
  REMOVE_FOLDER_TAG_GUIDANCE,
  MCP_SERVER_INSTRUCTIONS,
  PUBLISH_GUIDANCE,
  UPDATE_GUIDANCE,
} from '../lib/mcp/mcp-guidance.ts';
import { resolveFrontendOrigin } from '../lib/http/origin.ts';
import {
  buildRevisionStatements,
  discardRevisionObjects,
  prepareRevision,
  resolveRevisionActor,
  type PreparedRevision,
} from '../lib/documents/document-revisions.ts';
import { hashPasscode, verifyPasscode } from '../lib/auth/passcode.ts';
import { parseUserId, safelyGetExecutionCtx } from '../lib/auth/pat.ts';
import {
  createUniqueR2Key,
  getExpirationPrefix,
  getR2Text,
  resolveDocumentExpectedPrefix,
  resolveR2FallbackCredentials,
} from '../lib/storage/r2.ts';
import {
  createDocument,
  findReferencedR2Keys,
  SlugCollisionError,
} from '../lib/documents/document-store.ts';
import { discardDetachedOgpImages } from '../lib/documents/ogp-image.ts';
import { checkRateLimit } from '../lib/http/rate-limit.ts';
import { createPatAuthMiddleware } from '../middlewares/pat-auth.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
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

/**
 * D1 の更新が例外を返した後に、文書が指定の本文キーを指しているかを読み直す。
 *
 * 例外は、更新が確定した後に届くこともある。確定していれば、そのキーの本文は公開中であり削除できない。
 *
 * @param db - D1 のバインディング。
 * @param documentId - 文書 ID。
 * @param contentKey - 更新で書き込んだ本文キー。
 * @returns 指していれば true、指していなければ false、読み直しに失敗した場合は null。
 */
async function confirmContentKey(
  db: D1Database,
  documentId: string,
  contentKey: string,
): Promise<boolean | null> {
  try {
    const current = await db
      .prepare('SELECT content_r2_key FROM documents WHERE id = ?')
      .bind(documentId)
      .first<{ content_r2_key: string }>();
    return current?.content_r2_key === contentKey;
  } catch (error) {
    console.error('MCP D1 更新後の読み直しエラー:', error);
    return null;
  }
}

/** 置換後の本文が上限を超えた場合の、ツールのエラーメッセージ。 */
const REPLACED_CONTENT_TOO_LARGE_MESSAGE = `画像パスを置換した後の本文は最大${MAX_MCP_CONTENT_BYTES / (1024 * 1024)}MiBまでです。`;

/**
 * フォルダへの投稿の可否を確かめ、拒否する場合はツールのエラーの文言を返す。
 *
 * REST と同じ判定 (`authorizeFolderPost`) を使う。拒否の応答の本文から、文言を取り出す。
 * パスコード保護のフォルダへ、所有者以外が投稿する場合は、MCP ではパスコードを照合できない。
 *
 * @param c - 要求のコンテキスト。
 * @param folder - 投稿先のフォルダ。
 * @returns 投稿できる場合は `null`。できない場合は、エラーの文言。
 */
async function findFolderPostError(
  c: Context<AppEnv>,
  folder: FolderRecord,
): Promise<string | null> {
  const check = await authorizeFolderPost(c, folder);
  if (check.ok) {
    return null;
  }
  let message = 'このフォルダへ投稿する権限がありません。';
  try {
    const body = (await check.response.json()) as {
      error?: { message?: string };
    };
    message = body.error?.message ?? message;
  } catch {
    // 本文を読めない場合は、既定の文言を使う。
  }
  return check.response.status === 401
    ? `${message} MCP からはパスコードを照合できないため、ブラウザから操作するか、フォルダの所有者に依頼してください。`
    : message;
}

/**
 * 編集を保護フォルダに限る設定で、指定のフォルダでの作成と編集が許されない場合に、ツールのエラーの文言を返す。
 *
 * REST と同じ判定 (`isEditAllowedInFolder`) を使う。編集をフォルダで制限していなければ `null` を返し、D1 を読まない。
 * 設定の値が不正な場合は、許可に倒さずエラーの文言を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param folderId - 文書が所属する (所属させる) フォルダの ID。所属しない場合は `null`。
 * @returns 許される場合は `null`。許されない場合と確かめられない場合は、エラーの文言。
 */
async function findEditScopeError(
  c: Context<AppEnv>,
  folderId: string | null | undefined,
): Promise<string | null> {
  try {
    return (await isEditAllowedInFolder(c.env, folderId))
      ? null
      : EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE;
  } catch (error) {
    if (error instanceof InvalidSiteConfigError) {
      console.error('サイト設定の解決に失敗:', error);
      return INVALID_SITE_CONFIG_RESPONSE_MESSAGE;
    }
    console.error('MCP フォルダの編集の範囲の確認エラー:', error);
    return 'フォルダの編集の範囲の確認に失敗しました。';
  }
}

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

  const server = new McpServer(
    {
      name: 'patto-md',
      version: '1.0.0',
    },
    { instructions: MCP_SERVER_INSTRUCTIONS },
  );

  server.registerTool(
    'publish_document',
    {
      description: `Markdownドキュメントおよび添付画像を patto-md へ新規公開し、閲覧用パーマリンクURLを発行します。folderId でフォルダへ所属させ、tags でタグを付けられます。${PUBLISH_GUIDANCE}`,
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

      // 保存の回数を、REST と同じ値で利用者ごとに数える。MCP 全体の制限は、書き込みに対して緩い。
      const { allowed } = await checkRateLimit({
        action: 'mcp-publish-document',
        key: patUser.userId,
        limit: RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
        windowSeconds: RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return {
          isError: true,
          content: [{ type: 'text', text: RATE_LIMIT_EXCEEDED_MESSAGE }],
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
        folderId: requestedFolderId,
        tags,
      } = parseResult.data;

      const parsedUser = parseUserId(patUser.userId);
      const ownerUserId = parsedUser?.providerUserId ?? null;
      const ownerProvider = parsedUser?.provider ?? null;

      // 編集を保護フォルダに限る設定では、保護フォルダの外への公開を、R2 への保存より前に断る。
      const publishScopeError = await findEditScopeError(c, requestedFolderId);
      if (publishScopeError) {
        return {
          isError: true,
          content: [{ type: 'text', text: publishScopeError }],
        };
      }

      // 投稿先のフォルダは、R2 への保存より前に確かめる。投稿できない要求で、画像を保存しない。
      let folder: FolderRecord | null = null;
      if (requestedFolderId) {
        try {
          folder = await findFolderById(c.env.DB, requestedFolderId);
        } catch (error) {
          console.error('MCP フォルダ参照エラー:', error);
          return {
            isError: true,
            content: [
              { type: 'text', text: 'フォルダ情報の参照に失敗しました。' },
            ],
          };
        }
        if (!folder) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'フォルダが見つかりません。' }],
          };
        }
        let postError: string | null;
        try {
          postError = await findFolderPostError(c, folder);
        } catch (error) {
          console.error('MCP フォルダの投稿権限の確認エラー:', error);
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'フォルダの投稿権限の確認に失敗しました。',
              },
            ],
          };
        }
        if (postError) {
          return {
            isError: true,
            content: [{ type: 'text', text: postError }],
          };
        }
      }

      // 無期限の文書は R2 のライフサイクルで消えないため、所有者を特定できる場合に限る。
      if (expiration === 'never' && !ownerUserId) {
        return {
          isError: true,
          content: [
            { type: 'text', text: NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE },
          ],
        };
      }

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

      const replacement = replaceMarkdownAssetPaths(content, pathMappings);
      const finalMarkdown = replacement.content;

      if (exceedsStoredContentLimit(finalMarkdown)) {
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return {
          isError: true,
          content: [{ type: 'text', text: REPLACED_CONTENT_TOO_LARGE_MESSAGE }],
        };
      }

      /** 本文の大きさ (バイト)。 */
      const contentSize = Buffer.byteLength(finalMarkdown, 'utf8');

      // 所有者のいる文書は、保存容量と文書数の上限を確かめる。超える場合は、保存した画像を消す。
      if (ownerUserId && ownerProvider) {
        const quotaError = await findMcpStorageQuotaError(
          c.env.DB,
          { ownerProvider, ownerUserId },
          {
            documents: 1,
            bytes:
              contentSize +
              attachmentRecords.reduce((sum, att) => sum + att.fileSize, 0),
          },
        );
        if (quotaError) {
          await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
          return {
            isError: true,
            content: [{ type: 'text', text: quotaError }],
          };
        }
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

      let createResult;
      try {
        createResult = await createDocument(c.env.DB, {
          title,
          description,
          contentR2Key,
          contentSize,
          expiration,
          visibility,
          passcode,
          ownerUserId,
          ownerProvider,
          attachments: attachmentRecords,
          folderId: folder?.id,
          tags,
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

        // 確認の後にフォルダが削除された場合は、外部キーの違反になる。
        if (folder && isForeignKeyError(error)) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'フォルダが見つかりません。' }],
          };
        }

        if (isFolderTagLimitError(error)) {
          return {
            isError: true,
            content: [{ type: 'text', text: FOLDER_TAG_LIMIT_MESSAGE }],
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
              `- 更新日時: ${createResult.updatedAt}`,
              `- 公開範囲: ${visibility}`,
              `- 有効期限: ${createResult.expiresAt ?? '無期限'}`,
              folder
                ? `- フォルダ: ${toSingleLine(folder.title)} (ID: ${folder.id})`
                : null,
              tags && tags.length > 0 ? `- タグ: ${tags.join(', ')}` : null,
              images.length > 0 ? `- 添付画像数: ${images.length}件` : null,
              '',
              'このパーマリンクを共有することでWebブラウザから閲覧可能です。',
              ...formatImageWarnings(replacement),
            ]
              .filter((line) => line !== null)
              .join('\n'),
          },
        ],
      };
    },
  );

  server.registerTool(
    'update_document',
    {
      description: `既存のドキュメントの Markdown 本文やタイトル、メタデータを更新します。folderId でフォルダを移し、tags でタグを置き換えられます。自分が所有するドキュメントのみ更新可能です。${UPDATE_GUIDANCE}`,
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

      // 保存の回数を、REST と同じ値で利用者ごとに数える。MCP 全体の制限は、書き込みに対して緩い。
      const { allowed } = await checkRateLimit({
        action: 'mcp-update-document',
        key: patUser.userId,
        limit: RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
        windowSeconds: RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return {
          isError: true,
          content: [{ type: 'text', text: RATE_LIMIT_EXCEEDED_MESSAGE }],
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
        folderId: requestedFolderId,
        tags,
        expectedUpdatedAt,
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

      // 編集を保護フォルダに限る設定では、保護フォルダの外の文書は更新できない。
      const updateScopeError = await findEditScopeError(c, doc.folder_id);
      if (updateScopeError) {
        return {
          isError: true,
          content: [{ type: 'text', text: updateScopeError }],
        };
      }

      // 同時編集中は、本文のキーを変える更新を断る。部屋が基準にした本文を、部屋の外から書き換えさせない。
      if (isCollabLeaseActive(doc.collab_until)) {
        return {
          isError: true,
          content: [{ type: 'text', text: COLLAB_ACTIVE_MESSAGE }],
        };
      }

      // 取得の後に他の更新があった場合は、保存より前に断る。現在の更新日時は返さず、取得し直させる。
      if (
        expectedUpdatedAt !== undefined &&
        expectedUpdatedAt !== doc.updated_at
      ) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'ドキュメントが、取得の後に更新されています。get_document で最新の内容を取得し直し、他の更新を反映してから更新してください。',
            },
          ],
        };
      }

      // 移動先のフォルダは、R2 への保存より前に確かめる。現在と同じフォルダへは、投稿の権限を確かめない。
      const currentFolderId = doc.folder_id ?? null;
      let nextFolderId = currentFolderId;
      let targetFolder: FolderRecord | null = null;
      if (requestedFolderId !== undefined) {
        nextFolderId = requestedFolderId;
        // 保護フォルダの外へは移せない。
        if (requestedFolderId !== currentFolderId) {
          const moveScopeError = await findEditScopeError(c, requestedFolderId);
          if (moveScopeError) {
            return {
              isError: true,
              content: [{ type: 'text', text: moveScopeError }],
            };
          }
        }
        if (
          requestedFolderId !== null &&
          requestedFolderId !== currentFolderId
        ) {
          try {
            targetFolder = await findFolderById(c.env.DB, requestedFolderId);
            if (!targetFolder) {
              return {
                isError: true,
                content: [{ type: 'text', text: 'フォルダが見つかりません。' }],
              };
            }
            const postError = await findFolderPostError(c, targetFolder);
            if (postError) {
              return {
                isError: true,
                content: [{ type: 'text', text: postError }],
              };
            }
          } catch (error) {
            console.error('MCP フォルダの移動先の確認エラー:', error);
            return {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: 'フォルダの移動先の確認に失敗しました。',
                },
              ],
            };
          }
        }
      }

      const nextTitle = title !== undefined ? title : doc.title;
      const nextDescription =
        description !== undefined ? description || null : doc.description;
      const nextVisibility =
        visibility !== undefined ? visibility : doc.visibility;

      // OGP 画像には題名と説明が描かれている。これらが変わる更新と、保護への切り替えでは、画像を外す。
      // MCP は画像を生成できないため、古い題名の画像を残さない。
      const oldOgpKey = doc.ogp_image_key ?? null;
      const dropsOgpImage =
        oldOgpKey !== null &&
        (nextTitle !== doc.title ||
          nextDescription !== (doc.description || null) ||
          nextVisibility === 'protected');

      // 更新後の公開範囲が protected なら、公開範囲を省いた更新でもパスコードを変える。
      let nextPasscodeHash = doc.passcode_hash;
      if (nextVisibility === 'protected' && passcode) {
        nextPasscodeHash = await hashPasscode(passcode);
      } else if (visibility && visibility !== 'protected') {
        nextPasscodeHash = null;
      }

      // 拒否する要求で画像や本文を保存しないように、保存より前に検査する。
      if (nextVisibility === 'protected' && !nextPasscodeHash) {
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

      const replacement = replaceMarkdownAssetPaths(content, pathMappings);
      const finalMarkdown = replacement.content;

      if (exceedsStoredContentLimit(finalMarkdown)) {
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return {
          isError: true,
          content: [{ type: 'text', text: REPLACED_CONTENT_TOO_LARGE_MESSAGE }],
        };
      }

      const existingAttachments = await c.env.DB.prepare(
        'SELECT id, r2_key, file_size FROM attachments WHERE document_id = ?',
      )
        .bind(id)
        .all<{ id: string; r2_key: string; file_size: number }>();

      /** 新しい本文が参照しない既存の添付。更新で外す。 */
      const unusedAttachments = (existingAttachments.results ?? []).filter(
        (att) => !isAssetReferenced(finalMarkdown, att.r2_key),
      );
      /** 新しい本文の大きさ (バイト)。 */
      const contentSize = Buffer.byteLength(finalMarkdown, 'utf8');
      /** 更新後も残す既存の添付。 */
      const keptAttachments = (existingAttachments.results ?? []).filter(
        (att) => !unusedAttachments.includes(att),
      );
      const keptBytes = keptAttachments.reduce(
        (sum, att) => sum + att.file_size,
        0,
      );

      // 更新後の添付が、Web の更新と同じ件数と合計サイズの上限を超えないようにする。
      // 呼び出しを繰り返すと、上限を超える文書ができる。
      const attachmentCount = keptAttachments.length + newAttachments.length;
      const attachmentBytes =
        keptBytes + newAttachments.reduce((sum, att) => sum + att.fileSize, 0);
      const attachmentLimitError =
        attachmentCount > MAX_ATTACHMENTS_PER_DOCUMENT
          ? `添付画像は 1 つの文書に ${MAX_ATTACHMENTS_PER_DOCUMENT} 件までです (更新後: ${attachmentCount} 件)。`
          : attachmentBytes > MAX_TOTAL_FILE_SIZE
            ? `添付画像の合計サイズは 1 つの文書に ${MAX_TOTAL_FILE_SIZE / (1024 * 1024)}MB までです (更新後: ${(attachmentBytes / (1024 * 1024)).toFixed(1)}MB)。`
            : null;
      if (attachmentLimitError) {
        await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
        return {
          isError: true,
          content: [{ type: 'text', text: attachmentLimitError }],
        };
      }

      // 所有者の使用量から、この文書の以前の分を除き、新しい本文と残す添付と新しい画像を足して確かめる。
      if (doc.owner_user_id && doc.owner_provider) {
        const quotaError = await findMcpStorageQuotaError(
          c.env.DB,
          {
            ownerProvider: doc.owner_provider,
            ownerUserId: doc.owner_user_id,
          },
          {
            documents: 0,
            bytes:
              contentSize +
              keptBytes +
              newAttachments.reduce((sum, att) => sum + att.fileSize, 0) +
              // 外さない OGP 画像は、この文書の以前の分から引き続き使う。
              (dropsOgpImage ? 0 : (doc.ogp_image_size ?? 0)) +
              // 履歴を保存する文書は、置き換える版がリビジョンとして増える。
              (doc.revisions_enabled === 1 ? (doc.content_size ?? 0) : 0),
          },
          id,
        );
        if (quotaError) {
          await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
          return {
            isError: true,
            content: [{ type: 'text', text: quotaError }],
          };
        }
      }

      // 公開中の本文は D1 の更新が確定するまで書き換えない。
      // 新しいキーへ保存し、D1 で参照を切り替える。
      const oldContentKey = doc.content_r2_key;
      const newContentKey = createUniqueR2Key(oldContentKey, expectedPrefix);
      /** 失敗した場合に削除する、この要求で保存したキー。 */
      const storedKeys = [...uploadedImageKeys, newContentKey];

      try {
        await c.env.BUCKET.put(newContentKey, finalMarkdown, {
          httpMetadata: { contentType: 'text/markdown; charset=utf-8' },
        });
      } catch (error) {
        console.error('MCP 本文更新エラー:', error);
        await rollbackUploadedR2Objects(c.env.BUCKET, storedKeys);
        return {
          isError: true,
          content: [
            { type: 'text', text: 'Markdown 本文の更新に失敗しました。' },
          ],
        };
      }

      const updatedAt = new Date().toISOString();

      // 置き換える現行の版を、リビジョンとして退避する。
      // 文書が更新されない場合は、リビジョンも追加しない。
      let revision: PreparedRevision | null = null;
      try {
        // 履歴の保存が無効な文書は、置き換える版を残さない。
        revision =
          doc.revisions_enabled === 1
            ? await prepareRevision(c.env.DB, c.env.BUCKET, doc, expectedPrefix)
            : null;
      } catch (error) {
        console.error('MCP 更新前の版の退避エラー:', error);
        await rollbackUploadedR2Objects(c.env.BUCKET, storedKeys);
        return {
          isError: true,
          content: [{ type: 'text', text: '更新前の版の退避に失敗しました。' }],
        };
      }

      // 読み取った後に文書が変更された場合は、どの文も行を変更しない。
      // 有効期限の延長などが付け替えた本文のキーを、古い読み取りで上書きしないためである。
      // 文書の更新は `updated_at` を変えるため、この条件を使う文は文書の更新より前に置く。
      // 文書の更新より後に置く文 (追加するタグの挿入) は、別の条件を使う。
      const unchanged = {
        sql: `EXISTS (
          SELECT 1 FROM documents
          WHERE id = ? AND updated_at = ? AND status = ?
            AND ${COLLAB_LEASE_FREE_SQL}
        )`,
        params: [id, doc.updated_at, doc.status, new Date().toISOString()],
      };

      const updateDocStatement = c.env.DB.prepare(
        `UPDATE documents SET
          title = ?,
          description = ?,
          content_r2_key = ?,
          content_size = ?,
          visibility = ?,
          passcode_hash = ?,
          folder_id = ?,
          updated_at = ?,
          ogp_image_key = ?,
          ogp_image_size = ?
        WHERE id = ? AND ${unchanged.sql}`,
      ).bind(
        nextTitle,
        nextDescription,
        newContentKey,
        contentSize,
        nextVisibility,
        nextPasscodeHash,
        nextFolderId,
        updatedAt,
        // 読み取り以降に文書が変わった場合は、上の条件で何も書かれないため、読み取った値を書き戻せる。
        dropsOgpImage ? null : oldOgpKey,
        dropsOgpImage ? 0 : (doc.ogp_image_size ?? 0),
        id,
        ...unchanged.params,
      );

      const deleteUnusedStatements = unusedAttachments.map(({ id: attId }) =>
        c.env.DB.prepare(
          `DELETE FROM attachments WHERE id = ? AND ${unchanged.sql}`,
        ).bind(attId, ...unchanged.params),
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
          ) SELECT ?, ?, ?, ?, ?, ?, ?
          WHERE ${unchanged.sql}`,
        ).bind(
          att.id,
          id,
          att.fileName,
          att.fileSize,
          att.mimeType,
          att.r2Key,
          updatedAt,
          ...unchanged.params,
        );
      });

      // タグは、指定した内容で全体を置き換える。順序は、外すタグの削除、文書の更新、追加するタグの挿入とする。
      // 上限の検査は DB のトリガーが行い、文書の所属が変わった後の状態で新しい種類を数える。
      // 外すタグを先に消すため、移動と同時に付け替える場合に、外すタグが移動先の種類に数えられない。
      // 指定に残るタグは消さず、すでに付いているタグは追加しない。上限を下げた後も、今のタグを保てるようにするためである。
      // 追加の条件は、この要求が付け替えた本文のキーが文書に入っていること (この更新が済んでいること) とする。
      const tagDeleteStatements =
        tags === undefined
          ? []
          : [
              c.env.DB.prepare(
                `DELETE FROM document_tags WHERE document_id = ?${
                  tags.length > 0
                    ? ` AND tag NOT IN (${tags.map(() => '?').join(', ')})`
                    : ''
                } AND ${unchanged.sql}`,
              ).bind(id, ...tags, ...unchanged.params),
            ];
      const tagInsertStatements =
        tags === undefined
          ? []
          : tags.map((tag) =>
              c.env.DB.prepare(
                `INSERT INTO document_tags (document_id, tag, doc_created_at, created_at)
                SELECT ?, ?, (SELECT created_at FROM documents WHERE id = ?), ?
                WHERE EXISTS (
                  SELECT 1 FROM documents WHERE id = ? AND content_r2_key = ? AND status = ?
                ) AND NOT EXISTS (
                  SELECT 1 FROM document_tags WHERE document_id = ? AND tag = ?
                )`,
              ).bind(
                id,
                tag,
                id,
                updatedAt,
                id,
                newContentKey,
                doc.status,
                id,
                tag,
              ),
            );

      try {
        const revisionStatements = revision
          ? buildRevisionStatements(c.env.DB, revision, {
              documentId: id,
              createdAt: updatedAt,
              actor: await resolveRevisionActor(c, {
                provider: doc.owner_provider,
                userId: doc.owner_user_id,
              }),
              via: 'mcp',
              guard: unchanged,
            })
          : [];
        const statements = [
          ...revisionStatements,
          ...deleteUnusedStatements,
          ...attachmentStatements,
          ...tagDeleteStatements,
          updateDocStatement,
          ...tagInsertStatements,
        ];
        const updateIndex =
          revisionStatements.length +
          deleteUnusedStatements.length +
          attachmentStatements.length +
          tagDeleteStatements.length;
        const batchResults = await c.env.DB.batch(statements);
        if (batchResults[updateIndex]?.meta.changes === 0) {
          await rollbackUploadedR2Objects(c.env.BUCKET, storedKeys);
          if (revision) {
            await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
              revision.contentR2Key,
            ]);
          }
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: '他の操作と競合したため、更新を中止しました。再度お試しください。',
              },
            ],
          };
        }
      } catch (error) {
        console.error('MCP D1 更新エラー:', error);
        const committed = await confirmContentKey(c.env.DB, id, newContentKey);
        // 確定した後に届いた失敗の可能性があるため、参照の無い本文だけを削除する。
        if (revision) {
          await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
            revision.contentR2Key,
          ]);
        }
        if (committed === false) {
          // 確定した後に別の操作が本文を差し替えた場合は、その操作が画像を引き継いでいる。
          // 参照の無いキーだけを削除し、参照を確かめられなければ削除しない。
          try {
            const referenced = await findReferencedR2Keys(c.env.DB, storedKeys);
            await rollbackUploadedR2Objects(
              c.env.BUCKET,
              storedKeys.filter((key) => !referenced.has(key)),
            );
          } catch (referenceError) {
            console.warn(
              '保存したキーの参照の確認に失敗しました。',
              referenceError,
            );
          }
        }
        if (committed !== true) {
          // 確認の後に移動先のフォルダが削除された場合は、外部キーの違反になる。
          if (targetFolder && isForeignKeyError(error)) {
            return {
              isError: true,
              content: [{ type: 'text', text: 'フォルダが見つかりません。' }],
            };
          }
          if (isFolderTagLimitError(error)) {
            return {
              isError: true,
              content: [{ type: 'text', text: FOLDER_TAG_LIMIT_MESSAGE }],
            };
          }
          return {
            isError: true,
            content: [
              { type: 'text', text: 'ドキュメント情報の更新に失敗しました。' },
            ],
          };
        }
      }

      // 上限を超えて D1 から外れた古い版の本文と、確定の直前に履歴が無効になって参照されなくなった退避の本文を削除する。
      // どのリビジョンも参照しないキーだけが削除される。失敗は応答に影響しない。
      if (revision) {
        await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
          revision.contentR2Key,
          ...revision.purgedR2Keys,
        ]);
      }

      // 更新は D1 で確定しているため、旧本文の削除の失敗は記録に留める。
      // 削除に失敗した旧本文は、有効期限の無い文書では残り続ける。
      try {
        const referenced = await findReferencedR2Keys(c.env.DB, [
          oldContentKey,
        ]);
        if (!referenced.has(oldContentKey)) {
          await c.env.BUCKET.delete(oldContentKey);
        }
      } catch (error) {
        console.warn('旧本文の削除に失敗しました。', error);
      }

      // 外した OGP 画像の実体を、どの文書も参照していない場合に限って削除する。
      if (dropsOgpImage && oldOgpKey) {
        await discardDetachedOgpImages(c.env.DB, c.env.BUCKET, [oldOgpKey]);
      }

      // 貸出の期限が切れたまま接続が残る部屋は、基準の本文を失うため、部屋を捨てて接続を切る。
      await revokeCollabSessions(c.env, doc, 'changed');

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
              requestedFolderId === undefined
                ? null
                : requestedFolderId === null
                  ? currentFolderId === null
                    ? '- フォルダ: なし (変更なし)'
                    : '- フォルダ: なし (フォルダから外しました)'
                  : targetFolder
                    ? `- フォルダ: ${toSingleLine(targetFolder.title)} (ID: ${targetFolder.id})`
                    : `- フォルダ: ID ${requestedFolderId} (変更なし)`,
              tags === undefined
                ? null
                : `- タグ: ${tags.length > 0 ? tags.join(', ') : 'なし'}`,
              ...formatImageWarnings(replacement),
            ]
              .filter((line) => line !== null)
              .join('\n'),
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

      // 有効期限を過ぎた文書は、猶予の期間内に限り、所有者とフォルダのオーナーだけが取得できる。
      const expiryState = resolveExpiryState(doc.expires_at, new Date());
      if (expiryState === 'purged') {
        return {
          isError: true,
          content: [
            { type: 'text', text: 'このドキュメントは有効期限切れです。' },
          ],
        };
      }
      if (expiryState === 'grace') {
        const graceUser = parseUserId(patUser.userId);
        const isGraceOwner =
          graceUser !== null &&
          doc.owner_user_id === graceUser.providerUserId &&
          doc.owner_provider === graceUser.provider;
        let isGraceFolderOwner = false;
        if (!isGraceOwner && graceUser !== null && doc.folder_id) {
          const graceFolder = await findFolderById(c.env.DB, doc.folder_id);
          isGraceFolderOwner =
            graceFolder !== null &&
            graceFolder.owner_user_id === graceUser.providerUserId &&
            graceFolder.owner_provider === graceUser.provider;
        }
        if (!isGraceOwner && !isGraceFolderOwner) {
          return {
            isError: true,
            content: [
              { type: 'text', text: 'このドキュメントは有効期限切れです。' },
            ],
          };
        }
      }

      // パスコード保護のフォルダの文書は、フォルダの保護を継承する。
      // 文書の所有者かフォルダの所有者でなければ、フォルダのパスコードを指定する。
      // 文書自身も保護されている場合は、同じパスコードが両方に一致する必要がある。
      /** 応答に含めるフォルダ。限定公開とパスコード保護のフォルダの slug は手がかりになるため、所有者以外には含めない。 */
      let revealedFolder: FolderRecord | null = null;
      if (doc.folder_id) {
        const folder = await findFolderById(c.env.DB, doc.folder_id);
        if (!folder) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'ドキュメントが見つかりません。' }],
          };
        }
        const folderUser = parseUserId(patUser.userId);
        const isDocumentOwner =
          folderUser &&
          doc.owner_user_id === folderUser.providerUserId &&
          doc.owner_provider === folderUser.provider;
        const isFolderOwner =
          folderUser &&
          folder.owner_user_id === folderUser.providerUserId &&
          folder.owner_provider === folderUser.provider;
        if (
          folder.effective_visibility === 'public' ||
          isDocumentOwner ||
          isFolderOwner
        ) {
          revealedFolder = folder;
        }
        if (folder.effective_visibility === 'protected') {
          // パスコードは、保護を継承する場合も、境界のフォルダのものを照合する。
          const accessRoot = await resolveAccessRoot(c.env.DB, folder);
          if (!isDocumentOwner && !isFolderOwner) {
            if (!passcode) {
              return {
                isError: true,
                content: [
                  {
                    type: 'text',
                    text: 'このドキュメントはパスコードで保護されたフォルダにあります。フォルダのパスコードを指定してください。',
                  },
                ],
              };
            }
            const { allowed } = await checkRateLimit({
              action: 'mcp-verify-passcode',
              key: `${patUser.userId}:folder:${accessRoot?.id ?? folder.id}`,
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
            if (
              !(await verifyPasscode(passcode, accessRoot?.passcode_hash || ''))
            ) {
              return {
                isError: true,
                content: [
                  { type: 'text', text: 'パスコードが正しくありません。' },
                ],
              };
            }
          }
        }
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

      /** 本文。読み込みに失敗した場合は undefined。 */
      let markdownText: string | null | undefined;
      try {
        markdownText = await getR2Text(
          c.env.BUCKET,
          doc.content_r2_key,
          r2Creds,
        );
      } catch (error) {
        console.error('MCP の本文の読み込みに失敗しました:', error);
      }

      if (markdownText === undefined) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'ドキュメントの本文の読み込みに失敗しました。',
            },
          ],
        };
      }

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

      /** 文書のタグ (タグ順)。読み取りに失敗した場合は、タグを応答に含めない。 */
      let documentTags: string[] | null = null;
      try {
        const tagResult = await c.env.DB.prepare(
          'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
        )
          .bind(id)
          .all<{ tag: string }>();
        documentTags = (tagResult.results ?? []).map((row) => row.tag);
      } catch (error) {
        console.error('MCP タグの取得エラー:', error);
      }

      return {
        content: [
          {
            type: 'text',
            text: [
              `# ${toSingleLine(doc.title)}`,
              '',
              `- ドキュメントID: ${doc.id}`,
              `- 公開URL: ${publicUrl}`,
              `- 公開範囲: ${doc.visibility}`,
              `- 作成日時: ${doc.created_at}`,
              `- 更新日時: ${doc.updated_at}`,
              doc.expires_at
                ? `- 有効期限: ${doc.expires_at}`
                : '- 有効期限: 無期限',
              expiryState === 'grace' && doc.expires_at
                ? `- 猶予期間: 有効期限切れのため一般には公開されていません。${calculateGraceEndsAt(doc.expires_at)} までに再公開しないと、実体が削除されます`
                : null,
              revealedFolder
                ? `- フォルダ: ${toSingleLine(revealedFolder.title)} (slug: ${revealedFolder.slug}, ID: ${revealedFolder.id})`
                : null,
              documentTags && documentTags.length > 0
                ? `- タグ: ${documentTags.join(', ')}`
                : null,
              doc.description
                ? `- 概要: ${toSingleLine(doc.description)}`
                : null,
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
    'list_documents',
    {
      description:
        '自分が管理する文書の一覧を取得します。folder を省くと自分が所有する文書、folder に自分が所有するフォルダを指定するとそのフォルダの全文書(他の利用者の投稿を含む)を返します。tag(タグ 1 件、または空白区切りの AND、縦棒の OR、括弧、ハイフンの除外の式。例: (設計 | 運用) mcp -古い)と expiry(approaching: 期限が近い、grace: 期限切れで猶予期間中、never: 無期限)で絞り込めます。有効期限を過ぎて猶予期間内の文書も含みます。本文は get_document で取得してください。',
      inputSchema: mcpListDocumentsBaseSchema.shape,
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

      const parseResult = mcpListDocumentsSchema.safeParse(params);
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
        folder: folderRef,
        descendants,
        tag,
        expiry,
        page = 1,
        limit = MCP_LIST_DEFAULT_LIMIT,
      } = parseResult.data;

      const requester = parseUserId(patUser.userId);
      if (!requester) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: '文書の一覧には、OAuth のアカウントに紐づく PAT が必要です。',
            },
          ],
        };
      }
      const owner = {
        ownerProvider: requester.provider,
        ownerUserId: requester.providerUserId,
      };

      try {
        // フォルダの指定は、自分が所有するフォルダに限る。存在しない場合と所有者でない場合は区別しない。
        let folderId: string | undefined;
        let folderPath: string | undefined;
        if (folderRef) {
          const lookup = await findFolderBySlug(c.env.DB, folderRef);
          if (
            !lookup ||
            lookup.folder.owner_user_id !== owner.ownerUserId ||
            lookup.folder.owner_provider !== owner.ownerProvider
          ) {
            return {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: 'フォルダが見つからないか、フォルダの所有者ではありません。',
                },
              ],
            };
          }
          folderId = lookup.folder.id;
          folderPath = descendants ? lookup.folder.path : undefined;
        }

        const now = new Date();
        const result = await listManagedDocuments(c.env.DB, {
          owner,
          folderId,
          folderPath,
          tag,
          expiry,
          page,
          limit,
          now,
        });

        return {
          content: [
            {
              type: 'text',
              text: [
                ...formatPageSummary({
                  page,
                  limit,
                  count: result.rows.length,
                  hasNext: result.hasNext,
                }),
                result.rows.length === 0
                  ? ''
                  : result.rows
                      .map((row) =>
                        formatManagedDocument(row, {
                          publicUrl: resolvePublicUrl(
                            c.req.url,
                            c.env.FRONTEND_ORIGIN,
                            row.id,
                          ),
                          isOwnedByRequester:
                            row.owner_user_id === owner.ownerUserId &&
                            row.owner_provider === owner.ownerProvider,
                          tags: result.tagsByDocument.get(row.id) ?? [],
                          now,
                        }),
                      )
                      .join('\n'),
              ]
                .filter((line) => line !== '')
                .join('\n'),
            },
          ],
        };
      } catch (error) {
        console.error('MCP 文書一覧の取得エラー:', error);
        return {
          isError: true,
          content: [{ type: 'text', text: '文書一覧の取得に失敗しました。' }],
        };
      }
    },
  );

  server.registerTool(
    'list_folders',
    {
      description:
        '自分が所有するフォルダの一覧を取得します。公開範囲、投稿の受け付け、公開中の文書数を含みます。publish_document と update_document の folderId には、ここで確かめたフォルダの ID を指定します。',
      inputSchema: mcpListFoldersSchema.shape,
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

      const parseResult = mcpListFoldersSchema.safeParse(params);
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
      const { page = 1, limit = MCP_LIST_DEFAULT_LIMIT } = parseResult.data;

      const requester = parseUserId(patUser.userId);
      if (!requester) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'フォルダの一覧には、OAuth のアカウントに紐づく PAT が必要です。',
            },
          ],
        };
      }

      try {
        const { rows, hasNext } = await listFolders(
          c.env.DB,
          {
            owner: {
              ownerProvider: requester.provider,
              ownerUserId: requester.providerUserId,
            },
            page,
            limit,
          },
          new Date(),
        );
        const origin = resolveFrontendOrigin(c.req.url, c.env.FRONTEND_ORIGIN);

        return {
          content: [
            {
              type: 'text',
              text: [
                ...formatPageSummary({
                  page,
                  limit,
                  count: rows.length,
                  hasNext,
                }),
                ...rows.map((row) => formatFolder(row, origin)),
              ]
                .filter((line) => line !== '')
                .join('\n'),
            },
          ],
        };
      } catch (error) {
        console.error('MCP フォルダ一覧の取得エラー:', error);
        return {
          isError: true,
          content: [
            { type: 'text', text: 'フォルダ一覧の取得に失敗しました。' },
          ],
        };
      }
    },
  );

  server.registerTool(
    'list_tags',
    {
      description:
        '自分が管理する文書に付いているタグと、そのタグを持つ文書の件数を、件数の多い順に取得します。タグを付ける前に、既存のタグを確かめて、表記の揺れ(大文字小文字、全角半角、言い換え)を増やさないために使います。folder を省くと自分の文書、folder に自分が所有するフォルダを指定するとそのフォルダの全文書(他の利用者の投稿を含む)のタグを返します。q でタグの先頭の文字列(前方一致)、limit で返す件数を指定できます。有効期限を過ぎて猶予期間内の文書も数えます。',
      inputSchema: mcpListTagsSchema.shape,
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

      const parseResult = tagCountQuerySchema.safeParse(params);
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
      const { folder: folderRef, descendants, q, limit } = parseResult.data;

      const requester = parseUserId(patUser.userId);
      if (!requester) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'タグの一覧には、OAuth のアカウントに紐づく PAT が必要です。',
            },
          ],
        };
      }
      const owner = {
        ownerProvider: requester.provider,
        ownerUserId: requester.providerUserId,
      };

      try {
        // フォルダの指定は、自分が所有するフォルダに限る。存在しない場合と所有者でない場合は区別しない。
        let folderId: string | undefined;
        let folderPath: string | undefined;
        if (folderRef) {
          const lookup = await findFolderBySlug(c.env.DB, folderRef);
          if (
            !lookup ||
            lookup.folder.owner_user_id !== owner.ownerUserId ||
            lookup.folder.owner_provider !== owner.ownerProvider
          ) {
            return {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: 'フォルダが見つからないか、フォルダの所有者ではありません。',
                },
              ],
            };
          }
          folderId = lookup.folder.id;
          folderPath = descendants ? lookup.folder.path : undefined;
        }

        const items = await countTags(c.env.DB, {
          scope: buildManagedScope({
            owner,
            folderId,
            folderPath,
            now: new Date(),
          }),
          recentLimit: null,
          excludeProtected: false,
          prefix: q,
          limit,
        });

        return {
          content: [
            {
              type: 'text',
              text: [
                `タグ: ${items.length}件 (文書の件数の多い順)`,
                items.length >= limit
                  ? `返すタグの上限 (${limit}件) に達しました。${
                      limit < MAX_TAG_COUNT_LIMIT
                        ? 'q で絞るか、limit を増やしてください。'
                        : 'q で絞ってください。'
                    }`
                  : '',
                ...items.map((item) => `- ${item.tag} (${item.count})`),
              ]
                .filter((line) => line !== '')
                .join('\n'),
            },
          ],
        };
      } catch (error) {
        console.error('MCP タグ一覧の取得エラー:', error);
        return {
          isError: true,
          content: [{ type: 'text', text: 'タグ一覧の取得に失敗しました。' }],
        };
      }
    },
  );

  server.registerTool(
    'manage_folder',
    {
      description: `フォルダを作成するか、自分が所有するフォルダの名前と説明を変更します。${MANAGE_FOLDER_GUIDANCE}`,
      inputSchema: mcpManageFolderBaseSchema.shape,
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

      const parseResult = mcpManageFolderSchema.safeParse(params);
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
      const input = parseResult.data;

      const requester = parseUserId(patUser.userId);
      if (!requester) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'フォルダの管理には、OAuth のアカウントに紐づく PAT が必要です。',
            },
          ],
        };
      }
      const owner = {
        ownerProvider: requester.provider,
        ownerUserId: requester.providerUserId,
      };

      // 回数は、REST と同じ値で利用者ごとに数える。作成と変更で、数える対象を分ける。
      const isCreate = input.action === 'create';
      const { allowed } = await checkRateLimit({
        action: isCreate ? 'mcp-create-folder' : 'mcp-update-folder',
        key: patUser.userId,
        limit: isCreate
          ? RATE_LIMIT_FOLDER_CREATE_LIMIT
          : RATE_LIMIT_FOLDER_UPDATE_LIMIT,
        windowSeconds: isCreate
          ? RATE_LIMIT_FOLDER_CREATE_WINDOW_SECONDS
          : RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return {
          isError: true,
          content: [{ type: 'text', text: RATE_LIMIT_EXCEEDED_MESSAGE }],
        };
      }

      const origin = resolveFrontendOrigin(c.req.url, c.env.FRONTEND_ORIGIN);

      try {
        if (input.action === 'create') {
          // 親は、自分が所有するフォルダに限る。存在しない場合と所有者でない場合は区別しない。
          let parent: FolderRecord | undefined;
          if (input.parentId) {
            const found = await findFolderById(c.env.DB, input.parentId);
            if (
              !found ||
              found.owner_provider !== owner.ownerProvider ||
              found.owner_user_id !== owner.ownerUserId
            ) {
              return {
                isError: true,
                content: [
                  { type: 'text', text: '親のフォルダが見つかりません。' },
                ],
              };
            }
            parent = found;
          }
          // 管理用トークンは、AI に渡さない。所有者のアカウントで管理できる。
          const { folder } = await createFolder(c.env.DB, {
            title: input.title ?? '',
            description: input.description ?? null,
            visibility: input.visibility ?? 'unlisted',
            acceptSubmissions: false,
            owner,
            parent,
          });
          return {
            content: [
              {
                type: 'text',
                text: [
                  'フォルダを作成しました。',
                  '',
                  formatFolder({ ...folder, document_count: 0 }, origin),
                  '',
                  'このフォルダへは、publish_document と update_document の folderId にこの ID を指定して、文書を入れられます。',
                ].join('\n'),
              },
            ],
          };
        }

        const folder = await findFolderById(c.env.DB, input.folderId ?? '');
        // 存在しない場合と、他の利用者のフォルダの場合は、区別しない。
        if (
          !folder ||
          folder.owner_provider !== owner.ownerProvider ||
          folder.owner_user_id !== owner.ownerUserId
        ) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'フォルダが見つかりません。' }],
          };
        }
        const updated = await updateFolder(c.env.DB, folder, {
          title: input.title,
          description: input.description,
        });
        return {
          content: [
            {
              type: 'text',
              text: [
                'フォルダを更新しました。',
                '',
                formatFolder(updated, origin),
              ].join('\n'),
            },
          ],
        };
      } catch (error) {
        if (error instanceof FolderLimitError) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: `作成できるフォルダは ${MAX_FOLDERS_PER_OWNER} 件までです。MCP からフォルダは削除できないため、人間に整理を依頼してください。`,
              },
            ],
          };
        }
        if (error instanceof FolderDepthError) {
          return {
            isError: true,
            content: [{ type: 'text', text: error.message }],
          };
        }
        if (error instanceof FolderParentInvalidError) {
          return {
            isError: true,
            content: [{ type: 'text', text: '親のフォルダが見つかりません。' }],
          };
        }
        if (error instanceof FolderNotFoundError) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'フォルダが見つかりません。' }],
          };
        }
        if (error instanceof FolderStaleError) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'フォルダが別の操作で変更されました。list_folders で最新の状態を確かめてから、やり直してください。',
              },
            ],
          };
        }
        console.error(
          error instanceof FolderSlugTakenError
            ? 'MCP フォルダの URL の発行エラー:'
            : 'MCP フォルダの管理エラー:',
          error,
        );
        return {
          isError: true,
          content: [{ type: 'text', text: 'フォルダの操作に失敗しました。' }],
        };
      }
    },
  );

  server.registerTool(
    'delete_document',
    {
      description:
        '文書を削除します(論理削除。公開URLでは閲覧できなくなり、元に戻せません)。削除できるのは、自分が所有する文書と、自分が所有するフォルダに所属する文書です。冗長な文書の統合や整理の後で、元の文書を削除するときに使います。人間の利用者が削除を明示的に承認した場合に限り、confirm に true を指定してください。',
      inputSchema: mcpDeleteDocumentSchema.shape,
    },
    async (params) => {
      if (!patUser.scopes.includes('documents:delete')) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: '操作に必要な権限(スコープ: documents:delete)がありません。',
            },
          ],
        };
      }

      const { allowed } = await checkRateLimit({
        action: 'mcp-delete-document',
        key: patUser.userId,
        limit: RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
        windowSeconds: RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return {
          isError: true,
          content: [{ type: 'text', text: RATE_LIMIT_EXCEEDED_MESSAGE }],
        };
      }

      const parseResult = mcpDeleteDocumentSchema.safeParse(params);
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
      const { id } = parseResult.data;

      try {
        const doc = await c.env.DB.prepare(
          'SELECT id, title, owner_user_id, owner_provider, folder_id, status, collab_until FROM documents WHERE id = ?',
        )
          .bind(id)
          .first<{
            id: string;
            title: string;
            owner_user_id: string | null;
            owner_provider: string | null;
            folder_id: string | null;
            status: string;
            collab_until: string | null;
          }>();
        if (!doc || doc.status === 'deleted') {
          return {
            isError: true,
            content: [{ type: 'text', text: 'ドキュメントが見つかりません。' }],
          };
        }

        // 文書の所有者か、文書が所属するフォルダの所有者だけが削除できる。
        const requester = parseUserId(patUser.userId);
        let isAuthorized =
          requester !== null &&
          doc.owner_user_id === requester.providerUserId &&
          doc.owner_provider === requester.provider;
        if (!isAuthorized && requester !== null && doc.folder_id) {
          const folder = await findFolderById(c.env.DB, doc.folder_id);
          isAuthorized =
            folder !== null &&
            folder.owner_user_id === requester.providerUserId &&
            folder.owner_provider === requester.provider;
        }
        if (!isAuthorized) {
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: 'このドキュメントの削除権限がありません(文書の所有者でもフォルダの所有者でもありません)。',
              },
            ],
          };
        }

        // 編集を保護フォルダに限る設定では、保護フォルダの外の文書は削除できない。
        const deleteScopeError = await findEditScopeError(c, doc.folder_id);
        if (deleteScopeError) {
          return {
            isError: true,
            content: [{ type: 'text', text: deleteScopeError }],
          };
        }

        // 認可の根拠にした所属が、書き込みの時点でも変わっていないことを条件にする。
        // 認可の後に別の要求が文書を移した場合に、元のフォルダの所有者が削除しないためである。
        const result = await c.env.DB.prepare(
          `UPDATE documents
          SET status = 'deleted', updated_at = ?
          WHERE id = ? AND status != 'deleted' AND folder_id IS ?`,
        )
          .bind(new Date().toISOString(), id, doc.folder_id)
          .run();
        if (result.meta.changes === 0) {
          // 削除済みか、認可の後に所属が変わったかを見分ける。
          const current = await c.env.DB.prepare(
            "SELECT 1 AS found FROM documents WHERE id = ? AND status != 'deleted'",
          )
            .bind(id)
            .first<{ found: number }>();
          return {
            isError: true,
            content: [
              {
                type: 'text',
                text: current
                  ? '他の操作と競合したため、削除を中止しました。内容を確認して、再度お試しください。'
                  : 'ドキュメントが見つかりません。',
              },
            ],
          };
        }

        // 接続中の参加者を切る。削除された文書へは、確定できない。
        await revokeCollabSessions(c.env, doc, 'gone');

        return {
          content: [
            {
              type: 'text',
              text: [
                'ドキュメントを削除しました。',
                '',
                `- タイトル: ${toSingleLine(doc.title)}`,
                `- ドキュメントID: ${doc.id}`,
                '',
                '公開URLでは閲覧できなくなりました。この操作は元に戻せません。',
              ].join('\n'),
            },
          ],
        };
      } catch (error) {
        console.error('MCP 文書の削除エラー:', error);
        return {
          isError: true,
          content: [
            { type: 'text', text: 'ドキュメントの削除に失敗しました。' },
          ],
        };
      }
    },
  );

  server.registerTool(
    'remove_folder_tag',
    {
      description: REMOVE_FOLDER_TAG_GUIDANCE,
      inputSchema: mcpRemoveFolderTagSchema.shape,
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

      const requester = parseUserId(patUser.userId);
      if (!requester) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: 'フォルダの管理には、OAuth のアカウントに紐づく PAT が必要です。',
            },
          ],
        };
      }

      const { allowed } = await checkRateLimit({
        action: 'mcp-remove-folder-tag',
        key: patUser.userId,
        limit: RATE_LIMIT_FOLDER_UPDATE_LIMIT,
        windowSeconds: RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return {
          isError: true,
          content: [{ type: 'text', text: RATE_LIMIT_EXCEEDED_MESSAGE }],
        };
      }

      const parseResult = mcpRemoveFolderTagSchema.safeParse(params);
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
      const { folderId, tag } = parseResult.data;

      try {
        const folder = await findFolderById(c.env.DB, folderId);
        // 存在しない場合と、他の利用者のフォルダの場合は、区別しない。
        if (
          !folder ||
          folder.owner_provider !== requester.provider ||
          folder.owner_user_id !== requester.providerUserId
        ) {
          return {
            isError: true,
            content: [{ type: 'text', text: 'フォルダが見つかりません。' }],
          };
        }

        const removedCount = await removeTagFromFolderDocuments(
          c.env.DB,
          folder,
          tag,
          true,
        );
        return {
          content: [
            {
              type: 'text',
              text: [
                `タグ「${tag}」を、フォルダ「${toSingleLine(folder.title)}」と子孫のフォルダの文書から外しました。`,
                '',
                `- 外した文書の件数: ${removedCount}`,
                '',
                'この操作は元に戻せません。',
              ].join('\n'),
            },
          ],
        };
      } catch (error) {
        console.error('MCP フォルダのタグの削除エラー:', error);
        return {
          isError: true,
          content: [{ type: 'text', text: 'タグの削除に失敗しました。' }],
        };
      }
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

/**
 * 所有者の保存容量と文書数の上限を確かめ、超える場合や確かめられない場合の文言を返す。
 *
 * @param db - D1 データベース。
 * @param owner - 所有者。
 * @param addition - 要求で増える分。
 * @param excludeDocumentId - 集計から除く文書の ID (更新の対象)。
 * @returns ツールの応答に入れる文言。上限を超えなければ `null`。
 */
async function findMcpStorageQuotaError(
  db: D1Database,
  owner: DocumentOwner,
  addition: StorageAddition,
  excludeDocumentId?: string,
): Promise<string | null> {
  try {
    return await checkOwnerStorageQuota(db, owner, addition, excludeDocumentId);
  } catch (error) {
    console.error('MCP 保存容量集計エラー:', error);
    return '保存容量の確認に失敗しました。';
  }
}
