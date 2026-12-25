/**
 * Remote MCP の OAuth 認可で使う秘密の値の生成。
 *
 * 保存するのは `hashToken` (`packages/shared`) によるハッシュだけで、平文は発行の応答でしか返さない。
 *
 * @module
 */

import { bytesToBase64Url, TOKEN_ENTROPY_BYTES } from '@patto-md/shared';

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
