/**
 * `get_document` ツール。文書の Markdown 本文、メタデータ、添付の一覧を返す。
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  calculateGraceEndsAt,
  type FolderRecord,
  resolveExpiryState,
  mcpGetDocumentSchema,
  RATE_LIMIT_EXCEEDED_MESSAGE,
  RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
  RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
} from '@patto-md/shared';
import { resolvePublicUrl } from '../mcp.ts';
import { requireScope, toolError, toolText } from '../tool-result.ts';
import { findFolderById, resolveAccessRoot } from '../../folders/read.ts';
import { toSingleLine } from '../mcp-format.ts';
import { verifyPasscode } from '../../auth/passcode.ts';
import { parseUserId, safelyGetExecutionCtx } from '../../auth/pat.ts';
import { getR2Text, resolveR2FallbackCredentials } from '../../storage/r2.ts';
import { checkRateLimit } from '../../http/rate-limit.ts';
import type { AuthenticatedDocument } from '../../../types.ts';
import type { McpToolContext } from './context.ts';

/**
 * `get_document` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの PAT 利用者。
 */
export function registerGetDocumentTool(
  server: McpServer,
  { c, patUser }: McpToolContext,
): void {
  server.registerTool(
    'get_document',
    {
      description:
        '指定されたドキュメントの Markdown 本文原本およびメタデータ、添付ファイル一覧を取得します。',
      inputSchema: mcpGetDocumentSchema.shape,
    },
    async (params) => {
      const scopeError = requireScope(patUser, 'documents:read');
      if (scopeError) {
        return scopeError;
      }

      const { id, passcode } = params;

      const doc = await c.env.DB.prepare('SELECT * FROM documents WHERE id = ?')
        .bind(id)
        .first<AuthenticatedDocument>();

      if (!doc || doc.status === 'deleted') {
        return toolError('ドキュメントが見つかりません。');
      }

      if (doc.status === 'suspended') {
        return toolError(
          'このドキュメントは規約違反または通報により凍結されています。',
        );
      }

      // 有効期限を過ぎた文書は、猶予の期間内に限り、所有者とフォルダのオーナーだけが取得できる。
      const expiryState = resolveExpiryState(doc.expires_at, new Date());
      if (expiryState === 'purged') {
        return toolError('このドキュメントは有効期限切れです。');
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
          return toolError('このドキュメントは有効期限切れです。');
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
          return toolError('ドキュメントが見つかりません。');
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
              return toolError(
                'このドキュメントはパスコードで保護されたフォルダにあります。フォルダのパスコードを指定してください。',
              );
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
              return toolError(RATE_LIMIT_EXCEEDED_MESSAGE);
            }
            if (
              !(await verifyPasscode(passcode, accessRoot?.passcode_hash || ''))
            ) {
              return toolError('パスコードが正しくありません。');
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
            return toolError(
              'このドキュメントはパスコードで保護されています。パスコードを指定してください。',
            );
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
            return toolError(RATE_LIMIT_EXCEEDED_MESSAGE);
          }

          const isValid = await verifyPasscode(
            passcode,
            doc.passcode_hash || '',
          );
          if (!isValid) {
            return toolError('パスコードが正しくありません。');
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
        return toolError('ドキュメントの本文の読み込みに失敗しました。');
      }

      if (markdownText === null) {
        return toolError('ドキュメントの本文データが見つかりません。');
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

      return toolText(
        [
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
          doc.description ? `- 概要: ${toSingleLine(doc.description)}` : null,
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
      );
    },
  );
}
