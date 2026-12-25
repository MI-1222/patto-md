/**
 * Remote MCP の OAuth 認可で共有する検査。
 *
 * @module
 */

import {
  MAX_MCP_OAUTH_REDIRECT_URI_LENGTH,
  MCP_OAUTH_REDIRECT_HOSTS,
  MCP_OAUTH_REDIRECT_PATH_PREFIXES,
} from '../constants/mcp-oauth.ts';

/**
 * OAuth クライアントへ登録できるリダイレクト URI かを判定する。
 *
 * `https`、許可するホストの完全一致、許可するパスで始まることを条件とする。
 * ユーザー情報、ポート、フラグメントは受け付けない。
 *
 * 認可の要求では登録した文字列との完全一致で照合するため、URL の解析で書き換わる表記
 * (大文字のホスト、既定ポートの明示、`..`、`\`、前後の空白など) も受け付けない。
 *
 * @param value - 判定する文字列。前後の空白は、呼び出し側で除く。
 * @returns 登録できる場合は `true`。
 */
export function isAllowedMcpOAuthRedirectUri(value: string): boolean {
  if (value.length > MAX_MCP_OAUTH_REDIRECT_URI_LENGTH || value.includes('#')) {
    return false;
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }

  return (
    url.href === value &&
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    (MCP_OAUTH_REDIRECT_HOSTS as readonly string[]).includes(url.hostname) &&
    MCP_OAUTH_REDIRECT_PATH_PREFIXES.some(
      (prefix) =>
        url.pathname.startsWith(prefix) && url.pathname.length > prefix.length,
    )
  );
}
