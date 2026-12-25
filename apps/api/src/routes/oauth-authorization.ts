/**
 * MCP の OAuth の同意 (`/api/oauth/authorize`) のサブルーター。
 *
 * @module
 */

import {
  hashToken,
  MAX_MCP_OAUTH_AUTHORIZATION_QUERY_LENGTH,
  MCP_OAUTH_AUTHORIZATION_CODE_EXPIRATION_SECONDS,
  MCP_OAUTH_AUTHORIZATION_CODE_PREFIX,
  MCP_OAUTH_OTHER_ACCOUNT_REASON,
  mcpOAuthDecisionRequestSchema,
  RATE_LIMIT_MCP_OAUTH_CONSENT_LIMIT,
  RATE_LIMIT_MCP_OAUTH_CONSENT_WINDOW_SECONDS,
  type McpOAuthAuthorizationInfo,
  type McpOAuthDecisionResponse,
} from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import {
  buildClientRedirectUrl,
  readSingleParam,
  validateAuthorizationRequest,
} from '../lib/auth/mcp-oauth-request.ts';
import { generateMcpOAuthValue } from '../lib/auth/mcp-oauth.ts';
import { buildUserId } from '../lib/auth/pat.ts';
import {
  errorBody,
  parseJsonBody,
  respondDatabaseError,
} from '../lib/http/responses.ts';
import { requireFrontendOrigin } from '../middlewares/origin.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import {
  authSessionMiddleware,
  requireAuthMiddleware,
} from '../middlewares/session.ts';
import type { AppEnv } from '../types.ts';

/** 認可の要求が指すクライアント。 */
interface AuthorizationClient {
  id: string;
  user_id: string;
  name: string;
  redirect_uri: string;
}

/**
 * ログイン中の利用者の ID を返す。`requireAuthMiddleware` の後で使う。
 *
 * @param c - 要求のコンテキスト。
 */
function currentUserId(c: Context<AppEnv>): string {
  const user = c.get('user')!;
  return buildUserId(user.provider, user.providerUserId);
}

/**
 * 認可の要求のクライアントと戻り先を照合する。
 *
 * ここで失敗した要求は、戻り先を信用できないため、接続元へは戻さない。
 *
 * @param c - 要求のコンテキスト。
 * @param params - 認可の要求のパラメータ。
 * @returns クライアント。失敗した場合は、そのまま返せる応答。
 */
async function findAuthorizationClient(
  c: Context<AppEnv>,
  params: URLSearchParams,
): Promise<
  { ok: true; client: AuthorizationClient } | { ok: false; response: Response }
> {
  const reject = (response: Response) => ({ ok: false as const, response });

  const clientId = readSingleParam(params, 'client_id');
  if (clientId === null) {
    return reject(c.json(errorBody('クライアントの指定が不正です。'), 400));
  }

  let client: AuthorizationClient | null;
  try {
    client = await c.env.DB.prepare(
      `SELECT id, user_id, name, redirect_uri
       FROM oauth_clients
       WHERE id = ?`,
    )
      .bind(clientId)
      .first<AuthorizationClient>();
  } catch (error) {
    console.error('D1 からの OAuth クライアントの参照に失敗しました。', error);
    return reject(respondDatabaseError(c));
  }

  if (!client) {
    return reject(
      c.json(errorBody('このクライアントは登録されていません。'), 400),
    );
  }
  if (client.user_id !== currentUserId(c)) {
    return reject(
      c.json(
        {
          error: {
            message:
              'このクライアントは、別のアカウントで発行されています。発行したアカウントでログインしてください。',
            details: { reason: MCP_OAUTH_OTHER_ACCOUNT_REASON },
          },
        },
        403,
      ),
    );
  }
  if (readSingleParam(params, 'redirect_uri') !== client.redirect_uri) {
    return reject(
      c.json(errorBody('リダイレクトURIが、登録した値と一致しません。'), 400),
    );
  }

  return { ok: true, client };
}

/**
 * MCP の OAuth の同意のサブルーター (`/api/oauth/authorize`)。
 *
 * Web の同意の画面が、セッションの Cookie を付けて呼ぶ。
 * 認可コードは、クライアントを発行した本人がログインしている場合にだけ発行する。
 *
 * ### `GET /` (同意の画面の内容)
 *
 * 認可の要求のクエリをそのまま受け取り、クライアントの名前、戻り先のホスト、要求された権限を返す。
 *
 * ### `POST /` (許可と拒否)
 *
 * クエリを改めて検証し、認可コードか拒否を付けた戻り先を返す。自分のフロントエンドからの要求に限り、
 * 回数を利用者単位で制限する。許可できる権限は、要求の範囲内に限る。
 *
 * どちらも、クライアントか戻り先の誤りは 400、発行者と違うアカウントは 403 を返し、戻り先を示さない。
 * 要求のほかの値の誤りは、`GET` が接続元への戻り先を返し、`POST` は 400 を返す。
 */
export const oauthAuthorizationRouter = new Hono<AppEnv>();

oauthAuthorizationRouter.use('*', authSessionMiddleware());
oauthAuthorizationRouter.use('*', requireAuthMiddleware());

/** 選択の回数の制限。利用者単位で数える。 */
const consentRateLimit = createRateLimitMiddleware<AppEnv>({
  action: 'oauth-consent',
  limit: RATE_LIMIT_MCP_OAUTH_CONSENT_LIMIT,
  windowSeconds: RATE_LIMIT_MCP_OAUTH_CONSENT_WINDOW_SECONDS,
  keyGenerator: (c) => currentUserId(c as Context<AppEnv>),
});

oauthAuthorizationRouter.get('/', async (c) => {
  const url = new URL(c.req.url);
  if (url.search.length > MAX_MCP_OAUTH_AUTHORIZATION_QUERY_LENGTH + 1) {
    return c.json(errorBody('認可の要求が長すぎます。'), 400);
  }

  const found = await findAuthorizationClient(c, url.searchParams);
  if (!found.ok) {
    return found.response;
  }
  const { client } = found;

  const request = validateAuthorizationRequest(url.searchParams, url.origin);
  const responsePayload: McpOAuthAuthorizationInfo = request.ok
    ? {
        status: 'consent',
        clientName: client.name,
        redirectHost: new URL(client.redirect_uri).host,
        scopes: request.scopes,
      }
    : {
        status: 'rejected',
        message: request.message,
        redirectUrl: buildClientRedirectUrl(
          client.redirect_uri,
          url.searchParams,
          { error: request.error },
        ),
      };

  c.header('Cache-Control', 'private, no-cache, no-store');
  return c.json(responsePayload, 200);
});

oauthAuthorizationRouter.post(
  '/',
  requireFrontendOrigin(),
  consentRateLimit,
  async (c) => {
    const parsed = await parseJsonBody(
      c,
      mcpOAuthDecisionRequestSchema,
      'リクエストパラメータの検証に失敗しました。',
    );
    if (!parsed.ok) {
      return parsed.response;
    }
    const { query, decision, scopes } = parsed.data;
    const params = new URLSearchParams(query);

    const found = await findAuthorizationClient(c, params);
    if (!found.ok) {
      return found.response;
    }
    const { client } = found;

    const request = validateAuthorizationRequest(
      params,
      new URL(c.req.url).origin,
    );
    if (!request.ok) {
      return c.json(errorBody(request.message), 400);
    }

    const respond = (result: Parameters<typeof buildClientRedirectUrl>[2]) => {
      const responsePayload: McpOAuthDecisionResponse = {
        redirectUrl: buildClientRedirectUrl(
          client.redirect_uri,
          params,
          result,
        ),
      };
      c.header('Cache-Control', 'no-store');
      return c.json(responsePayload, 200);
    };

    if (decision === 'deny') {
      return respond({ error: 'access_denied' });
    }

    if (
      scopes.length === 0 ||
      scopes.some((scope) => !request.scopes.includes(scope))
    ) {
      return c.json(
        errorBody('許可する権限は、要求された権限から1つ以上選んでください。'),
        400,
      );
    }

    const code = generateMcpOAuthValue(MCP_OAUTH_AUTHORIZATION_CODE_PREFIX);
    const now = Date.now();
    let insertedCount: number;
    try {
      // 照合の後にクライアントが削除された場合は、行を作らない。
      const result = await c.env.DB.prepare(
        `INSERT INTO oauth_authorization_codes (
          code_hash,
          client_id,
          user_id,
          redirect_uri,
          scopes,
          code_challenge,
          expires_at,
          created_at
        )
        SELECT ?, id, user_id, redirect_uri, ?, ?, ?, ?
        FROM oauth_clients
        WHERE id = ? AND user_id = ?`,
      )
        .bind(
          await hashToken(code),
          JSON.stringify(
            request.scopes.filter((scope) => scopes.includes(scope)),
          ),
          request.codeChallenge,
          new Date(
            now + MCP_OAUTH_AUTHORIZATION_CODE_EXPIRATION_SECONDS * 1000,
          ).toISOString(),
          new Date(now).toISOString(),
          client.id,
          client.user_id,
        )
        .run();
      insertedCount = result.meta?.changes ?? 0;
    } catch (error) {
      console.error('D1 への認可コードの保存に失敗しました。', error);
      return c.json(errorBody('認可コードの保存に失敗しました。'), 500);
    }

    if (insertedCount === 0) {
      return c.json(errorBody('このクライアントは登録されていません。'), 400);
    }

    return respond({ code });
  },
);
