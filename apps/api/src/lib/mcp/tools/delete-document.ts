/**
 * `delete_document` ツール。文書を論理削除する。
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  mcpDeleteDocumentSchema,
  RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
  RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS,
  RATE_LIMIT_EXCEEDED_MESSAGE,
} from '@patto-md/shared';
import { findEditScopeError } from '../tool-checks.ts';
import { requireScope, toolError, toolText } from '../tool-result.ts';
import { revokeCollabSessions } from '../../../collab/collab-revoke.ts';
import { findFolderById } from '../../folders/read.ts';
import { toSingleLine } from '../mcp-format.ts';
import { parseUserId, safelyGetExecutionCtx } from '../../auth/pat.ts';
import { checkRateLimit } from '../../http/rate-limit.ts';
import type { McpToolContext } from './context.ts';

/**
 * `delete_document` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの PAT 利用者。
 */
export function registerDeleteDocumentTool(
  server: McpServer,
  { c, patUser }: McpToolContext,
): void {
  server.registerTool(
    'delete_document',
    {
      description:
        '文書を削除します(論理削除。公開URLでは閲覧できなくなり、元に戻せません)。削除できるのは、自分が所有する文書と、自分が所有するフォルダに所属する文書です。冗長な文書の統合や整理の後で、元の文書を削除するときに使います。人間の利用者が削除を明示的に承認した場合に限り、confirm に true を指定してください。',
      inputSchema: mcpDeleteDocumentSchema.shape,
    },
    async (params) => {
      const scopeError = requireScope(patUser, 'documents:delete');
      if (scopeError) {
        return scopeError;
      }

      const { allowed } = await checkRateLimit({
        action: 'mcp-delete-document',
        key: patUser.userId,
        limit: RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
        windowSeconds: RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return toolError(RATE_LIMIT_EXCEEDED_MESSAGE);
      }

      const parseResult = mcpDeleteDocumentSchema.safeParse(params);
      if (!parseResult.success) {
        return toolError(
          parseResult.error.issues[0]?.message ??
            '入力パラメータの検証に失敗しました。',
        );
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
          return toolError('ドキュメントが見つかりません。');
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
          return toolError(
            'このドキュメントの削除権限がありません(文書の所有者でもフォルダの所有者でもありません)。',
          );
        }

        // 編集を保護フォルダに限る設定では、保護フォルダの外の文書は削除できない。
        const deleteScopeError = await findEditScopeError(c, doc.folder_id);
        if (deleteScopeError) {
          return toolError(deleteScopeError);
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
          return toolError(
            current
              ? '他の操作と競合したため、削除を中止しました。内容を確認して、再度お試しください。'
              : 'ドキュメントが見つかりません。',
          );
        }

        // 接続中の参加者を切る。削除された文書へは、確定できない。
        await revokeCollabSessions(c.env, doc, 'gone');

        return toolText(
          [
            'ドキュメントを削除しました。',
            '',
            `- タイトル: ${toSingleLine(doc.title)}`,
            `- ドキュメントID: ${doc.id}`,
            '',
            '公開URLでは閲覧できなくなりました。この操作は元に戻せません。',
          ].join('\n'),
        );
      } catch (error) {
        console.error('MCP 文書の削除エラー:', error);
        return toolError('ドキュメントの削除に失敗しました。');
      }
    },
  );
}
