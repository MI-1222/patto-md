/**
 * `remove_folder_tag` ツール。フォルダと子孫のフォルダの文書から、指定のタグを外す。
 *
 * @module
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  mcpRemoveFolderTagSchema,
  RATE_LIMIT_EXCEEDED_MESSAGE,
  RATE_LIMIT_FOLDER_UPDATE_LIMIT,
  RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
} from '@patto-md/shared';
import { requireScope, toolError, toolText } from '../tool-result.ts';
import { findFolderById } from '../../folders/read.ts';
import { removeTagFromFolderDocuments } from '../../folders/write.ts';
import { toSingleLine } from '../mcp-format.ts';
import { REMOVE_FOLDER_TAG_GUIDANCE } from '../mcp-guidance.ts';
import { parseUserId, safelyGetExecutionCtx } from '../../auth/pat.ts';
import { checkRateLimit } from '../../http/rate-limit.ts';
import type { McpToolContext } from './context.ts';
import { isOwnedBy } from '../../auth/ownership.ts';

/**
 * `remove_folder_tag` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの利用者。
 */
export function registerRemoveFolderTagTool(
  server: McpServer,
  { c, patUser }: McpToolContext,
): void {
  server.registerTool(
    'remove_folder_tag',
    {
      description: REMOVE_FOLDER_TAG_GUIDANCE,
      inputSchema: mcpRemoveFolderTagSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async (params) => {
      const scopeError = requireScope(patUser, 'documents:write');
      if (scopeError) {
        return scopeError;
      }

      const requester = parseUserId(patUser.userId);
      if (!requester) {
        return toolError(
          'フォルダの管理には、GitHub か Discord のアカウントに紐づく認証トークンが必要です。',
        );
      }

      const { allowed } = await checkRateLimit({
        action: 'mcp-remove-folder-tag',
        key: patUser.userId,
        limit: RATE_LIMIT_FOLDER_UPDATE_LIMIT,
        windowSeconds: RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return toolError(RATE_LIMIT_EXCEEDED_MESSAGE);
      }

      const parseResult = mcpRemoveFolderTagSchema.safeParse(params);
      if (!parseResult.success) {
        return toolError(
          parseResult.error.issues[0]?.message ??
            '入力パラメータの検証に失敗しました。',
        );
      }
      const { folderId, tag } = parseResult.data;

      try {
        const folder = await findFolderById(c.env.DB, folderId);
        // 存在しない場合と、他の利用者のフォルダの場合は、区別しない。
        if (!folder || !isOwnedBy(folder, requester)) {
          return toolError('フォルダが見つかりません。');
        }

        const removedCount = await removeTagFromFolderDocuments(
          c.env.DB,
          folder,
          tag,
          true,
        );
        return toolText(
          [
            `タグ「${tag}」を、フォルダ「${toSingleLine(folder.title)}」と下の階層のフォルダの文書から外しました。`,
            '',
            `- 外した文書の件数: ${removedCount}`,
            '',
            'この操作は元に戻せません。',
          ].join('\n'),
        );
      } catch (error) {
        console.error('MCP フォルダのタグの削除エラー:', error);
        return toolError('タグの削除に失敗しました。');
      }
    },
  );
}
