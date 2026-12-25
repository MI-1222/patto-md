/**
 * `list_documents` ツール。自分が管理する文書の一覧を返す。
 *
 * @module
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  mcpListDocumentsBaseSchema,
  mcpListDocumentsSchema,
  MCP_LIST_DEFAULT_LIMIT,
} from '@patto-md/shared';
import { resolvePublicUrl } from '../mcp.ts';
import { requireScope, toolError, toolText } from '../tool-result.ts';
import { findFolderBySlug } from '../../folders/read.ts';
import { listManagedDocuments } from '../../documents/managed-documents.ts';
import { formatManagedDocument, formatPageSummary } from '../mcp-format.ts';
import { parseUserId } from '../../auth/pat.ts';
import type { McpToolContext } from './context.ts';

/**
 * `list_documents` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの利用者。
 */
export function registerListDocumentsTool(
  server: McpServer,
  { c, patUser }: McpToolContext,
): void {
  server.registerTool(
    'list_documents',
    {
      description:
        '自分が管理する文書の一覧を取得します。folder を省くと自分が所有する文書、folder に自分が所有するフォルダを指定するとそのフォルダの全文書(他の利用者の投稿を含む)を返します。tag(タグ 1 件、または空白区切りの AND、縦棒の OR、括弧、ハイフンの除外の式。例: (設計 | 運用) mcp -古い)と expiry(approaching: 期限が近い、grace: 期限切れで猶予期間中、never: 無期限)で絞り込めます。有効期限を過ぎて猶予期間内の文書も含みます。本文は get_document で取得してください。',
      inputSchema: mcpListDocumentsBaseSchema.shape,
      annotations: { readOnlyHint: true },
    },
    async (params) => {
      const scopeError = requireScope(patUser, 'documents:read');
      if (scopeError) {
        return scopeError;
      }

      const parseResult = mcpListDocumentsSchema.safeParse(params);
      if (!parseResult.success) {
        return toolError(
          parseResult.error.issues[0]?.message ??
            '入力パラメータの検証に失敗しました。',
        );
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
        return toolError(
          '文書の一覧には、GitHub か Discord のアカウントに紐づく認証トークンが必要です。',
        );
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
            return toolError(
              'フォルダが見つからないか、フォルダの所有者ではありません。',
            );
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

        return toolText(
          [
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
        );
      } catch (error) {
        console.error('MCP 文書一覧の取得エラー:', error);
        return toolError('文書一覧の取得に失敗しました。');
      }
    },
  );
}
