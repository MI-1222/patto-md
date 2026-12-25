/**
 * MCP の OAuth の失効のエンドポイント (`/api/oauth/revoke`) のサブルーター。
 *
 * @module
 */

import {
  hashToken,
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  MCP_OAUTH_REFRESH_TOKEN_PREFIX,
  RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT,
  RATE_LIMIT_MCP_OAUTH_TOKEN_WINDOW_SECONDS,
} from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import { verifyMcpAccessToken } from '../lib/auth/mcp-oauth-token.ts';
import { resolveJwtSecret } from '../lib/auth/view-token.ts';
import { respondOAuthError } from '../lib/http/oauth-responses.ts';
import { createOAuthClientAuthMiddleware } from '../middlewares/oauth-client-auth.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import type { AppEnv } from '../types.ts';

/**
 * トークンが指す許可の行を削除する。
 *
 * ほかのクライアントの許可と、知らないトークンは何もしない。
 *
 * @param c - 要求のコンテキスト。
 * @param clientId - 認証したクライアント。
 * @param token - リフレッシュトークンか、期限内のアクセストークン。
 */
async function revokeGrantOfToken(
  c: Context<AppEnv>,
  clientId: string,
  token: string,
): Promise<void> {
  if (token.startsWith(MCP_OAUTH_REFRESH_TOKEN_PREFIX)) {
    await c.env.DB.prepare(
      'DELETE FROM oauth_grants WHERE refresh_token_hash = ? AND client_id = ?',
    )
      .bind(await hashToken(token), clientId)
      .run();
    return;
  }

  if (token.startsWith(MCP_OAUTH_ACCESS_TOKEN_PREFIX)) {
    const claims = await verifyMcpAccessToken(token, resolveJwtSecret(c.env));
    if (claims) {
      await c.env.DB.prepare(
        'DELETE FROM oauth_grants WHERE id = ? AND client_id = ?',
      )
        .bind(claims.grantId, clientId)
        .run();
    }
  }
}

/**
 * MCP の OAuth の失効のエンドポイントのサブルーター (`/api/oauth/revoke`、RFC 7009)。
 *
 * ### `POST /`
 *
 * クライアント認証を必須とし、`token` が指す許可を削除する。許可を削除すると、
 * そのリフレッシュトークンとアクセストークンはどちらも使えなくなる。
 * `token` が無効な場合も 200 を返す。`token_type_hint` は使わず、接頭辞で種類を判別する。
 * 回数は `client_id` の単位で制限する。
 */
export const oauthRevocationRouter = new Hono<AppEnv>();

/** 回数の制限。`client_id` の単位で数える。 */
const revocationRateLimit = createRateLimitMiddleware<AppEnv>({
  action: 'oauth-revoke',
  limit: RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT,
  windowSeconds: RATE_LIMIT_MCP_OAUTH_TOKEN_WINDOW_SECONDS,
  keyGenerator: (c) => (c as Context<AppEnv>).get('oauthClient')!.clientId,
});

oauthRevocationRouter.post(
  '/',
  ...createOAuthClientAuthMiddleware(),
  revocationRateLimit,
  async (c) => {
    const { clientId, form } = c.get('oauthClient')!;

    const token = form.get('token');
    if (!token) {
      return respondOAuthError(c, 'invalid_request');
    }
    try {
      await revokeGrantOfToken(c, clientId, token);
    } catch (error) {
      console.error('トークンの失効に失敗しました。', error);
      return respondOAuthError(c, 'server_error', 500);
    }
    return c.body(null, 200);
  },
);
