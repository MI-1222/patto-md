import type { OAuthProvider } from '@patto-md/shared';

/**
 * OAuth のログインを始める URL を作る。
 *
 * @param apiBaseUrl - 接続先 API のベース URL。
 * @param provider - ログインに使うサービス。
 * @param returnTo - ログインの後に戻るパス。符号化する前の値を渡す。
 * @returns ログインを始める URL。
 */
export function buildOAuthLoginUrl(
  apiBaseUrl: string,
  provider: OAuthProvider,
  returnTo: string,
): string {
  return `${apiBaseUrl}/api/auth/${provider}?return_to=${encodeURIComponent(returnTo)}`;
}
