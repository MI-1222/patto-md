/**
 * Remote MCP の OAuth クライアントの管理サブルーター。
 *
 * @module
 */

import {
  createMcpOAuthClientRequestSchema,
  hashToken,
  MAX_MCP_OAUTH_CLIENTS_PER_USER,
  MCP_OAUTH_CLIENT_ID_PREFIX,
  MCP_OAUTH_CLIENT_SECRET_PREFIX,
  RATE_LIMIT_MCP_OAUTH_CLIENT_CREATE_LIMIT,
  RATE_LIMIT_MCP_OAUTH_CLIENT_CREATE_WINDOW_SECONDS,
  type CreateMcpOAuthClientResponse,
  type DeleteMcpOAuthClientResponse,
  type McpOAuthClientListResponse,
} from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import { generateMcpOAuthValue } from '../lib/auth/mcp-oauth.ts';
import { buildUserId } from '../lib/auth/pat.ts';
import { errorBody, parseJsonBody } from '../lib/http/responses.ts';
import { requireFrontendOrigin } from '../middlewares/origin.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import {
  authSessionMiddleware,
  requireAuthMiddleware,
} from '../middlewares/session.ts';
import type { AppEnv } from '../types.ts';

/**
 * OAuth クライアントの管理のサブルーター。
 *
 * 全エンドポイントでセッションを検証し、ログイン中の利用者の行だけを扱う。
 *
 * ### `POST /api/user/oauth-clients` (発行)
 *
 * 名前とリダイレクト URI を受け取り、`client_id` と Client Secret を発行する。
 * Client Secret は本レスポンスでのみ返し、D1 にはハッシュだけを保存する。
 *
 * 自分のフロントエンド以外からの要求は `403`、レート制限の超過は `429`、
 * 保持件数が上限に達している場合は `409` を返す。
 * レート制限の回数には、`400` や `409` になる要求も含む。
 *
 * ### `GET /api/user/oauth-clients` (一覧)
 *
 * 発行済みのクライアントを新しい順に返す。Client Secret とそのハッシュは返さない。
 *
 * ### `DELETE /api/user/oauth-clients/:id` (削除)
 *
 * 指定されたクライアントを削除する。そのクライアントの認可コードと許可も消えるため、
 * 発行済みのアクセストークンとリフレッシュトークンは使えなくなる。
 * 自分のフロントエンド以外からの要求は `403`、存在しないか他人のクライアントは `404` を返す。
 */
export const userOAuthClientsRouter = new Hono<AppEnv>();

userOAuthClientsRouter.use('*', authSessionMiddleware());
userOAuthClientsRouter.use('*', requireAuthMiddleware());

/** 発行のレート制限。IP を変えて回避できないように、ユーザー単位で数える。 */
const clientCreateRateLimit = createRateLimitMiddleware<AppEnv>({
  action: 'oauth-client-create',
  limit: RATE_LIMIT_MCP_OAUTH_CLIENT_CREATE_LIMIT,
  windowSeconds: RATE_LIMIT_MCP_OAUTH_CLIENT_CREATE_WINDOW_SECONDS,
  keyGenerator: (c) => {
    const user = (c as Context<AppEnv>).get('user')!;
    return buildUserId(user.provider, user.providerUserId);
  },
});

/** D1 から取得する一覧の行。 */
interface D1OAuthClientListRow {
  id: string;
  name: string;
  redirect_uri: string;
  created_at: string;
}

userOAuthClientsRouter.post(
  '/',
  requireFrontendOrigin(),
  clientCreateRateLimit,
  async (c) => {
    const currentUser = c.get('user')!;
    const userId = buildUserId(
      currentUser.provider,
      currentUser.providerUserId,
    );

    const parseResult = await parseJsonBody(
      c,
      createMcpOAuthClientRequestSchema,
      'リクエストパラメータの検証に失敗しました。',
    );
    if (!parseResult.ok) {
      return parseResult.response;
    }

    const { name, redirectUri } = parseResult.data;

    const clientId = generateMcpOAuthValue(MCP_OAUTH_CLIENT_ID_PREFIX);
    const clientSecret = generateMcpOAuthValue(MCP_OAUTH_CLIENT_SECRET_PREFIX);
    let secretHash: string;
    try {
      secretHash = await hashToken(clientSecret);
    } catch (error) {
      console.error('Client Secret のハッシュ計算に失敗しました。', error);
      return c.json(errorBody('クライアントの生成に失敗しました。'), 500);
    }
    const createdAt = new Date().toISOString();

    let insertedCount: number;
    try {
      // 同時の要求で上限を超えないように、件数の確認と挿入を1文で行う。
      const result = await c.env.DB.prepare(
        `INSERT INTO oauth_clients (
          id,
          user_id,
          name,
          secret_hash,
          redirect_uri,
          created_at
        )
        SELECT ?, ?, ?, ?, ?, ?
        WHERE (SELECT COUNT(*) FROM oauth_clients WHERE user_id = ?) < ?`,
      )
        .bind(
          clientId,
          userId,
          name,
          secretHash,
          redirectUri,
          createdAt,
          userId,
          MAX_MCP_OAUTH_CLIENTS_PER_USER,
        )
        .run();
      insertedCount = result.meta?.changes ?? 0;
    } catch (error) {
      console.error('D1 への OAuth クライアントの保存に失敗しました。', error);
      return c.json(errorBody('クライアントの保存に失敗しました。'), 500);
    }

    if (insertedCount === 0) {
      return c.json(
        errorBody(
          `発行できるクライアントは${MAX_MCP_OAUTH_CLIENTS_PER_USER}件までです。不要なクライアントを削除してから発行してください。`,
        ),
        409,
      );
    }

    const responsePayload: CreateMcpOAuthClientResponse = {
      id: clientId,
      name,
      clientSecret,
      redirectUri,
      createdAt,
    };

    c.header('Cache-Control', 'no-store');
    return c.json(responsePayload, 201);
  },
);

userOAuthClientsRouter.get('/', async (c) => {
  const currentUser = c.get('user')!;
  const userId = buildUserId(currentUser.provider, currentUser.providerUserId);

  let rows: D1OAuthClientListRow[];
  try {
    const result = await c.env.DB.prepare(
      `SELECT id, name, redirect_uri, created_at
      FROM oauth_clients
      WHERE user_id = ?
      ORDER BY created_at DESC`,
    )
      .bind(userId)
      .all<D1OAuthClientListRow>();

    rows = result.results ?? [];
  } catch (error) {
    console.error(
      'D1 からの OAuth クライアントの一覧取得に失敗しました。',
      error,
    );
    return c.json(errorBody('クライアント一覧の取得に失敗しました。'), 500);
  }

  const responsePayload: McpOAuthClientListResponse = {
    clients: rows.map((row) => ({
      id: row.id,
      name: row.name,
      redirectUri: row.redirect_uri,
      createdAt: row.created_at,
    })),
  };

  c.header('Cache-Control', 'private, no-cache, no-store');
  return c.json(responsePayload, 200);
});

userOAuthClientsRouter.delete('/:id', requireFrontendOrigin(), async (c) => {
  const currentUser = c.get('user')!;
  const userId = buildUserId(currentUser.provider, currentUser.providerUserId);
  const id = c.req.param('id');

  try {
    // 認可コードと許可は、外部キーの `ON DELETE CASCADE` で消える。
    const result = await c.env.DB.prepare(
      `DELETE FROM oauth_clients
       WHERE id = ? AND user_id = ?`,
    )
      .bind(id, userId)
      .run();

    if ((result.meta?.changes ?? 0) === 0) {
      return c.json(errorBody('指定されたクライアントが見つかりません。'), 404);
    }
  } catch (error) {
    console.error('D1 からの OAuth クライアントの削除に失敗しました。', error);
    return c.json(errorBody('クライアントの削除に失敗しました。'), 500);
  }

  const responsePayload: DeleteMcpOAuthClientResponse = {
    success: true,
  };

  c.header('Cache-Control', 'no-store');
  return c.json(responsePayload, 200);
});
