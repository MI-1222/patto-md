/**
 * `whoami` ツール。PAT の所有者情報と認可スコープの一覧を返す。
 *
 * @module
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { toolText } from '../tool-result.ts';
import { parseUserId } from '../../auth/pat.ts';
import type { McpToolContext } from './context.ts';

/**
 * `whoami` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの PAT 利用者。
 */
export function registerWhoamiTool(
  server: McpServer,
  { patUser }: McpToolContext,
): void {
  server.registerTool(
    'whoami',
    {
      description:
        '現在設定されているPATトークンの所有者情報および認可スコープ一覧を取得します。',
      inputSchema: {},
    },
    async () => {
      const parsedUser = parseUserId(patUser.userId);
      return toolText(
        [
          `ユーザーID: ${patUser.userId}`,
          `トークン名: ${patUser.name}`,
          parsedUser ? `認証プロバイダ: ${parsedUser.provider}` : null,
          `認可スコープ: ${patUser.scopes.join(', ')}`,
        ]
          .filter(Boolean)
          .join('\n'),
      );
    },
  );
}
