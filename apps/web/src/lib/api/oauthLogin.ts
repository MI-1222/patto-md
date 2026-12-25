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

/** ログインに失敗して戻る URL で、API が失敗の種類を渡すクエリの名前。 */
export const OAUTH_ERROR_PARAM = 'auth_error';

/**
 * ログインの失敗の種類を、利用者に示す文言にする。
 *
 * @param errorCode - API が `auth_error` で渡す値 (`cancelled`、`csrf_failed` など)。
 * @returns 表示する文言。知らない値は、汎用の文言にする。
 */
export function describeOAuthError(errorCode: string): string {
  switch (errorCode) {
    // 利用者の中止のほか、認証の提供元がエラーを返した場合も含む。
    case 'cancelled':
      return 'ログインは完了しませんでした。';
    // 認証の設定が無い場合などで、やり直しても解決しない。
    case 'server_error':
    case 'unsupported_provider':
      return 'このログインの方法は、このサイトでは利用できません。';
    // state の Cookie が切れた場合を含む。2 段階認証などで時間がかかると起きる。
    case 'csrf_failed':
      return 'ログインの確認に失敗しました。時間が空いた可能性があるため、もう一度お試しください。';
    default:
      return 'ログインに失敗しました。もう一度お試しください。';
  }
}
