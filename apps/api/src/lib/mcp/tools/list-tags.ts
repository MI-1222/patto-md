/**
 * `list_tags` ツール。自分が管理する文書のタグを、件数の多い順に返す。
 *
 * @module
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  MAX_TAG_COUNT_LIMIT,
  mcpListTagsSchema,
  tagCountQuerySchema,
} from '@patto-md/shared';
import { requireScope, toolError, toolText } from '../tool-result.ts';
import { findFolderBySlug } from '../../folders/read.ts';
import { buildManagedScope } from '../../documents/managed-documents.ts';
import { countTags } from '../../documents/tag-counts.ts';
import { parseUserId } from '../../auth/pat.ts';
import type { McpToolContext } from './context.ts';

/**
 * `list_tags` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの利用者。
 */
export function registerListTagsTool(
  server: McpServer,
  { c, patUser }: McpToolContext,
): void {
  server.registerTool(
    'list_tags',
    {
      description:
        '自分が管理する文書に付いているタグと、そのタグを持つ文書の件数を、件数の多い順に取得します。タグを付ける前に、既存のタグを確かめて、表記の揺れ(大文字小文字、全角半角、言い換え)を増やさないために使います。folder を省くと自分の文書、folder に自分が所有するフォルダを指定するとそのフォルダの全文書(他の利用者の投稿を含む)のタグを返します。q でタグの先頭の文字列(前方一致)、limit で返す件数を指定できます。有効期限を過ぎて猶予期間内の文書も数えます。',
      inputSchema: mcpListTagsSchema.shape,
      annotations: { readOnlyHint: true },
    },
    async (params) => {
      const scopeError = requireScope(patUser, 'documents:read');
      if (scopeError) {
        return scopeError;
      }

      const parseResult = tagCountQuerySchema.safeParse(params);
      if (!parseResult.success) {
        return toolError(
          parseResult.error.issues[0]?.message ??
            '入力パラメータの検証に失敗しました。',
        );
      }
      const { folder: folderRef, descendants, q, limit } = parseResult.data;

      const requester = parseUserId(patUser.userId);
      if (!requester) {
        return toolError(
          'タグの一覧には、GitHub か Discord のアカウントに紐づく認証トークンが必要です。',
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

        return toolText(
          [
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
        );
      } catch (error) {
        console.error('MCP タグ一覧の取得エラー:', error);
        return toolError('タグ一覧の取得に失敗しました。');
      }
    },
  );
}
