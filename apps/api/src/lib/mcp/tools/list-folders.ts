/**
 * `list_folders` ツール。自分が所有するフォルダの一覧を返す。
 *
 * @module
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { mcpListFoldersSchema, MCP_LIST_DEFAULT_LIMIT } from '@patto-md/shared';
import { requireScope, toolError, toolText } from '../tool-result.ts';
import { listFolders } from '../../folders/read.ts';
import { formatFolder, formatPageSummary } from '../mcp-format.ts';
import { resolveFrontendOrigin } from '../../http/origin.ts';
import { parseUserId } from '../../auth/pat.ts';
import type { McpToolContext } from './context.ts';

/**
 * `list_folders` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの利用者。
 */
export function registerListFoldersTool(
  server: McpServer,
  { c, patUser }: McpToolContext,
): void {
  server.registerTool(
    'list_folders',
    {
      description:
        '自分が所有するフォルダの一覧を取得します。公開範囲、投稿の受け付け、公開中の文書数を含みます。publish_document と update_document の folderId には、ここで確かめたフォルダの ID を指定します。',
      inputSchema: mcpListFoldersSchema.shape,
      annotations: { readOnlyHint: true },
    },
    async (params) => {
      const scopeError = requireScope(patUser, 'documents:read');
      if (scopeError) {
        return scopeError;
      }

      const parseResult = mcpListFoldersSchema.safeParse(params);
      if (!parseResult.success) {
        return toolError(
          parseResult.error.issues[0]?.message ??
            '入力パラメータの検証に失敗しました。',
        );
      }
      const { page = 1, limit = MCP_LIST_DEFAULT_LIMIT } = parseResult.data;

      const requester = parseUserId(patUser.userId);
      if (!requester) {
        return toolError(
          'フォルダの一覧には、GitHub か Discord のアカウントに紐づく認証トークンが必要です。',
        );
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

        return toolText(
          [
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
        );
      } catch (error) {
        console.error('MCP フォルダ一覧の取得エラー:', error);
        return toolError('フォルダ一覧の取得に失敗しました。');
      }
    },
  );
}
