/** OAuth認証セッション解決およびガード用 Hono ミドルウェア。 */
import type { MiddlewareHandler } from 'hono';
import { resolveSessionUser } from '../lib/auth/request-user.ts';
import type { AppEnv } from '../types.ts';

/**
 * リクエストの Cookie からセッション JWT を検証し、ログインユーザー情報をコンテキストへ設定するミドルウェア。
 *
 * セッションが存在しない場合や無効な場合でも処理を遮断せず、`c.get('user')` に `null` を設定して後続へ渡す。
 *
 * @returns Hono ミドルウェアハンドラー。
 */
export function authSessionMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    await resolveSessionUser(c);
    return next();
  };
}

/** ログイン済みセッションを必須とし、未認証リクエストを `401` で遮断するガードミドルウェア。 */
export function requireAuthMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = c.get('user');
    if (!user) {
      return c.json(
        {
          error: {
            message: 'ログインが必要です。',
          },
        },
        401,
      );
    }

    return next();
  };
}
