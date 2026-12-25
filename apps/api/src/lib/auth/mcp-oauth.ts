/**
 * Remote MCP の OAuth 認可で、複数の経路が使う値と処理。
 *
 * エンドポイントと保護するリソース (MCP) のパス、秘密の値の生成を持つ。
 * 秘密の値は、保存するのは `hashToken` (`packages/shared`) によるハッシュだけで、平文は発行の応答でしか返さない。
 *
 * @module
 */

import { bytesToBase64Url, TOKEN_ENTROPY_BYTES } from '@patto-md/shared';

/** 同意の画面の、Web のオリジン上のパス。 */
export const MCP_OAUTH_AUTHORIZE_PAGE_PATH = '/oauth/authorize';

/** トークンのエンドポイントの、API のオリジン上のパス。 */
export const MCP_OAUTH_TOKEN_PATH = '/api/oauth/token';

/** 失効のエンドポイントの、API のオリジン上のパス。 */
export const MCP_OAUTH_REVOCATION_PATH = '/api/oauth/revoke';

/** MCP を受け付けるパス。先頭が、メタデータで案内する正式なパス。 */
export const MCP_RESOURCE_PATHS = ['/api/mcp', '/mcp'] as const;

/**
 * 接頭辞を付けた、推測できないランダムな値を生成する。
 *
 * 本体は 256 ビットの暗号論的乱数を URL セーフな Base64 にした 43 文字。
 *
 * @param prefix - 値の種別を表す接頭辞 (`MCP_OAUTH_*_PREFIX`)。
 * @returns `${prefix}` に本体を続けた文字列。
 */
export function generateMcpOAuthValue(prefix: string): string {
  const bytes = new Uint8Array(TOKEN_ENTROPY_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}${bytesToBase64Url(bytes)}`;
}
