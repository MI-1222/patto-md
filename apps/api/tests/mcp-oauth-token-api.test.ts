/**
 * MCP の OAuth のトークンのエンドポイント (`/api/oauth/token`) の検査。
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, mock, test } from 'node:test';
import {
  hashToken,
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  MCP_OAUTH_REFRESH_TOKEN_PREFIX,
  mcpOAuthDecisionResponseSchema,
  RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT,
} from '@patto-md/shared';
import { decode, verify } from 'hono/jwt';
import { verifyMcpAccessToken } from '../src/lib/auth/mcp-oauth-token.ts';
import type { AppBindings } from '../src/types.ts';
import { createSessionCookie } from './helpers/session.ts';
import { createSqliteD1, type SqliteD1Options } from './helpers/sqlite-d1.ts';

/**
 * 現在時刻。レート制限のウィンドウをまたがないように、ウィンドウ開始の 1 秒後に固定する。
 * ミドルウェアは生成時の `Date.now` を保持するため、アプリの読み込み前に差し替える。
 */
const NOW_MS = Math.floor(Date.now() / 60_000) * 60_000 + 1_000;
mock.method(Date, 'now', () => NOW_MS);

const { default: app } = await import('../src/index.ts');

const JWT_SECRET = 'test-jwt-secret-key-32bytes-long-for-testing';
const API_ORIGIN = 'https://api.example.test';
const WEB_ORIGIN = 'https://web.example.test';
const REDIRECT_URI =
  'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc';
const CODE_VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
/** `CODE_VERIFIER` の `S256` の値 (RFC 7636 の例)。 */
const CODE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const CODE = 'pmd_oac_test-code';
const CLIENT_SECRET = 'pmd_ocs_test-secret';
const SCOPES = ['documents:read', 'documents:write'];

/** クライアントごとのレート制限のカウンタを共有しないための連番。 */
let clientNumber = 0;

/** 指定の時刻だけ現在からずらした、ISO 8601 の文字列。 */
function isoFromNow(offsetMs: number): string {
  return new Date(NOW_MS + offsetMs).toISOString();
}

/** クライアント、そのほかのクライアント、認可コードを 1 件ずつ用意する。 */
async function createContext(options: SqliteD1Options = {}) {
  const { db, sqlite, hooks } = createSqliteD1(options);
  clientNumber += 1;
  const clientId = `pmd_oci_client-${clientNumber}`;
  const otherClientId = `pmd_oci_other-${clientNumber}`;
  const secretHash = await hashToken(CLIENT_SECRET);
  for (const id of [clientId, otherClientId]) {
    sqlite
      .prepare(
        `INSERT INTO oauth_clients (id, user_id, name, secret_hash, redirect_uri)
         VALUES (?, 'github:owner', 'Gemini', ?, ?)`,
      )
      .run(id, secretHash, REDIRECT_URI);
  }

  const env = {
    DB: db,
    JWT_SECRET,
    FRONTEND_ORIGIN: WEB_ORIGIN,
  } as unknown as AppBindings;

  /** 認可コードの行を入れる。 */
  const insertCode = async (
    code: string,
    values: {
      clientId?: string;
      expiresAt?: string;
      usedAt?: string | null;
      codeChallenge?: string;
    } = {},
  ) => {
    sqlite
      .prepare(
        `INSERT INTO oauth_authorization_codes
           (code_hash, client_id, user_id, redirect_uri, scopes,
            code_challenge, expires_at, used_at)
         VALUES (?, ?, 'github:owner', ?, ?, ?, ?, ?)`,
      )
      .run(
        await hashToken(code),
        values.clientId ?? clientId,
        REDIRECT_URI,
        JSON.stringify(SCOPES),
        values.codeChallenge ?? CODE_CHALLENGE,
        values.expiresAt ?? isoFromNow(60_000),
        values.usedAt ?? null,
      );
  };

  /** 許可の行を入れる。 */
  const insertGrant = async (
    id: string,
    values: { clientId?: string; code?: string; expiresAt?: string } = {},
  ) => {
    sqlite
      .prepare(
        `INSERT INTO oauth_grants
           (id, client_id, user_id, scopes, refresh_token_hash,
            authorization_code_hash, expires_at)
         VALUES (?, ?, 'github:owner', '[]', ?, ?, ?)`,
      )
      .run(
        id,
        values.clientId ?? clientId,
        await hashToken(`refresh-${id}`),
        await hashToken(values.code ?? `code-of-${id}`),
        values.expiresAt ?? isoFromNow(60_000),
      );
  };

  /** トークンの要求を送る。 */
  const post = (
    body: Record<string, string> | string,
    headers: Record<string, string> = {},
  ) =>
    app.request(
      `${API_ORIGIN}/api/oauth/token`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          ...headers,
        },
        body:
          typeof body === 'string'
            ? body
            : new URLSearchParams(body).toString(),
      },
      env,
    );

  /** 認可コードの交換の本文。 */
  const exchangeBody = (
    overrides: Record<string, string | null> = {},
  ): Record<string, string> =>
    Object.fromEntries(
      Object.entries({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: CLIENT_SECRET,
        code: CODE,
        redirect_uri: REDIRECT_URI,
        code_verifier: CODE_VERIFIER,
        resource: `${API_ORIGIN}/api/mcp`,
        ...overrides,
      }).filter((entry): entry is [string, string] => entry[1] !== null),
    );

  const exchange = (overrides: Record<string, string | null> = {}) =>
    post(exchangeBody(overrides));

  const rows = (table: 'oauth_grants' | 'oauth_authorization_codes') =>
    sqlite.prepare(`SELECT * FROM ${table}`).all();

  return {
    sqlite,
    hooks,
    env,
    clientId,
    otherClientId,
    insertCode,
    insertGrant,
    post,
    exchangeBody,
    exchange,
    rows,
  };
}

/** エラー応答の `error` を読む。 */
async function oauthErrorOf(response: Response): Promise<string> {
  return ((await response.json()) as { error: string }).error;
}

/** トークンの応答の本文。 */
interface TokenBody {
  access_token: string;
  token_type: string;
  expires_in: number;
  refresh_token: string;
  scope: string;
}

describe('認可コードの交換', () => {
  test('トークンの発行と、許可の保存に成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);

    const response = await context.exchange();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(response.headers.get('Pragma'), 'no-cache');
    const body = (await response.json()) as TokenBody;
    assert.equal(body.token_type, 'Bearer');
    assert.equal(body.expires_in, 900);
    assert.equal(body.scope, 'documents:read documents:write');
    assert.ok(body.refresh_token.startsWith(MCP_OAUTH_REFRESH_TOKEN_PREFIX));
    assert.ok(body.access_token.startsWith(MCP_OAUTH_ACCESS_TOKEN_PREFIX));

    const [grant] = context.rows('oauth_grants');
    assert.ok(grant);
    assert.equal(grant.client_id, context.clientId);
    assert.equal(grant.user_id, 'github:owner');
    assert.equal(grant.scopes, JSON.stringify(SCOPES));
    assert.equal(grant.refresh_token_hash, await hashToken(body.refresh_token));
    assert.equal(grant.authorization_code_hash, await hashToken(CODE));
    assert.equal(grant.expires_at, isoFromNow(90 * 24 * 60 * 60 * 1000));
    assert.equal(
      context.rows('oauth_authorization_codes')[0]!.used_at,
      isoFromNow(0),
    );

    assert.deepEqual(
      await verifyMcpAccessToken(body.access_token, JWT_SECRET),
      {
        userId: 'github:owner',
        clientId: context.clientId,
        grantId: grant.id,
      },
    );
    const jwt = body.access_token.slice(MCP_OAUTH_ACCESS_TOKEN_PREFIX.length);
    const { iat, exp } = decode(jwt).payload as { iat: number; exp: number };
    assert.equal(exp - iat, 900);
    // ほかの署名トークンの鍵 (`JWT_SECRET`) では、検証に通らない。
    await assert.rejects(verify(jwt, JWT_SECRET, 'HS256'));
  });

  test('期限切れ、別の鍵、接頭辞なしのアクセストークンの拒否に成功。', async (t) => {
    const context = await createContext();
    await context.insertCode(CODE);
    const { access_token: accessToken } = (await (
      await context.exchange()
    ).json()) as TokenBody;

    assert.equal(await verifyMcpAccessToken(accessToken, 'another-key'), null);
    assert.equal(
      await verifyMcpAccessToken(
        accessToken.slice(MCP_OAUTH_ACCESS_TOKEN_PREFIX.length),
        JWT_SECRET,
      ),
      null,
    );
    t.mock.method(Date, 'now', () => NOW_MS + 901_000);
    assert.equal(await verifyMcpAccessToken(accessToken, JWT_SECRET), null);
  });

  test('同意の API で発行したコードの交換に成功。', async () => {
    const context = await createContext();
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: context.clientId,
      redirect_uri: REDIRECT_URI,
      code_challenge: CODE_CHALLENGE,
      code_challenge_method: 'S256',
    }).toString();
    const sessionCookie = createSessionCookie(JWT_SECRET);
    const decided = await app.request(
      `${API_ORIGIN}/api/oauth/authorize`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: WEB_ORIGIN,
          ...(await sessionCookie('owner')),
        },
        body: JSON.stringify({
          query,
          decision: 'allow',
          scopes: ['documents:read'],
        }),
      },
      context.env,
    );
    const { redirectUrl } = mcpOAuthDecisionResponseSchema.parse(
      await decided.json(),
    );

    const response = await context.exchange({
      code: new URL(redirectUrl).searchParams.get('code')!,
      resource: null,
    });

    assert.equal(response.status, 200);
    assert.equal(
      ((await response.json()) as TokenBody).scope,
      'documents:read',
    );
  });

  /**
   * コードの状態ごとの、正しい内容の交換の結果。
   *
   * | コードの状態 | 応答 | そのコードの許可 |
   * | :--- | :--- | :--- |
   * | 未使用、期限の 1 ミリ秒前 | 成功 | 1 件を作る |
   * | 未使用、期限ちょうど | invalid_grant | 作らない |
   * | 未使用、期限切れ | invalid_grant | 作らない |
   * | 使用済み、許可あり | invalid_grant | 取り消す |
   * | 使用済み、許可なし | invalid_grant | 作らない |
   * | 使用済みで期限切れ、許可あり | invalid_grant | 取り消す |
   * | 行なし (削除済み)、許可あり | invalid_grant | 取り消す |
   * | 行なし、許可なし | invalid_grant | 作らない |
   */
  const states = [
    {
      state: '未使用で期限の直前',
      code: { expiresAt: 1 },
      grant: false,
      status: 200,
      grants: 1,
    },
    {
      state: '未使用で期限ちょうど',
      code: { expiresAt: 0 },
      grant: false,
      status: 400,
      grants: 0,
    },
    {
      state: '未使用で期限切れ',
      code: { expiresAt: -1 },
      grant: false,
      status: 400,
      grants: 0,
    },
    {
      state: '使用済みで許可あり',
      code: { expiresAt: 60_000, used: true },
      grant: true,
      status: 400,
      grants: 0,
    },
    {
      state: '使用済みで許可なし',
      code: { expiresAt: 60_000, used: true },
      grant: false,
      status: 400,
      grants: 0,
    },
    {
      state: '使用済みで期限切れの許可あり',
      code: { expiresAt: -1, used: true },
      grant: true,
      status: 400,
      grants: 0,
    },
    {
      state: '行が無く許可あり',
      code: null,
      grant: true,
      status: 400,
      grants: 0,
    },
    {
      state: '行が無く許可なし',
      code: null,
      grant: false,
      status: 400,
      grants: 0,
    },
  ];

  for (const { state, code, grant, status, grants } of states) {
    test(`${state}のコードの交換の結果の確認に成功。`, async () => {
      const context = await createContext();
      if (code) {
        await context.insertCode(CODE, {
          expiresAt: isoFromNow(code.expiresAt),
          usedAt: code.used ? isoFromNow(-1000) : null,
        });
      }
      if (grant) {
        await context.insertGrant('grant-of-code', { code: CODE });
      }

      const response = await context.exchange();

      assert.equal(response.status, status);
      if (status !== 200) {
        assert.equal(await oauthErrorOf(response), 'invalid_grant');
      }
      assert.equal(context.rows('oauth_grants').length, grants);
    });
  }

  const mismatches = [
    ['code_verifier が違う', { code_verifier: 'a'.repeat(43) }],
    ['redirect_uri が違う', { redirect_uri: `${REDIRECT_URI}x` }],
  ] as const;

  for (const [label, overrides] of mismatches) {
    test(`${label}交換の拒否と、コードを消費しないことに成功。`, async () => {
      const context = await createContext();
      await context.insertCode(CODE);

      const response = await context.exchange(overrides);

      assert.equal(response.status, 400);
      assert.equal(await oauthErrorOf(response), 'invalid_grant');
      assert.equal(context.rows('oauth_grants').length, 0);
      assert.equal(context.rows('oauth_authorization_codes')[0]!.used_at, null);
      assert.equal((await context.exchange()).status, 200);
    });
  }

  test('形式の誤った code_verifier の、ハッシュが一致しても拒否に成功。', async () => {
    const context = await createContext();
    const short = 'abc';
    await context.insertCode(CODE, {
      codeChallenge: createHash('sha256').update(short).digest('base64url'),
    });

    const response = await context.exchange({ code_verifier: short });

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_grant');
    assert.equal(context.rows('oauth_grants').length, 0);
  });

  test('ほかのクライアントによる、未使用のコードの交換の拒否に成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);

    const response = await context.exchange({
      client_id: context.otherClientId,
    });

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_grant');
    assert.equal(context.rows('oauth_grants').length, 0);
    assert.equal(context.rows('oauth_authorization_codes')[0]!.used_at, null);
  });

  test('読み取りの後に使われたコードで、そのコードの許可を取り消すことに成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);
    // 並行する要求が先に交換した状態。
    await context.insertGrant('first-exchange', { code: CODE });
    context.hooks.beforeBatch = () => {
      context.sqlite
        .prepare('UPDATE oauth_authorization_codes SET used_at = ?')
        .run(isoFromNow(0));
    };

    const response = await context.exchange();

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_grant');
    assert.equal(context.rows('oauth_grants').length, 0);
  });

  test('ほかのクライアントによる交換の拒否と、許可を残すことに成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);
    assert.equal((await context.exchange()).status, 200);

    const response = await context.exchange({
      client_id: context.otherClientId,
    });

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_grant');
    assert.equal(context.rows('oauth_grants').length, 1);
  });

  test('交換に使ったコードの再利用で、許可を取り消すことに成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);
    assert.equal((await context.exchange()).status, 200);
    await context.insertGrant('unrelated');

    // 照合の値が違っても、再利用として取り消す。
    const response = await context.exchange({ code_verifier: 'a'.repeat(43) });

    assert.equal(response.status, 400);
    assert.deepEqual(
      context.rows('oauth_grants').map((row) => row.id),
      ['unrelated'],
    );
  });

  test('同時の交換で、片方だけが成功して許可を取り消すことに成功。', async () => {
    const context = await createContext({ latencyMs: 10 });
    await context.insertCode(CODE);

    const responses = await Promise.all([
      context.exchange(),
      context.exchange(),
    ]);

    assert.deepEqual(
      responses.map((response) => response.status).sort(),
      [200, 400],
    );
    // 2 件目は再利用のため、1 件目の許可も残さない。
    assert.equal(context.rows('oauth_grants').length, 0);
  });

  test('交換のときの、このクライアントの期限切れの行の削除に成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);
    await context.insertCode('expired', { expiresAt: isoFromNow(0) });
    await context.insertCode('other-expired', {
      clientId: context.otherClientId,
      expiresAt: isoFromNow(-1),
    });
    await context.insertGrant('expired', { expiresAt: isoFromNow(0) });
    await context.insertGrant('alive');
    await context.insertGrant('other-expired', {
      clientId: context.otherClientId,
      expiresAt: isoFromNow(-1),
    });

    assert.equal((await context.exchange()).status, 200);

    const codeHashes = context
      .rows('oauth_authorization_codes')
      .map((row) => row.code_hash)
      .sort();
    assert.deepEqual(
      codeHashes,
      [await hashToken(CODE), await hashToken('other-expired')].sort(),
    );
    const grantIds = context.rows('oauth_grants').map((row) => row.id);
    assert.equal(grantIds.length, 3);
    assert.ok(grantIds.includes('alive'));
    assert.ok(grantIds.includes('other-expired'));
    assert.equal(grantIds.includes('expired'), false);
  });

  test('署名鍵が無い場合に、コードを消費しないことに成功。', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const context = await createContext();
    await context.insertCode(CODE);
    (context.env as { JWT_SECRET?: string }).JWT_SECRET = '';

    const response = await context.exchange();

    assert.equal(response.status, 500);
    assert.equal(context.rows('oauth_authorization_codes')[0]!.used_at, null);
    assert.equal(context.rows('oauth_grants').length, 0);
  });

  test('許可の登録の失敗で、コードを消費しないことに成功。', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const context = await createContext();
    await context.insertCode(CODE);
    context.hooks.onQuery = (query) => {
      if (query.includes('UPDATE oauth_authorization_codes')) {
        throw new Error('D1 の失敗: テストで注入');
      }
    };

    assert.equal((await context.exchange()).status, 500);

    assert.equal(context.rows('oauth_grants').length, 0);
    assert.equal(context.rows('oauth_authorization_codes')[0]!.used_at, null);
    context.hooks.onQuery = undefined;
    assert.equal((await context.exchange()).status, 200);
  });

  const verifierLengths = [
    [42, 400],
    [43, 200],
    [128, 200],
    [129, 400],
  ] as const;

  for (const [length, status] of verifierLengths) {
    test(`${length} 文字の code_verifier の交換の結果の確認に成功。`, async () => {
      const context = await createContext();
      const verifier = 'a'.repeat(length);
      await context.insertCode(CODE, {
        codeChallenge: createHash('sha256')
          .update(verifier)
          .digest('base64url'),
      });

      const response = await context.exchange({ code_verifier: verifier });

      assert.equal(response.status, status);
    });
  }

  const d1Failures = [
    ['クライアントの参照', 'FROM oauth_clients'],
    ['コードの参照', 'FROM oauth_authorization_codes'],
    ['許可の登録', 'INSERT INTO oauth_grants'],
  ] as const;

  for (const [label, fragment] of d1Failures) {
    test(`${label}の D1 の失敗で、server_error を返すことに成功。`, async (t) => {
      t.mock.method(console, 'error', () => undefined);
      const context = await createContext();
      await context.insertCode(CODE);
      context.hooks.onQuery = (query) => {
        if (query.includes(fragment)) {
          throw new Error('D1 の失敗: テストで注入');
        }
      };

      const response = await context.exchange();

      assert.equal(response.status, 500);
      assert.equal(await oauthErrorOf(response), 'server_error');
    });
  }
});

describe('クライアント認証', () => {
  /** `client_secret_basic` のヘッダー。 */
  const basic = (id: string, secret: string) => ({
    Authorization: `Basic ${btoa(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`)}`,
  });

  test('Basic による認証に成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);

    const response = await context.post(
      context.exchangeBody({ client_id: null, client_secret: null }),
      basic(context.clientId, CLIENT_SECRET),
    );

    assert.equal(response.status, 200);
  });

  test('Basic と同じ client_id を本文にも持つ要求の認証に成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);

    const response = await context.post(
      context.exchangeBody({ client_secret: null }),
      basic(context.clientId, CLIENT_SECRET),
    );

    assert.equal(response.status, 200);
  });

  test('符号化が必要な Secret の、Basic による認証に成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);
    const secret = 'a:b+c d%e';
    context.sqlite
      .prepare('UPDATE oauth_clients SET secret_hash = ?')
      .run(await hashToken(secret));

    const response = await context.post(
      context.exchangeBody({ client_id: null, client_secret: null }),
      basic(context.clientId, secret),
    );

    assert.equal(response.status, 200);
  });

  test('読めない Basic の資格情報の拒否に成功。', async () => {
    const context = await createContext();

    for (const value of ['Basic !!!', `Basic ${btoa('no-separator')}`]) {
      const response = await context.post(
        context.exchangeBody({ client_id: null, client_secret: null }),
        { Authorization: value },
      );

      assert.equal(response.status, 401);
      assert.equal(await oauthErrorOf(response), 'invalid_client');
    }
  });

  const failures = [
    ['Secret が違う', { client_secret: 'wrong' }],
    ['Secret が無い', { client_secret: null }],
    ['クライアントが未登録', { client_id: 'pmd_oci_unknown' }],
    ['資格情報が無い', { client_id: null, client_secret: null }],
  ] as const;

  for (const [label, overrides] of failures) {
    test(`${label}要求の拒否に成功。`, async () => {
      const context = await createContext();
      await context.insertCode(CODE);

      const response = await context.exchange(overrides);

      assert.equal(response.status, 401);
      assert.equal(await oauthErrorOf(response), 'invalid_client');
      assert.equal(response.headers.get('WWW-Authenticate'), null);
      assert.equal(context.rows('oauth_authorization_codes')[0]!.used_at, null);
    });
  }

  test('Basic の Secret が違う要求の、WWW-Authenticate を付けた拒否に成功。', async () => {
    const context = await createContext();

    const response = await context.post(
      context.exchangeBody({ client_id: null, client_secret: null }),
      basic(context.clientId, 'wrong'),
    );

    assert.equal(response.status, 401);
    assert.equal(
      response.headers.get('WWW-Authenticate'),
      'Basic realm="patto-md"',
    );
  });

  test('認証の方式を 2 つ使う要求の拒否に成功。', async () => {
    const context = await createContext();

    const response = await context.post(
      context.exchangeBody(),
      basic(context.clientId, CLIENT_SECRET),
    );

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_request');
  });

  test('Basic と本文の client_id が違う要求の拒否に成功。', async () => {
    const context = await createContext();

    const response = await context.post(
      context.exchangeBody({
        client_id: context.otherClientId,
        client_secret: null,
      }),
      basic(context.clientId, CLIENT_SECRET),
    );

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_request');
  });
});

describe('要求の形式', () => {
  const cases = [
    ['grant_type が無い', { grant_type: null }, 'invalid_request'],
    [
      'grant_type が未対応',
      { grant_type: 'password' },
      'unsupported_grant_type',
    ],
    ['code が無い', { code: null }, 'invalid_request'],
    ['redirect_uri が無い', { redirect_uri: null }, 'invalid_request'],
    ['code_verifier が無い', { code_verifier: null }, 'invalid_request'],
    [
      'resource が別のオリジン',
      { resource: 'https://other.example.test/api/mcp' },
      'invalid_target',
    ],
  ] as const;

  for (const [label, overrides, error] of cases) {
    test(`${label}要求の拒否に成功。`, async () => {
      const context = await createContext();
      await context.insertCode(CODE);

      const response = await context.exchange(overrides);

      assert.equal(response.status, 400);
      assert.equal(await oauthErrorOf(response), error);
      assert.equal(context.rows('oauth_authorization_codes')[0]!.used_at, null);
    });
  }

  test('MCP の別名のパスを指す resource の受け付けに成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);

    const response = await context.exchange({
      resource: `${API_ORIGIN}/mcp`,
    });

    assert.equal(response.status, 200);
  });

  test('一部が不正な、複数の resource の拒否に成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);
    const body = new URLSearchParams(context.exchangeBody());
    body.append('resource', 'https://other.example.test/api/mcp');

    const response = await context.post(body.toString());

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_target');
  });

  test('文字コードを指定した Content-Type の受け付けに成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);

    const response = await context.post(context.exchangeBody(), {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    });

    assert.equal(response.status, 200);
  });

  test('フォームでない本文の拒否に成功。', async () => {
    const context = await createContext();

    const response = await context.post(
      JSON.stringify(context.exchangeBody()),
      { 'Content-Type': 'application/json' },
    );

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_request');
  });

  test('重複したパラメータの拒否に成功。', async () => {
    const context = await createContext();
    await context.insertCode(CODE);
    const body = new URLSearchParams(context.exchangeBody());
    body.append('code', CODE);

    const response = await context.post(body.toString());

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_request');
    assert.equal(context.rows('oauth_authorization_codes')[0]!.used_at, null);
  });

  test('大きすぎる本文の拒否に成功。', async () => {
    const context = await createContext();

    const response = await context.post(
      context.exchangeBody({ code: 'a'.repeat(20 * 1024) }),
    );

    assert.equal(response.status, 413);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  });
});

describe('回数の制限', () => {
  test('認証に成功した要求だけを、client_id の単位で数えることに成功。', async () => {
    const context = await createContext();

    for (let i = 0; i <= RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT; i += 1) {
      assert.equal(
        (await context.exchange({ client_secret: 'wrong' })).status,
        401,
      );
    }
    for (let i = 0; i < RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT; i += 1) {
      assert.equal((await context.exchange()).status, 400);
    }
    assert.equal((await context.exchange()).status, 429);
    assert.equal(
      (await context.exchange({ client_id: context.otherClientId })).status,
      400,
    );
  });
});

/** 1 日のミリ秒数。 */
const DAY_MS = 24 * 60 * 60 * 1000;
/** リフレッシュトークンの期限 (90 日) のミリ秒数。 */
const REFRESH_LIFETIME_MS = 90 * DAY_MS;

describe('リフレッシュトークンによる再取得', () => {
  /** 認可コードを交換して、許可とリフレッシュトークンを用意する。 */
  async function createGrantedContext(options: SqliteD1Options = {}) {
    const context = await createContext(options);
    await context.insertCode(CODE);
    const issued = (await (await context.exchange()).json()) as TokenBody;

    /** 再取得の要求を送る。 */
    const refresh = (overrides: Record<string, string | null> = {}) =>
      context.post(
        Object.fromEntries(
          Object.entries({
            grant_type: 'refresh_token',
            client_id: context.clientId,
            client_secret: CLIENT_SECRET,
            refresh_token: issued.refresh_token,
            resource: `${API_ORIGIN}/api/mcp`,
            ...overrides,
          }).filter((entry): entry is [string, string] => entry[1] !== null),
        ),
      );

    /** 許可の期限を、直接書き換える。 */
    const setExpiresAt = (offsetMs: number) =>
      context.sqlite
        .prepare('UPDATE oauth_grants SET expires_at = ?')
        .run(isoFromNow(offsetMs));

    const expiresAt = () => context.rows('oauth_grants')[0]?.expires_at;

    return { ...context, issued, refresh, setExpiresAt, expiresAt };
  }

  test('同じリフレッシュトークンと、新しいアクセストークンの取得に成功。', async () => {
    const context = await createGrantedContext();
    const [before] = context.rows('oauth_grants');

    const response = await context.refresh();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const body = (await response.json()) as TokenBody;
    assert.equal(body.refresh_token, context.issued.refresh_token);
    assert.equal(body.token_type, 'Bearer');
    assert.equal(body.expires_in, 900);
    assert.equal(body.scope, 'documents:read documents:write');
    assert.deepEqual(
      await verifyMcpAccessToken(body.access_token, JWT_SECRET),
      {
        userId: 'github:owner',
        clientId: context.clientId,
        grantId: before!.id,
      },
    );
    assert.deepEqual(context.rows('oauth_grants'), [before]);
  });

  /**
   * 期限の残りごとの、再取得の結果と期限の書き込み。
   *
   * | 許可の状態 | 応答 | 期限 |
   * | :--- | :--- | :--- |
   * | 前回の書き込みから 1 日未満 | 成功 | 書き込まない |
   * | 前回の書き込みから 1 日ちょうど以上 | 成功 | 90 日後へ延ばす |
   * | 期限の直前 | 成功 | 90 日後へ延ばす |
   * | 期限ちょうど、期限切れ | invalid_grant | 変えない |
   */
  const states = [
    {
      state: '前回の書き込みの直後',
      remaining: REFRESH_LIFETIME_MS,
      status: 200,
      next: REFRESH_LIFETIME_MS,
    },
    {
      state: '前回の書き込みから 1 日の直前',
      remaining: REFRESH_LIFETIME_MS - DAY_MS + 1,
      status: 200,
      next: REFRESH_LIFETIME_MS - DAY_MS + 1,
    },
    {
      state: '前回の書き込みから 1 日ちょうど',
      remaining: REFRESH_LIFETIME_MS - DAY_MS,
      status: 200,
      next: REFRESH_LIFETIME_MS,
    },
    {
      state: '期限の直前',
      remaining: 1,
      status: 200,
      next: REFRESH_LIFETIME_MS,
    },
    { state: '期限ちょうど', remaining: 0, status: 400, next: 0 },
    { state: '期限切れ', remaining: -1, status: 400, next: -1 },
  ];

  for (const { state, remaining, status, next } of states) {
    test(`${state}の再取得の結果と期限の確認に成功。`, async () => {
      const context = await createGrantedContext();
      context.setExpiresAt(remaining);
      const writes: string[] = [];
      context.hooks.onQuery = (query) => {
        if (/^\s*(INSERT|UPDATE|DELETE)/i.test(query)) {
          writes.push(query);
        }
      };

      const response = await context.refresh();

      assert.equal(response.status, status);
      if (status !== 200) {
        assert.equal(await oauthErrorOf(response), 'invalid_grant');
      }
      assert.equal(context.expiresAt(), isoFromNow(next));
      // 期限を延ばさない再取得は、D1 に書き込まない。
      assert.equal(writes.length, next === remaining ? 0 : 1);
    });
  }

  test('読み取りの後に延ばされた期限を、書き直さないことに成功。', async () => {
    const context = await createGrantedContext();
    context.setExpiresAt(DAY_MS);
    // 並行する再取得が、先に期限を書き込んだ状態。
    const extendedByOther = REFRESH_LIFETIME_MS - 1000;
    context.hooks.onQuery = (query) => {
      if (query.trimStart().startsWith('UPDATE oauth_grants')) {
        context.setExpiresAt(extendedByOther);
      }
    };

    assert.equal((await context.refresh()).status, 200);

    assert.equal(context.expiresAt(), isoFromNow(extendedByOther));
  });

  test('使った許可の期限だけを延ばすことに成功。', async () => {
    const context = await createGrantedContext();
    context.setExpiresAt(DAY_MS);
    await context.insertGrant('unused', { expiresAt: isoFromNow(DAY_MS) });

    assert.equal((await context.refresh()).status, 200);

    assert.deepEqual(
      context
        .rows('oauth_grants')
        .map((row) => row.expires_at)
        .sort(),
      [isoFromNow(DAY_MS), isoFromNow(REFRESH_LIFETIME_MS)],
    );
  });

  test('時刻が進んだ後の、新しいアクセストークンの取得に成功。', async (t) => {
    const context = await createGrantedContext();
    t.mock.method(Date, 'now', () => NOW_MS + 901_000);

    const body = (await (await context.refresh()).json()) as TokenBody;

    assert.equal(
      await verifyMcpAccessToken(context.issued.access_token, JWT_SECRET),
      null,
    );
    assert.ok(await verifyMcpAccessToken(body.access_token, JWT_SECRET));
  });

  test('期限の書き込みの失敗でも、再取得できることに成功。', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const context = await createGrantedContext();
    context.setExpiresAt(DAY_MS);
    let attempted = 0;
    context.hooks.onQuery = (query) => {
      if (query.trimStart().startsWith('UPDATE oauth_grants')) {
        attempted += 1;
        throw new Error('D1 の失敗: テストで注入');
      }
    };

    assert.equal((await context.refresh()).status, 200);
    assert.equal(attempted, 1);
  });

  const resources = [
    ['resource を省いた', null],
    ['MCP の別名のパスを指す', `${API_ORIGIN}/mcp`],
  ] as const;

  for (const [label, resource] of resources) {
    test(`${label}再取得に成功。`, async () => {
      const context = await createGrantedContext();

      assert.equal((await context.refresh({ resource })).status, 200);
    });
  }

  test('許可の参照の D1 の失敗で、server_error を返すことに成功。', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const context = await createGrantedContext();
    context.hooks.onQuery = (query) => {
      if (query.includes('FROM oauth_grants')) {
        throw new Error('D1 の失敗: テストで注入');
      }
    };

    const response = await context.refresh();

    assert.equal(response.status, 500);
    assert.equal(await oauthErrorOf(response), 'server_error');
  });

  const failures = [
    ['リフレッシュトークンが無い', { refresh_token: null }, 'invalid_request'],
    ['知らないリフレッシュトークンの', { refresh_token: 'x' }, 'invalid_grant'],
    [
      '許可に無い権限を指定した',
      { scope: 'documents:read documents:delete' },
      'invalid_scope',
    ],
    [
      'resource が別のオリジンを指す',
      { resource: 'https://other.example.test/api/mcp' },
      'invalid_target',
    ],
  ] as const;

  for (const [label, overrides, error] of failures) {
    test(`${label}再取得の拒否に成功。`, async () => {
      const context = await createGrantedContext();
      context.setExpiresAt(DAY_MS);

      const response = await context.refresh(overrides);

      assert.equal(response.status, 400);
      assert.equal(await oauthErrorOf(response), error);
      // 拒否した要求は、期限を延ばさない。
      assert.equal(context.expiresAt(), isoFromNow(DAY_MS));
    });
  }

  test('ほかのクライアントによる再取得の拒否に成功。', async () => {
    const context = await createGrantedContext();

    const response = await context.refresh({
      client_id: context.otherClientId,
    });

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_grant');
    assert.equal(context.rows('oauth_grants').length, 1);
  });

  test('権限の一部を指定した再取得で、許可の権限を返すことに成功。', async () => {
    const context = await createGrantedContext();

    const response = await context.refresh({ scope: 'documents:read' });

    const body = (await response.json()) as TokenBody;
    assert.equal(body.scope, 'documents:read documents:write');
  });

  test('許可を取り消した後の再取得の拒否に成功。', async () => {
    const context = await createGrantedContext();
    // 同じコードの再利用で、許可を取り消す。
    await context.exchange();

    const response = await context.refresh();

    assert.equal(response.status, 400);
    assert.equal(await oauthErrorOf(response), 'invalid_grant');
  });

  test('クライアントの削除の後の再取得の拒否に成功。', async () => {
    const context = await createGrantedContext();
    context.sqlite
      .prepare('DELETE FROM oauth_clients WHERE id = ?')
      .run(context.clientId);
    assert.equal(context.rows('oauth_grants').length, 0);

    const response = await context.refresh();

    assert.equal(response.status, 401);
    assert.equal(await oauthErrorOf(response), 'invalid_client');
  });
});
