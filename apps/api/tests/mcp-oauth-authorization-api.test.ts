/**
 * MCP の OAuth の認可の要求の検証と、同意の API (`/api/oauth/authorize`) の検査。
 */

import assert from 'node:assert/strict';
import { describe, mock, test } from 'node:test';
import {
  hashToken,
  MCP_OAUTH_AUTHORIZATION_CODE_PREFIX,
  MCP_OAUTH_OTHER_ACCOUNT_REASON,
  mcpOAuthAuthorizationInfoSchema,
  MAX_MCP_OAUTH_AUTHORIZATION_QUERY_LENGTH,
  mcpOAuthDecisionResponseSchema,
  RATE_LIMIT_MCP_OAUTH_CONSENT_LIMIT,
} from '@patto-md/shared';
import type { AppBindings } from '../src/types.ts';
import { createSessionCookie } from './helpers/session.ts';
import { createSqliteD1, type SqliteD1Hooks } from './helpers/sqlite-d1.ts';

/**
 * レート制限のウィンドウをまたがないように固定する現在時刻 (ウィンドウ開始の 1 秒後)。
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
const CODE_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const STATE = 'state-with+plus&amp=equals%percent ' + 'x'.repeat(1200);
const CLIENT_ID = 'pmd_oci_test-client';
const ALL_SCOPES = ['documents:read', 'documents:write', 'documents:delete'];

const sessionCookie = createSessionCookie(JWT_SECRET);

/** 認可の要求のクエリを組み立てる。`null` を渡した項目は付けない。 */
function buildQuery(
  overrides: Record<string, string | string[] | null> = {},
): string {
  const values: Record<string, string | string[] | null> = {
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    scope: ALL_SCOPES.join(' '),
    state: STATE,
    code_challenge: CODE_CHALLENGE,
    code_challenge_method: 'S256',
    resource: `${API_ORIGIN}/api/mcp`,
    ...overrides,
  };
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    for (const item of value === null ? [] : [value].flat()) {
      params.append(name, item);
    }
  }
  return params.toString();
}

/** テストごとに利用者を分け、レート制限のカウンタを共有しないようにする。 */
function createContext(ownerId: string) {
  const { db, sqlite, hooks } = createSqliteD1();
  sqlite
    .prepare(
      `INSERT INTO oauth_clients (id, user_id, name, secret_hash, redirect_uri)
       VALUES (?, ?, 'My Gemini', 'secret-hash', ?)`,
    )
    .run(CLIENT_ID, `github:${ownerId}`, REDIRECT_URI);
  const env = {
    DB: db,
    JWT_SECRET,
    FRONTEND_ORIGIN: WEB_ORIGIN,
  } as unknown as AppBindings;

  /** 同意の画面の内容を取得する。`userId` が `null` なら未ログイン。 */
  const view = async (query: string, userId: string | null = ownerId) =>
    app.request(
      `${API_ORIGIN}/api/oauth/authorize?${query}`,
      {
        headers: {
          Origin: WEB_ORIGIN,
          ...(userId === null ? {} : await sessionCookie(userId)),
        },
      },
      env,
    );

  /** 同意の画面の選択を送る。 */
  const decide = async (
    body: unknown,
    options: { userId?: string | null; origin?: string | null } = {},
  ) => {
    const { userId = ownerId, origin = WEB_ORIGIN } = options;
    return app.request(
      `${API_ORIGIN}/api/oauth/authorize`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(origin === null ? {} : { Origin: origin }),
          ...(userId === null ? {} : await sessionCookie(userId)),
        },
        body: JSON.stringify(body),
      },
      env,
    );
  };

  /** 保存された認可コードの行。 */
  const codeRows = () =>
    sqlite.prepare('SELECT * FROM oauth_authorization_codes').all();

  return { sqlite, hooks: hooks as SqliteD1Hooks, view, decide, codeRows };
}

/** 許可の選択の本文。 */
function allow(scopes: string[] = ALL_SCOPES, query: string = buildQuery()) {
  return { query, decision: 'allow', scopes };
}

/** 選択への応答の戻り先を読む。 */
async function redirectUrlOf(response: Response): Promise<URL> {
  assert.equal(response.status, 200);
  const body = mcpOAuthDecisionResponseSchema.parse(await response.json());
  return new URL(body.redirectUrl);
}

describe('同意の API の認可', () => {
  test('未ログインの取得と選択の拒否に成功。', async () => {
    const context = createContext('authz-anonymous');

    assert.equal((await context.view(buildQuery(), null)).status, 401);
    assert.equal((await context.decide(allow(), { userId: null })).status, 401);
    assert.equal(context.codeRows().length, 0);
  });

  test('発行者と違うアカウントの取得と選択の拒否に成功。', async () => {
    const context = createContext('authz-owner');

    const responses = [
      await context.view(buildQuery(), 'authz-other'),
      await context.decide(allow(), { userId: 'authz-other' }),
    ];

    for (const response of responses) {
      assert.equal(response.status, 403);
      const text = await response.text();
      assert.equal(
        JSON.parse(text).error.details.reason,
        MCP_OAUTH_OTHER_ACCOUNT_REASON,
      );
      // ほかの利用者のクライアントの内容は返さない。
      assert.equal(text.includes('My Gemini'), false);
    }
    assert.equal(context.codeRows().length, 0);
  });

  test('画面以外の送信元からの選択の拒否に成功。', async () => {
    const context = createContext('authz-origin');

    for (const origin of [null, 'https://attacker.example.test']) {
      assert.equal((await context.decide(allow(), { origin })).status, 403);
    }
    assert.equal(context.codeRows().length, 0);
  });
});

describe('クライアントと戻り先の検証', () => {
  const cases = [
    ['クライアントの指定が無い', buildQuery({ client_id: null })],
    ['未登録のクライアント', buildQuery({ client_id: 'pmd_oci_unknown' })],
    [
      'クライアントの指定が 2 件',
      buildQuery({ client_id: [CLIENT_ID, CLIENT_ID] }),
    ],
    ['戻り先の指定が無い', buildQuery({ redirect_uri: null })],
    ['戻り先の末尾が違う', buildQuery({ redirect_uri: `${REDIRECT_URI}/` })],
    [
      '戻り先の指定が 2 件',
      buildQuery({ redirect_uri: [REDIRECT_URI, REDIRECT_URI] }),
    ],
  ];

  for (const [label, query] of cases) {
    test(`${label}要求を、戻り先を示さずに拒否することに成功。`, async () => {
      const context = createContext(`authz-fatal-${label}`);

      const responses = [
        await context.view(query),
        await context.decide(allow(ALL_SCOPES, query)),
      ];

      for (const response of responses) {
        assert.equal(response.status, 400);
        assert.equal((await response.text()).includes('redirectUrl'), false);
      }
      assert.equal(context.codeRows().length, 0);
    });
  }
});

describe('要求の内容の検証', () => {
  const cases: Array<
    [string, Record<string, string | string[] | null>, string]
  > = [
    ['response_type が無い', { response_type: null }, 'invalid_request'],
    [
      'response_type が token',
      { response_type: 'token' },
      'unsupported_response_type',
    ],
    ['code_challenge が無い', { code_challenge: null }, 'invalid_request'],
    ['code_challenge が短い', { code_challenge: 'abc' }, 'invalid_request'],
    [
      'code_challenge_method が無い',
      { code_challenge_method: null },
      'invalid_request',
    ],
    [
      'code_challenge_method が plain',
      { code_challenge_method: 'plain' },
      'invalid_request',
    ],
    [
      'code_challenge が 1 文字長い',
      { code_challenge: `${CODE_CHALLENGE}a` },
      'invalid_request',
    ],
    [
      'code_challenge が 1 文字短い',
      { code_challenge: CODE_CHALLENGE.slice(1) },
      'invalid_request',
    ],
    [
      'code_challenge が URL セーフでない',
      { code_challenge: `+/=${CODE_CHALLENGE.slice(3)}` },
      'invalid_request',
    ],
    [
      'response_type が 2 件',
      { response_type: ['code', 'code'] },
      'invalid_request',
    ],
    [
      'code_challenge が 2 件',
      { code_challenge: [CODE_CHALLENGE, CODE_CHALLENGE] },
      'invalid_request',
    ],
    [
      'code_challenge_method が 2 件',
      { code_challenge_method: ['S256', 'S256'] },
      'invalid_request',
    ],
    ['知らない権限', { scope: 'documents:read admin' }, 'invalid_scope'],
    [
      'resource が別のオリジン',
      { resource: 'https://other.example.test/api/mcp' },
      'invalid_target',
    ],
    [
      'resource が MCP 以外のパス',
      { resource: `${API_ORIGIN}/api/documents` },
      'invalid_target',
    ],
    ['resource が空', { resource: '' }, 'invalid_target'],
    [
      'resource の 1 件が不正',
      { resource: [`${API_ORIGIN}/api/mcp`, `${API_ORIGIN}/`] },
      'invalid_target',
    ],
    ['scope が 2 件', { scope: ['documents:read', 'x'] }, 'invalid_request'],
  ];

  for (const [label, overrides, error] of cases) {
    test(`${label}要求の誤りの、接続元への通知に成功。`, async () => {
      const context = createContext(`authz-invalid-${label}`);
      const query = buildQuery(overrides);

      const response = await context.view(query);

      assert.equal(response.status, 200);
      const info = mcpOAuthAuthorizationInfoSchema.parse(await response.json());
      assert.equal(info.status, 'rejected');
      const redirect = new URL(
        info.status === 'rejected' ? info.redirectUrl : '',
      );
      assert.equal(`${redirect.origin}${redirect.pathname}`, REDIRECT_URI);
      assert.equal(redirect.searchParams.get('error'), error);
      assert.equal(redirect.searchParams.get('state'), STATE);
      assert.equal(redirect.searchParams.has('code'), false);

      // 同じ要求の許可は、コードを発行しない。
      const decided = await context.decide(allow(ALL_SCOPES, query));
      assert.equal(decided.status, 400);
      assert.equal(context.codeRows().length, 0);
    });
  }

  test('state が 2 件の要求の、state を付けない通知に成功。', async () => {
    const context = createContext('authz-state-twice');

    const response = await context.view(buildQuery({ state: ['a', 'b'] }));

    const info = mcpOAuthAuthorizationInfoSchema.parse(await response.json());
    assert.equal(info.status, 'rejected');
    const redirect = new URL(
      info.status === 'rejected' ? info.redirectUrl : '',
    );
    assert.equal(redirect.searchParams.get('error'), 'invalid_request');
    assert.equal(redirect.searchParams.has('state'), false);
  });
});

describe('同意の画面の内容', () => {
  test('クライアントの名前、戻り先のホスト、要求された権限の取得に成功。', async () => {
    const context = createContext('authz-view');

    const response = await context.view(buildQuery());

    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    assert.deepEqual(await response.json(), {
      status: 'consent',
      clientName: 'My Gemini',
      redirectHost: 'oauth-redirect.googleusercontent.com',
      scopes: ALL_SCOPES,
    });
  });

  const cases: Array<
    [string, Record<string, string | string[] | null>, string[]]
  > = [
    [
      '一部の権限',
      { scope: 'documents:write  documents:read documents:write' },
      ['documents:read', 'documents:write'],
    ],
    ['権限の指定が無い', { scope: null }, ALL_SCOPES],
    ['権限が空', { scope: '' }, ALL_SCOPES],
    ['resource が無い', { resource: null }, ALL_SCOPES],
    ['resource が /mcp', { resource: `${API_ORIGIN}/mcp` }, ALL_SCOPES],
    ['state が無い', { state: null }, ALL_SCOPES],
  ];

  for (const [label, overrides, scopes] of cases) {
    test(`${label}要求の受け付けに成功。`, async () => {
      const context = createContext(`authz-accept-${label}`);

      const response = await context.view(buildQuery(overrides));

      const info = mcpOAuthAuthorizationInfoSchema.parse(await response.json());
      assert.equal(info.status, 'consent');
      assert.deepEqual(info.status === 'consent' && info.scopes, scopes);
    });
  }
});

describe('要求の長さと失敗', () => {
  test('クエリの長さの上限の受け付けと、超過の拒否に成功。', async () => {
    const context = createContext('authz-length');
    // 検査の対象でないパラメータで、長さだけを合わせる。
    const prefix = `${buildQuery()}&padding=`;
    const atLimit = prefix.padEnd(
      MAX_MCP_OAUTH_AUTHORIZATION_QUERY_LENGTH,
      'x',
    );

    const accepted = await context.view(atLimit);
    assert.equal(accepted.status, 200);
    assert.equal(
      mcpOAuthAuthorizationInfoSchema.parse(await accepted.json()).status,
      'consent',
    );
    assert.equal((await context.view(`${atLimit}x`)).status, 400);
  });

  test('照合の後にクライアントが削除された場合に、コードを発行しないことに成功。', async () => {
    const context = createContext('authz-deleted');
    context.hooks.onQuery = (query) => {
      if (query.includes('INSERT INTO oauth_authorization_codes')) {
        context.sqlite.prepare('DELETE FROM oauth_clients').run();
      }
    };

    const response = await context.decide(allow());

    assert.equal(response.status, 400);
    assert.equal(context.codeRows().length, 0);
  });

  const failures = [
    ['クライアントの参照', 'SELECT id, user_id, name, redirect_uri'],
    ['認可コードの保存', 'INSERT INTO oauth_authorization_codes'],
  ] as const;

  for (const [label, statement] of failures) {
    test(`${label}の失敗で、500 を返すことに成功。`, async (t) => {
      t.mock.method(console, 'error', () => undefined);
      const context = createContext(`authz-failure-${label}`);
      context.hooks.onQuery = (query) => {
        if (query.includes(statement)) {
          throw new Error('D1 の失敗: テストで注入');
        }
      };

      const response = await context.decide(allow());

      assert.equal(response.status, 500);
      assert.equal(context.codeRows().length, 0);
    });
  }
});

describe('同意の画面の選択', () => {
  test('許可した権限の認可コードの発行に成功。', async () => {
    const context = createContext('authz-allow');

    const response = await context.decide(
      allow(['documents:write', 'documents:read']),
    );

    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const redirect = await redirectUrlOf(response);
    assert.equal(`${redirect.origin}${redirect.pathname}`, REDIRECT_URI);
    assert.equal(redirect.searchParams.get('state'), STATE);
    const code = redirect.searchParams.get('code')!;
    assert.ok(code.startsWith(MCP_OAUTH_AUTHORIZATION_CODE_PREFIX));

    const rows = context.codeRows();
    assert.equal(rows.length, 1);
    const row = rows[0]!;
    assert.equal(row.code_hash, await hashToken(code));
    assert.equal(row.client_id, CLIENT_ID);
    assert.equal(row.user_id, 'github:authz-allow');
    assert.equal(row.redirect_uri, REDIRECT_URI);
    assert.equal(
      row.scopes,
      JSON.stringify(['documents:read', 'documents:write']),
    );
    assert.equal(row.code_challenge, CODE_CHALLENGE);
    assert.equal(row.used_at, null);
    assert.equal(row.expires_at, new Date(NOW_MS + 5 * 60_000).toISOString());
  });

  test('state が無い要求の、state を付けない戻り先の取得に成功。', async () => {
    const context = createContext('authz-no-state');

    const response = await context.decide(
      allow(ALL_SCOPES, buildQuery({ state: null })),
    );

    const redirect = await redirectUrlOf(response);
    assert.equal(redirect.searchParams.has('state'), false);
  });

  test('拒否で、コードを発行しないことに成功。', async () => {
    const context = createContext('authz-deny');

    const response = await context.decide({
      query: buildQuery(),
      decision: 'deny',
      scopes: [],
    });

    const redirect = await redirectUrlOf(response);
    assert.equal(redirect.searchParams.get('error'), 'access_denied');
    assert.equal(redirect.searchParams.get('state'), STATE);
    assert.equal(redirect.searchParams.has('code'), false);
    assert.equal(context.codeRows().length, 0);
  });

  test('権限を 1 つも選ばない許可の拒否に成功。', async () => {
    const context = createContext('authz-empty');

    const response = await context.decide(allow([]));

    assert.equal(response.status, 400);
    assert.equal(context.codeRows().length, 0);
  });

  test('要求に無い権限の許可の拒否に成功。', async () => {
    const context = createContext('authz-escalate');
    const query = buildQuery({ scope: 'documents:read' });

    const response = await context.decide(
      allow(['documents:read', 'documents:delete'], query),
    );

    assert.equal(response.status, 400);
    assert.equal(context.codeRows().length, 0);
  });

  test('回数の上限を超える選択の拒否に成功。', async () => {
    const context = createContext('authz-rate-limit');

    for (let i = 0; i < RATE_LIMIT_MCP_OAUTH_CONSENT_LIMIT; i += 1) {
      assert.equal((await context.decide(allow())).status, 200);
    }
    assert.equal((await context.decide(allow())).status, 429);
    assert.equal(context.codeRows().length, RATE_LIMIT_MCP_OAUTH_CONSENT_LIMIT);

    // 利用者の単位で数えるため、ほかの利用者は制限されない。
    const other = createContext('authz-rate-limit-other');
    assert.equal((await other.decide(allow())).status, 200);
  });
});
