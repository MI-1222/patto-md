/**
 * MCP の OAuth クライアントの管理 API (`/api/user/oauth-clients`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe, mock } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  createMcpOAuthClientResponseSchema,
  hashToken,
  MAX_MCP_OAUTH_CLIENTS_PER_USER,
  MCP_OAUTH_CLIENT_ID_PREFIX,
  MCP_OAUTH_CLIENT_SECRET_PREFIX,
  mcpOAuthClientListResponseSchema,
  RATE_LIMIT_MCP_OAUTH_CLIENT_CREATE_LIMIT,
  type CreateMcpOAuthClientResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createSessionToken } from '../src/lib/auth/session.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/**
 * レート制限のウィンドウをまたがないように固定する現在時刻 (ウィンドウ開始の 1 秒後)。
 * ミドルウェアは生成時の `Date.now` を保持するため、ルーターの読み込み前に差し替える。
 */
const FIXED_NOW_MS = Math.floor(Date.now() / 60_000) * 60_000 + 1_000;
mock.method(Date, 'now', () => FIXED_NOW_MS);

const { userOAuthClientsRouter } =
  await import('../src/routes/user-oauth-clients.ts');

const TEST_JWT_SECRET = 'test-jwt-secret-key-32bytes-long-for-testing';
const API_URL = 'https://patto-md-api.example-user.workers.dev';
const WEB_ORIGIN = 'https://patto-md-web.example-user.workers.dev';
const REDIRECT_URI =
  'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc';

/**
 * 実際のマイグレーションを適用した SQLite を、D1 の形で包んで返す。
 *
 * 各クエリは D1 の通信を模して遅らせる。即座に実行すると同時の要求が重ならず、
 * 確認と書き込みを分けた実装を検出できない。
 */
function createDatabase() {
  const { db, sqlite, hooks } = createSqliteD1({ latencyMs: 20 });

  /** 指定した利用者のクライアントの件数。 */
  const countClients = (userId: string): number =>
    Number(
      sqlite
        .prepare(
          'SELECT COUNT(*) AS total FROM oauth_clients WHERE user_id = ?',
        )
        .get(userId)?.total,
    );

  /** 指定した利用者のクライアントを直接投入する。ID は `<userId>-<連番>`。 */
  const seedClients = (userId: string, count: number): void => {
    for (let i = 0; i < count; i += 1) {
      sqlite
        .prepare(
          `INSERT INTO oauth_clients
            (id, user_id, name, secret_hash, redirect_uri, created_at)
           VALUES (?, ?, ?, 'seed-secret-hash', ?, ?)`,
        )
        .run(
          `${userId}-${i}`,
          userId,
          `seed-${i}`,
          REDIRECT_URI,
          new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
        );
    }
  };

  return { db, sqlite, hooks, countClients, seedClients };
}

/** テストごとに利用者を分け、レート制限のカウンタを共有しないようにする。 */
async function createClient(
  providerUserId: string,
  database = createDatabase(),
) {
  const { token } = await createSessionToken(
    {
      provider: 'github',
      providerUserId,
      username: providerUserId,
      avatarUrl: null,
    },
    TEST_JWT_SECRET,
  );

  const app = new Hono<AppEnv>();
  app.route('/api/user/oauth-clients', userOAuthClientsRouter);

  /**
   * 管理 API へ要求を送る。
   * `origin` が `null` の場合は `Origin` を、`session` が `false` の場合は Cookie を付けない。
   */
  const send = async (
    method: 'GET' | 'POST' | 'DELETE',
    options: {
      path?: string;
      body?: unknown;
      origin?: string | null;
      session?: boolean;
    } = {},
  ) => {
    const { path = '', body, origin = WEB_ORIGIN, session = true } = options;

    return app.request(
      `${API_URL}/api/user/oauth-clients${path}`,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(session
            ? { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` }
            : {}),
          ...(origin === null ? {} : { Origin: origin }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      },
      { DB: database.db, JWT_SECRET: TEST_JWT_SECRET, FRONTEND_ORIGIN: '' },
    );
  };

  /** 有効な内容で発行を要求する。 */
  const issue = (origin?: string | null) =>
    send('POST', {
      body: { name: 'Gemini', redirectUri: REDIRECT_URI },
      origin,
    });

  return { ...database, userId: `github:${providerUserId}`, send, issue };
}

/** エラー応答の文言を読む。 */
async function errorMessageOf(response: Response): Promise<string> {
  const body = (await response.json()) as { error: { message: string } };
  return body.error.message;
}

describe('OAuth クライアントの管理の認可', () => {
  test('未ログインの発行、一覧、削除の拒否に成功。', async () => {
    const client = await createClient('oc-anonymous');
    client.seedClients(client.userId, 1);

    const responses = await Promise.all([
      client.send('POST', {
        session: false,
        body: { name: 'Gemini', redirectUri: REDIRECT_URI },
      }),
      client.send('GET', { session: false }),
      client.send('DELETE', {
        session: false,
        path: `/${client.userId}-0`,
      }),
    ]);

    assert.deepStrictEqual(
      responses.map((res) => res.status),
      [401, 401, 401],
    );
    assert.strictEqual(client.countClients(client.userId), 1);
  });

  test('Web のオリジン以外からの発行と削除の拒否に成功。', async () => {
    const client = await createClient('oc-origin');
    client.seedClients(client.userId, 1);

    for (const origin of [null, 'null', 'https://evil.example', API_URL]) {
      const created = await client.issue(origin);
      assert.strictEqual(created.status, 403, `POST ${origin}`);

      const deleted = await client.send('DELETE', {
        path: `/${client.userId}-0`,
        origin,
      });
      assert.strictEqual(deleted.status, 403, `DELETE ${origin}`);
    }

    assert.strictEqual(client.countClients(client.userId), 1);
  });
});

describe('OAuth クライアントの発行', () => {
  test('Client Secret の 1 回だけの返却と、ハッシュだけの保存に成功。', async () => {
    const client = await createClient('oc-issue');

    const res = await client.issue();

    assert.strictEqual(res.status, 201);
    assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');
    const body = createMcpOAuthClientResponseSchema.parse(await res.json());
    assert.match(
      body.id,
      new RegExp(`^${MCP_OAUTH_CLIENT_ID_PREFIX}[A-Za-z0-9_-]{43}$`),
    );
    assert.match(
      body.clientSecret,
      new RegExp(`^${MCP_OAUTH_CLIENT_SECRET_PREFIX}[A-Za-z0-9_-]{43}$`),
    );
    assert.strictEqual(body.name, 'Gemini');
    assert.strictEqual(body.redirectUri, REDIRECT_URI);

    const row = client.sqlite
      .prepare('SELECT * FROM oauth_clients WHERE id = ?')
      .get(body.id)!;
    assert.strictEqual(row.user_id, client.userId);
    assert.strictEqual(row.redirect_uri, REDIRECT_URI);
    assert.strictEqual(row.created_at, body.createdAt);
    assert.strictEqual(row.secret_hash, await hashToken(body.clientSecret));
    assert.ok(!Object.values(row).includes(body.clientSecret));
  });

  test('発行のたびに異なる client_id と Client Secret の生成に成功。', async () => {
    const client = await createClient('oc-unique');

    const first = (await (
      await client.issue()
    ).json()) as CreateMcpOAuthClientResponse;
    const second = (await (
      await client.issue()
    ).json()) as CreateMcpOAuthClientResponse;

    assert.notStrictEqual(first.id, second.id);
    assert.notStrictEqual(first.clientSecret, second.clientSecret);
  });

  test('不正な要求の拒否と、保存しないことの確認に成功。', async () => {
    const client = await createClient('oc-invalid');

    for (const body of [
      { name: '', redirectUri: REDIRECT_URI },
      { name: 'Gemini', redirectUri: 'https://evil.example/r/abc' },
      { name: 'Gemini' },
    ]) {
      const res = await client.send('POST', { body });
      assert.strictEqual(res.status, 400, JSON.stringify(body));
    }

    assert.strictEqual(client.countClients(client.userId), 0);
  });

  test('上限の件数を持つ利用者の 409 による拒否と、他の利用者の発行に成功。', async () => {
    const database = createDatabase();
    const full = await createClient('oc-full', database);
    const other = await createClient('oc-not-full', database);
    full.seedClients(full.userId, MAX_MCP_OAUTH_CLIENTS_PER_USER);

    const res = await full.issue();

    assert.strictEqual(res.status, 409);
    assert.match(
      await errorMessageOf(res),
      new RegExp(`${MAX_MCP_OAUTH_CLIENTS_PER_USER}件`),
    );
    assert.strictEqual(
      full.countClients(full.userId),
      MAX_MCP_OAUTH_CLIENTS_PER_USER,
    );
    assert.strictEqual((await other.issue()).status, 201);
  });

  test('残り 1 件での同時の発行が、上限を超えないことの確認に成功。', async () => {
    const client = await createClient('oc-concurrent');
    client.seedClients(client.userId, MAX_MCP_OAUTH_CLIENTS_PER_USER - 1);

    const responses = await Promise.all([
      client.issue(),
      client.issue(),
      client.issue(),
    ]);

    assert.deepStrictEqual(
      responses.map((res) => res.status).sort(),
      [201, 409, 409],
    );
    assert.strictEqual(
      client.countClients(client.userId),
      MAX_MCP_OAUTH_CLIENTS_PER_USER,
    );
  });

  test('利用者単位のレート制限を超えた発行の拒否に成功。', async () => {
    const database = createDatabase();
    const client = await createClient('oc-rate', database);
    const other = await createClient('oc-rate-other', database);

    for (let i = 0; i < RATE_LIMIT_MCP_OAUTH_CLIENT_CREATE_LIMIT; i += 1) {
      assert.strictEqual((await client.issue()).status, 201, `${i + 1} 回目`);
    }
    const res = await client.issue();

    assert.strictEqual(res.status, 429);
    assert.strictEqual(res.headers.get('Retry-After'), '59');
    assert.strictEqual(
      client.countClients(client.userId),
      RATE_LIMIT_MCP_OAUTH_CLIENT_CREATE_LIMIT,
    );
    assert.strictEqual((await other.issue()).status, 201);
  });

  test('D1 の書き込みの失敗での 500 の応答に成功。', async () => {
    const client = await createClient('oc-db-error');
    client.hooks.onQuery = (query) => {
      if (query.includes('INSERT INTO oauth_clients')) {
        throw new Error('write failed');
      }
    };
    const consoleError = mock.method(console, 'error', () => {});

    const res = await client.issue();

    assert.strictEqual(res.status, 500);
    assert.strictEqual(
      await errorMessageOf(res),
      'クライアントの保存に失敗しました。',
    );
    consoleError.mock.restore();
  });
});

describe('OAuth クライアントの一覧', () => {
  test('自分のクライアントだけの新しい順の取得と、秘密の値を含まないことの確認に成功。', async () => {
    const database = createDatabase();
    const client = await createClient('oc-list', database);
    const other = await createClient('oc-list-other', database);
    client.seedClients(client.userId, 2);
    other.seedClients(other.userId, 1);

    const res = await client.send('GET');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    const text = await res.text();
    assert.ok(!text.includes('seed-secret-hash'));
    assert.ok(!text.toLowerCase().includes('secret'));
    const body = mcpOAuthClientListResponseSchema.parse(JSON.parse(text));
    assert.deepStrictEqual(
      body.clients.map((item) => item.id),
      [`${client.userId}-1`, `${client.userId}-0`],
    );
    assert.deepStrictEqual(body.clients[0], {
      id: `${client.userId}-1`,
      name: 'seed-1',
      redirectUri: REDIRECT_URI,
      createdAt: '2026-01-01T00:00:01.000Z',
    });
  });

  test('利用者の索引を使う一覧の取得に成功。', async () => {
    const client = await createClient('oc-plan');
    const queries: string[] = [];
    client.hooks.onQuery = (query) => queries.push(query);

    await client.send('GET');

    assert.strictEqual(queries.length, 1);
    const plan = client.sqlite
      .prepare(`EXPLAIN QUERY PLAN ${queries[0]}`)
      .all(client.userId)
      .map((row) => String(row.detail))
      .join('\n');
    assert.match(plan, /idx_oauth_clients_user \(user_id=\?\)/);
  });
});

describe('OAuth クライアントの削除', () => {
  test('自分のクライアントと、そのコードと許可の削除に成功。', async () => {
    const client = await createClient('oc-delete');
    client.seedClients(client.userId, 2);
    for (const index of [0, 1]) {
      const clientId = `${client.userId}-${index}`;
      client.sqlite
        .prepare(
          `INSERT INTO oauth_authorization_codes
            (code_hash, client_id, user_id, redirect_uri, scopes, code_challenge, expires_at)
           VALUES (?, ?, ?, ?, '[]', 'challenge', '2030-01-01T00:00:00.000Z')`,
        )
        .run(`code-${index}`, clientId, client.userId, REDIRECT_URI);
      client.sqlite
        .prepare(
          `INSERT INTO oauth_grants
            (id, client_id, user_id, scopes, refresh_token_hash, authorization_code_hash, expires_at)
           VALUES (?, ?, ?, '[]', ?, ?, '2030-01-01T00:00:00.000Z')`,
        )
        .run(
          `grant-${index}`,
          clientId,
          client.userId,
          `refresh-${index}`,
          `code-${index}`,
        );
    }

    const res = await client.send('DELETE', { path: `/${client.userId}-0` });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers.get('Cache-Control'), 'no-store');
    assert.deepStrictEqual(await res.json(), { success: true });
    const remaining = (query: string) =>
      client.sqlite
        .prepare(query)
        .all()
        .map((row) => row.value);
    assert.deepStrictEqual(remaining('SELECT id AS value FROM oauth_clients'), [
      `${client.userId}-1`,
    ]);
    assert.deepStrictEqual(
      remaining('SELECT code_hash AS value FROM oauth_authorization_codes'),
      ['code-1'],
    );
    assert.deepStrictEqual(remaining('SELECT id AS value FROM oauth_grants'), [
      'grant-1',
    ]);
  });

  test('他人のクライアントと存在しないクライアントの 404 に成功。', async () => {
    const database = createDatabase();
    const client = await createClient('oc-delete-mine', database);
    const other = await createClient('oc-delete-other', database);
    other.seedClients(other.userId, 1);

    for (const path of [`/${other.userId}-0`, '/missing']) {
      const res = await client.send('DELETE', { path });
      assert.strictEqual(res.status, 404, path);
    }

    assert.strictEqual(other.countClients(other.userId), 1);
  });
});

describe('OAuth クライアントの D1 の失敗', () => {
  for (const { label, method, path, marker, message } of [
    {
      label: '一覧',
      method: 'GET' as const,
      path: '',
      marker: 'FROM oauth_clients',
      message: 'クライアント一覧の取得に失敗しました。',
    },
    {
      label: '削除',
      method: 'DELETE' as const,
      path: '/any',
      marker: 'DELETE FROM oauth_clients',
      message: 'クライアントの削除に失敗しました。',
    },
  ]) {
    test(`${label}の失敗での 500 の応答に成功。`, async () => {
      const client = await createClient(`oc-db-error-${method}`);
      client.hooks.onQuery = (query) => {
        if (query.includes(marker)) {
          throw new Error('query failed');
        }
      };
      const consoleError = mock.method(console, 'error', () => {});

      const res = await client.send(method, { path });

      assert.strictEqual(res.status, 500);
      assert.strictEqual(await errorMessageOf(res), message);
      consoleError.mock.restore();
    });
  }
});

describe('OAuth クライアントの管理 API のマウント', () => {
  test('アプリ全体での、未ログインの要求への 401 に成功。', async () => {
    // ルーターの読み込み順を保つため、固定した時刻の差し替えの後に読み込む。
    const { default: app } = await import('../src/index.ts');

    const res = await app.request('/api/user/oauth-clients', {}, {
      FRONTEND_ORIGIN: '',
    } as never);

    assert.strictEqual(res.status, 401);
  });
});
