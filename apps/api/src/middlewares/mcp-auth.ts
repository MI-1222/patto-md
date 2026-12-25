/**
 * MCP のエンドポイントの認可ミドルウェア。PAT と OAuth のアクセストークンを受け付ける。
 *
 * REST の API は PAT だけを解決するため、アクセストークンを受け付ける経路はここに限る。
 *
 * @module
 */

import { MCP_OAUTH_ACCESS_TOKEN_PREFIX } from '@patto-md/shared';
import type { Context, MiddlewareHandler } from 'hono';
import { extractBearerToken } from '../lib/auth/bearer.ts';
import { resolveMcpOAuthAuth } from '../lib/auth/mcp-oauth-grant.ts';
import {
  MCP_OAUTH_RESOURCE_METADATA_PATH,
  MCP_RESOURCE_PATHS,
} from '../lib/auth/mcp-oauth.ts';
import { isPat } from '../lib/auth/pat.ts';
import { resolvePatAuth } from '../lib/auth/request-user.ts';
import { resolveJwtSecret } from '../lib/auth/view-token.ts';
import { errorBody, respondDatabaseError } from '../lib/http/responses.ts';
import type { AppEnv, PatAuthContext } from '../types.ts';

/**
 * 認可の失敗の応答を返す。接続元が認可サーバーを探せるように、`WWW-Authenticate` にメタデータの URL を示す。
 *
 * @param c - 要求のコンテキスト。
 * @param message - 本文のエラーの文言。
 * @param hasToken - トークンが指定されていた場合は `true`。`error="invalid_token"` を付ける (RFC 6750)。
 * @returns 401 の応答。
 */
function respondUnauthorized(
  c: Context<AppEnv>,
  message: string,
  hasToken: boolean,
): Response {
  const { origin, pathname } = new URL(c.req.url);
  // 接続元が使う MCP の URL と、メタデータの `resource` を一致させる (RFC 9728)。
  const resourcePath =
    MCP_RESOURCE_PATHS.find(
      (path) => pathname === path || pathname.startsWith(`${path}/`),
    ) ?? MCP_RESOURCE_PATHS[0];
  const error = hasToken ? 'error="invalid_token", ' : '';
  c.header(
    'WWW-Authenticate',
    `Bearer ${error}resource_metadata="${origin}${MCP_OAUTH_RESOURCE_METADATA_PATH}${resourcePath}"`,
  );
  return c.json(errorBody(message), 401);
}

/**
 * MCP の要求の利用者を、PAT かアクセストークンから解決するミドルウェアを生成する。
 *
 * どちらで解決した場合も、結果は `c.get('patUser')` に保存する。
 * アクセストークンの場合は `oauthClientId` を持つ。CORS のプリフライトは、認可せずに通す。
 *
 * @returns Hono のミドルウェア。認可できない場合は 401、許可の参照に失敗した場合は 500 を返す。
 */
export function createMcpAuthMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return next();
    }

    const token = extractBearerToken(c.req.header('Authorization'));
    if (!token) {
      return respondUnauthorized(
        c,
        '認証トークンが指定されていません。',
        false,
      );
    }

    const invalidMessage = '無効または有効期限切れの認証トークンです。';
    if (isPat(token)) {
      if (!(await resolvePatAuth(c))) {
        return respondUnauthorized(c, invalidMessage, true);
      }
      return next();
    }
    if (!token.startsWith(MCP_OAUTH_ACCESS_TOKEN_PREFIX)) {
      return respondUnauthorized(c, '無効な認証トークン形式です。', true);
    }

    const secret = resolveJwtSecret(c.env);
    let auth: PatAuthContext | null;
    try {
      auth = await resolveMcpOAuthAuth(c.env.DB, token, secret);
    } catch (error) {
      // 401 にすると接続元が再認可を始めるため、参照の失敗は分けて返す。
      console.error('D1 からの OAuth の許可の参照に失敗しました。', error);
      return respondDatabaseError(c);
    }
    if (!auth) {
      return respondUnauthorized(c, invalidMessage, true);
    }
    c.set('patUser', auth);
    return next();
  };
}
