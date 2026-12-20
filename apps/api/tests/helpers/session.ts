/**
 * ログイン中の利用者を装うための、セッションの部品。
 */

import { AUTH_SESSION_COOKIE_NAME } from '@patto-md/shared';
import { createSessionToken } from '../../src/lib/auth/session.ts';

/**
 * GitHub のログイン中の利用者のセッションの Cookie を返す関数を作る。
 *
 * 返す関数は、利用者の ID を受け取り、`Cookie` ヘッダーの組を返す。
 * 表示名は ID と同じにする。ID を省略した場合は `owner` を使う。
 *
 * @param secret - セッションの署名に使う秘密鍵。テストの環境の `JWT_SECRET` と同じ値を渡す。
 * @returns 利用者の ID から `Cookie` ヘッダーの組を返す関数。
 */
export function createSessionCookie(
  secret: string,
): (providerUserId?: string) => Promise<Record<string, string>> {
  return async (providerUserId = 'owner') => {
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId,
        username: providerUserId,
        avatarUrl: null,
      },
      secret,
    );
    return { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` };
  };
}
