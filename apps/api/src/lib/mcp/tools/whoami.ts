/**
 * `whoami` ツール。認証に使ったトークンの所有者の情報と、認可スコープの一覧を返す。
 *
 * @module
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { toSingleLine } from '../mcp-format.ts';
import { toolText } from '../tool-result.ts';
import { parseUserId } from '../../auth/pat.ts';
import type { McpToolContext } from './context.ts';

/**
 * `whoami` ツールを MCP サーバーへ登録する。
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの利用者。
 */
export function registerWhoamiTool(
  server: McpServer,
  { patUser }: McpToolContext,
): void {
  server.registerTool(
    'whoami',
    {
      description:
        '認証に使っているトークンの所有者の情報と、権限の一覧を取得します。',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const parsedUser = parseUserId(patUser.userId);
      return toolText(
        [
          `ユーザーID: ${patUser.userId}`,
          // OAuth の接続では、名前はトークンではなく、利用者が発行したクライアントのもの。
          `${patUser.oauthClientId ? 'クライアント名' : 'トークン名'}: ${toSingleLine(patUser.name)}`,
          parsedUser ? `認証プロバイダ: ${parsedUser.provider}` : null,
          `権限: ${patUser.scopes.join(', ')}`,
        ]
          .filter(Boolean)
          .join('\n'),
      );
    },
  );
}
