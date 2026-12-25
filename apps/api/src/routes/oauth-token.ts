/**
 * MCP の OAuth のトークンのエンドポイント (`/api/oauth/token`) のサブルーター。
 *
 * @module
 */

import {
  hashToken,
  MCP_OAUTH_ACCESS_TOKEN_EXPIRATION_SECONDS,
  MCP_OAUTH_REFRESH_TOKEN_EXPIRATION_SECONDS,
  MCP_OAUTH_REFRESH_TOKEN_PREFIX,
  RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT,
  RATE_LIMIT_MCP_OAUTH_TOKEN_WINDOW_SECONDS,
} from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import {
  createMcpAccessToken,
  verifyPkceCodeVerifier,
} from '../lib/auth/mcp-oauth-token.ts';
import {
  areAllowedMcpResources,
  generateMcpOAuthValue,
} from '../lib/auth/mcp-oauth.ts';
import { resolveJwtSecret } from '../lib/auth/view-token.ts';
import { respondOAuthError } from '../lib/http/oauth-responses.ts';
import { createOAuthClientAuthMiddleware } from '../middlewares/oauth-client-auth.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import type { AppEnv } from '../types.ts';

/** トークンの応答の本文 (RFC 6749 5.1)。 */
interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

/** 認可コードの行。 */
interface AuthorizationCodeRow {
  user_id: string;
  redirect_uri: string;
  scopes: string;
  code_challenge: string;
  expires_at: string;
  used_at: string | null;
}

/** 許可の行のうち、再取得に使う列。 */
interface GrantRow {
  id: string;
  user_id: string;
  scopes: string;
  expires_at: string;
}

/** リフレッシュトークンの期限を書き直す最短の間隔 (秒)。再取得のたびに D1 へ書き込まないようにする。 */
const REFRESH_EXTENSION_INTERVAL_SECONDS = 24 * 60 * 60;

/** 応答の組み立てに使う、発行先の許可。 */
interface IssuedGrant {
  userId: string;
  clientId: string;
  grantId: string;
  refreshToken: string;
  scopes: string[];
}

/**
 * 許可に対するアクセストークンを発行して、トークンの応答を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param secret - アクセストークンの署名の元になる鍵。
 * @param grant - 発行先の許可。
 * @returns トークンの応答。
 */
async function respondTokens(
  c: Context<AppEnv>,
  secret: string,
  grant: IssuedGrant,
): Promise<Response> {
  const { userId, clientId, grantId } = grant;
  const responsePayload: TokenResponse = {
    access_token: await createMcpAccessToken(
      { userId, clientId, grantId },
      secret,
    ),
    token_type: 'Bearer',
    expires_in: MCP_OAUTH_ACCESS_TOKEN_EXPIRATION_SECONDS,
    refresh_token: grant.refreshToken,
    scope: grant.scopes.join(' '),
  };
  return c.json(responsePayload, 200);
}

/**
 * 認可コードから発行した許可を取り消す。コードが再び使われた場合に呼ぶ。
 *
 * @param db - D1。
 * @param codeHash - 認可コードのハッシュ。
 * @param clientId - 認証したクライアント。ほかのクライアントの許可は消さない。
 */
async function revokeGrantOfCode(
  db: D1Database,
  codeHash: string,
  clientId: string,
): Promise<void> {
  await db
    .prepare(
      `DELETE FROM oauth_grants
       WHERE authorization_code_hash = ? AND client_id = ?`,
    )
    .bind(codeHash, clientId)
    .run();
}

/**
 * 認可コードを、許可とトークンに交換する。
 *
 * コードの使用済み化と許可の登録は 1 つの `batch` (トランザクション) で行い、
 * 並行する要求が両方成功しないようにする。使用済みのコードが再び使われた場合は、
 * そのコードから発行した許可を取り消す。合わせて、このクライアントの期限切れの行を消す。
 *
 * @param c - 要求のコンテキスト。
 * @param clientId - 認証したクライアント。
 * @param form - 要求のフォーム。
 * @returns トークンの応答か、OAuth のエラー応答。
 */
async function exchangeAuthorizationCode(
  c: Context<AppEnv>,
  clientId: string,
  form: URLSearchParams,
): Promise<Response> {
  const code = form.get('code');
  const redirectUri = form.get('redirect_uri');
  const codeVerifier = form.get('code_verifier');
  if (!code || !redirectUri || !codeVerifier) {
    return respondOAuthError(c, 'invalid_request');
  }
  // 署名鍵が無い場合に、コードを消費しないように、書き込みの前に解決する。
  const secret = resolveJwtSecret(c.env);
  const db = c.env.DB;
  const codeHash = await hashToken(code);

  const row = await db
    .prepare(
      `SELECT user_id, redirect_uri, scopes, code_challenge, expires_at, used_at
       FROM oauth_authorization_codes
       WHERE code_hash = ? AND client_id = ?`,
    )
    .bind(codeHash, clientId)
    .first<AuthorizationCodeRow>();

  // 期限切れの削除で行が消えた後の再利用も、許可の側のハッシュで検知する。
  if (!row || row.used_at !== null) {
    await revokeGrantOfCode(db, codeHash, clientId);
    return respondOAuthError(c, 'invalid_grant');
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  if (
    row.expires_at <= nowIso ||
    row.redirect_uri !== redirectUri ||
    !(await verifyPkceCodeVerifier(codeVerifier, row.code_challenge))
  ) {
    return respondOAuthError(c, 'invalid_grant');
  }

  const grantId = crypto.randomUUID();
  const refreshToken = generateMcpOAuthValue(MCP_OAUTH_REFRESH_TOKEN_PREFIX);
  const scopes = JSON.parse(row.scopes) as string[];
  const unusedCode = `code_hash = ? AND client_id = ?
    AND used_at IS NULL AND expires_at > ?`;

  const [inserted] = await db.batch([
    // 使用済みにする前に、未使用であることを条件に許可を作る。同じトランザクションの中のため、
    // 許可が作られるのは、次の文でコードを使用済みにできる要求だけになる。
    db
      .prepare(
        `INSERT INTO oauth_grants (
          id, client_id, user_id, scopes, refresh_token_hash,
          authorization_code_hash, expires_at, created_at
        )
        SELECT ?, client_id, user_id, scopes, ?, code_hash, ?, ?
        FROM oauth_authorization_codes
        WHERE ${unusedCode}`,
      )
      .bind(
        grantId,
        await hashToken(refreshToken),
        new Date(
          now + MCP_OAUTH_REFRESH_TOKEN_EXPIRATION_SECONDS * 1000,
        ).toISOString(),
        nowIso,
        codeHash,
        clientId,
        nowIso,
      ),
    db
      .prepare(
        `UPDATE oauth_authorization_codes SET used_at = ? WHERE ${unusedCode}`,
      )
      .bind(nowIso, codeHash, clientId, nowIso),
    db
      .prepare(
        `DELETE FROM oauth_authorization_codes
         WHERE client_id = ? AND expires_at <= ?`,
      )
      .bind(clientId, nowIso),
    db
      .prepare(
        'DELETE FROM oauth_grants WHERE client_id = ? AND expires_at <= ?',
      )
      .bind(clientId, nowIso),
  ]);

  // 読み取りの後に、並行する要求がコードを使った場合。再利用として扱う。
  if ((inserted?.meta?.changes ?? 0) === 0) {
    await revokeGrantOfCode(db, codeHash, clientId);
    return respondOAuthError(c, 'invalid_grant');
  }

  return respondTokens(c, secret, {
    userId: row.user_id,
    clientId,
    grantId,
    refreshToken,
    scopes,
  });
}

/**
 * 使われた許可の期限を延ばす。前回の書き込みから 1 日未満の場合は書き込まない。
 *
 * 書き込みを間引くため、最後の利用から期限までは、90 日より最大で 1 日短くなる。
 * 並行する要求が先に延ばした場合は、書き直さない。延長に失敗しても、今回のトークンの発行は続ける。
 *
 * @param db - D1。
 * @param grant - 許可の行。
 */
async function extendGrant(db: D1Database, grant: GrantRow): Promise<void> {
  const extended =
    Date.now() + MCP_OAUTH_REFRESH_TOKEN_EXPIRATION_SECONDS * 1000;
  // 期限がこの時刻以前の場合は、前回の書き込みから 1 日以上が過ぎている。
  const threshold = new Date(
    extended - REFRESH_EXTENSION_INTERVAL_SECONDS * 1000,
  ).toISOString();
  if (grant.expires_at > threshold) {
    return;
  }
  try {
    await db
      .prepare(
        `UPDATE oauth_grants SET expires_at = ?
         WHERE id = ? AND expires_at <= ?`,
      )
      .bind(new Date(extended).toISOString(), grant.id, threshold)
      .run();
  } catch (error) {
    console.error('D1 の許可の期限の延長に失敗しました。', error);
  }
}

/**
 * リフレッシュトークンから、新しいアクセストークンを発行する。
 *
 * リフレッシュトークンは入れ替えず、同じ値を返す。権限は許可のものをそのまま返し、
 * `scope` の指定は、許可の範囲内であることだけを確かめる。
 *
 * @param c - 要求のコンテキスト。
 * @param clientId - 認証したクライアント。
 * @param form - 要求のフォーム。
 * @returns トークンの応答か、OAuth のエラー応答。
 */
async function refreshAccessToken(
  c: Context<AppEnv>,
  clientId: string,
  form: URLSearchParams,
): Promise<Response> {
  const refreshToken = form.get('refresh_token');
  if (!refreshToken) {
    return respondOAuthError(c, 'invalid_request');
  }
  const secret = resolveJwtSecret(c.env);
  const db = c.env.DB;

  const grant = await db
    .prepare(
      `SELECT id, user_id, scopes, expires_at
       FROM oauth_grants
       WHERE refresh_token_hash = ? AND client_id = ? AND expires_at > ?`,
    )
    .bind(
      await hashToken(refreshToken),
      clientId,
      new Date(Date.now()).toISOString(),
    )
    .first<GrantRow>();
  if (!grant) {
    return respondOAuthError(c, 'invalid_grant');
  }

  const scopes = JSON.parse(grant.scopes) as string[];
  const requested = (form.get('scope') ?? '').split(' ').filter(Boolean);
  if (requested.some((scope) => !scopes.includes(scope))) {
    return respondOAuthError(c, 'invalid_scope');
  }

  await extendGrant(db, grant);

  return respondTokens(c, secret, {
    userId: grant.user_id,
    clientId,
    grantId: grant.id,
    refreshToken,
    scopes,
  });
}

/**
 * MCP の OAuth のトークンのエンドポイントのサブルーター (`/api/oauth/token`)。
 *
 * ### `POST /`
 *
 * クライアント認証を必須とし、回数は `client_id` の単位で制限する (要求元の IP は接続先のサービスで共有される)。
 * 認証に失敗した要求は数えないため、`client_id` を知る第三者が、回数の枠を使い切ることはできない。
 *
 * `grant_type` が `authorization_code` の要求は、認可コード、`redirect_uri`、PKCE の `code_verifier` を照合し、
 * アクセストークンとリフレッシュトークンを返す。
 * `grant_type` が `refresh_token` の要求は、リフレッシュトークンを入れ替えずに、新しいアクセストークンを返す。
 * リフレッシュトークンの期限は、最後の利用から 90 日とする。
 * 期限の書き込みは 1 日に 1 回までのため、実際の期限は最大で 1 日短くなる。
 * どちらの `grant_type` でも、`resource` は指定がある場合はこのサーバーの MCP に限る。
 */
export const oauthTokenRouter = new Hono<AppEnv>();

/** 回数の制限。`client_id` の単位で数える。 */
const tokenRateLimit = createRateLimitMiddleware<AppEnv>({
  action: 'oauth-token',
  limit: RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT,
  windowSeconds: RATE_LIMIT_MCP_OAUTH_TOKEN_WINDOW_SECONDS,
  keyGenerator: (c) => (c as Context<AppEnv>).get('oauthClient')!.clientId,
});

oauthTokenRouter.post(
  '/',
  ...createOAuthClientAuthMiddleware(),
  tokenRateLimit,
  async (c) => {
    const { clientId, form } = c.get('oauthClient')!;

    const grantType = form.get('grant_type');
    if (!grantType) {
      return respondOAuthError(c, 'invalid_request');
    }
    if (
      !areAllowedMcpResources(
        form.getAll('resource'),
        new URL(c.req.url).origin,
      )
    ) {
      return respondOAuthError(c, 'invalid_target');
    }

    try {
      if (grantType === 'authorization_code') {
        return await exchangeAuthorizationCode(c, clientId, form);
      }
      if (grantType === 'refresh_token') {
        return await refreshAccessToken(c, clientId, form);
      }
    } catch (error) {
      console.error('トークンの発行に失敗しました。', error);
      return respondOAuthError(c, 'server_error', 500);
    }
    return respondOAuthError(c, 'unsupported_grant_type');
  },
);
