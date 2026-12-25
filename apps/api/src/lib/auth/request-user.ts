/**
 * リクエストの利用者の解決。
 *
 * セッションの Cookie と PAT の `Authorization` ヘッダーから利用者を引き、結果を Hono のコンテキストへ、
 * 保存する。ミドルウェアと、認可の判定 (`lib/*`、`routes/*`) の両方から使うため、ミドルウェアの層には置かない。
 *
 * @module
 */

import { AUTH_SESSION_COOKIE_NAME, type AuthUser } from '@patto-md/shared';
import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppEnv, PatAuthContext } from '../../types.ts';
import { extractBearerToken } from './bearer.ts';
import {
  isPat,
  parseUserId,
  safelyGetExecutionCtx,
  verifyAndResolvePat,
} from './pat.ts';
import { verifySessionToken } from './session.ts';
import { resolveJwtSecret } from './view-token.ts';

/**
 * Hono コンテキストからセッションユーザーを解決・取得する。
 *
 * コンテキストキャッシュ(`c.get('user')`)が存在する場合はそれを優先し、
 * 未解決の場合はリクエスト Cookie からセッション JWT を検証してコンテキストへ保存した上で返却する。
 * 未認証またはセッション無効時は `null` を返却する。
 *
 * @param c - Hono コンテキスト。
 * @returns 解決されたログインユーザー情報。未認証時は `null`。
 * @throws {Error} セッション Cookie があり、署名用秘密鍵を解決できない場合 (`resolveJwtSecret`)。
 */
export async function resolveSessionUser(
  c: Context<AppEnv>,
): Promise<AuthUser | null> {
  const cachedUser = c.get('user');
  if (cachedUser !== undefined) {
    return cachedUser;
  }

  const token = getCookie(c, AUTH_SESSION_COOKIE_NAME);
  if (!token) {
    c.set('user', null);
    return null;
  }

  const secret = resolveJwtSecret(c.env);
  const user = await verifySessionToken(token, secret);
  c.set('user', user);
  return user;
}

/**
 * Hono コンテキストから PAT 認可情報を解決・取得する。
 *
 * コンテキストキャッシュ(`c.get('patUser')`)が存在する場合はそれを優先する。
 * MCP では、認可ミドルウェアがアクセストークンから解決した利用者も、このキャッシュに入る。
 * 未解決の場合は `Authorization: Bearer <token>` を抽出し、`isPat(token)` で形式検証した上で、
 * D1 の `user_api_tokens` テーブルをハッシュ値で照合する。
 *
 * トークンが存在しない、形式が不正、DBに存在しない、または有効期限切れの場合は `null` を返却する。
 * 認可成功時はコンテキスト変数 `patUser` および互換用 `user` を設定する。
 *
 * @param c - Hono コンテキスト。
 * @returns 解決された PAT 認可情報。未認可または無効時は `null`。
 */
export async function resolvePatAuth(
  c: Context<AppEnv>,
): Promise<PatAuthContext | null> {
  const cached = c.get('patUser');
  if (cached !== undefined) {
    return cached;
  }

  const authHeader = c.req.header('Authorization');
  const token = extractBearerToken(authHeader);

  if (!token || !isPat(token)) {
    c.set('patUser', null);
    return null;
  }

  const patUser = await verifyAndResolvePat({
    db: c.env.DB,
    token,
    executionCtx: safelyGetExecutionCtx(c),
  });

  c.set('patUser', patUser);

  if (patUser && !c.get('user')) {
    const parsedUser = parseUserId(patUser.userId);
    if (parsedUser) {
      c.set('user', {
        provider: parsedUser.provider,
        providerUserId: parsedUser.providerUserId,
        username: patUser.name,
        avatarUrl: null,
      });
    }
  }

  return patUser;
}
