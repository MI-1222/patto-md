/**
 * `Authorization` ヘッダーの処理。
 *
 * @module
 */

/**
 * `Authorization` ヘッダー文字列から `Bearer` トークンを抽出する。
 *
 * @param authHeader - `Authorization` ヘッダー値。
 * @returns 抽出されたトークン文字列。存在しないまたは形式不正時は `null`。
 */
export function extractBearerToken(authHeader?: string | null): string | null {
  if (!authHeader) {
    return null;
  }
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) {
    return null;
  }
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}
