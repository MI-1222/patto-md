import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe, mock } from 'node:test';
import { AUTH_SESSION_COOKIE_NAME } from '@patto-md/shared';
import { Hono } from 'hono';
import { createSessionToken } from '../src/lib/auth/session.ts';
import type { AppEnv } from '../src/types.ts';

/**
 * レート制限のウィンドウをまたがないように固定する現在時刻 (ウィンドウ開始の 1 秒後)。
 * ミドルウェアは生成時の `Date.now` を保持するため、ルーターの読み込み前に差し替える。
 */
const FIXED_NOW_MS = Math.floor(Date.now() / 60_000) * 60_000 + 1_000;
mock.method(Date, 'now', () => FIXED_NOW_MS);

const { userTokensRouter } = await import('../src/routes/user-tokens.ts');

const TEST_JWT_SECRET = 'test-jwt-secret-key-32bytes-long-for-testing';
const API_URL = 'https://patto-md-api.example-user.workers.dev';
const WEB_ORIGIN = 'https://patto-md-web.example-user.workers.dev';

/**
 * 実際のマイグレーションを適用した SQLite を、D1 の形で包んで返す。
 *
 * 各クエリは D1 の通信を模して遅らせる。即座に実行すると同時の要求が重ならず、
 * 確認と書き込みを分けた実装を検出できない。
 */
function createDatabase() {
  const delay = () => new Promise((resolve) => setTimeout(resolve, 20));
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(
    readFileSync(
      new URL('../migrations/0005_user_api_tokens.sql', import.meta.url),
      'utf8',
    ),
  );

  const db = {
    prepare(query: string) {
      let params: SQLInputValue[] = [];
      return {
        bind(...values: SQLInputValue[]) {
          params = values;
          return this;
        },
        async first() {
          await delay();
          return sqlite.prepare(query).get(...params) ?? null;
        },
        async all() {
          await delay();
          return { results: sqlite.prepare(query).all(...params) };
        },
        async run() {
          await delay();
          const result = sqlite.prepare(query).run(...params);
          return { meta: { changes: Number(result.changes) } };
        },
      };
    },
  } as unknown as D1Database;

  /** 指定した利用者のトークン件数。 */
  const countTokens = (userId: string): number =>
    Number(
      sqlite
        .prepare(
          'SELECT COUNT(*) AS total FROM user_api_tokens WHERE user_id = ?',
        )
        .get(userId)?.total,
    );

  /** 指定した利用者のトークンを直接投入する。 */
  const seedTokens = (userId: string, count: number): void => {
    for (let i = 0; i < count; i += 1) {
      sqlite
        .prepare(
          `INSERT INTO user_api_tokens
            (id, user_id, name, token_hash, token_last4, scopes, expires_at)
           VALUES (?, ?, 'seed', ?, '0000', '["documents:read"]', ?)`,
        )
        .run(
          `${userId}-${i}`,
          userId,
          `${userId}-hash-${i}`,
          // 期限切れのトークンも件数に含むことを確かめるため、1 件目は過去の期限にする。
          i === 0 ? '2000-01-01T00:00:00.000Z' : null,
        );
    }
  };

  return { db, countTokens, seedTokens };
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
  app.route('/api/user/tokens', userTokensRouter);

  /** PAT の発行を要求する。`origin` が `null` の場合は `Origin` を付けない。 */
  const issue = async (
    options: {
      origin?: string | null;
      apiUrl?: string;
      frontendOrigin?: string;
      ip?: string;
    } = {},
  ) => {
    const {
      origin = WEB_ORIGIN,
      apiUrl = API_URL,
      frontendOrigin = '',
      ip = '203.0.113.1',
    } = options;

    return app.request(
      `${apiUrl}/api/user/tokens`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}`,
          'cf-connecting-ip': ip,
          ...(origin === null ? {} : { Origin: origin }),
        },
        body: JSON.stringify({
          name: 'CLI',
          scopes: ['documents:read'],
          expiration: '30days',
        }),
      },
      {
        DB: database.db,
        JWT_SECRET: TEST_JWT_SECRET,
        FRONTEND_ORIGIN: frontendOrigin,
      },
    );
  };

  return { ...database, userId: `github:${providerUserId}`, issue };
}

describe('PAT 発行の送信元の照合', () => {
  test('Web のオリジン以外からの発行を 403 で拒否し、保存しないこと。', async () => {
    const client = await createClient('origin-denied');

    for (const origin of [
      null,
      'null',
      'https://evil.example',
      API_URL,
      'http://localhost:4321',
      `${WEB_ORIGIN}.evil.example`,
    ]) {
      const res = await client.issue({ origin });
      assert.strictEqual(res.status, 403, `Origin: ${origin}`);
    }

    assert.strictEqual(client.countTokens(client.userId), 0);
  });

  test('導出した Web、指定値、ローカル開発のオリジンから発行できること。', async () => {
    const client = await createClient('origin-allowed');

    const derived = await client.issue();
    assert.strictEqual(derived.status, 201);

    const configured = await client.issue({
      origin: 'https://docs.example.com',
      frontendOrigin: 'https://docs.example.com/',
    });
    assert.strictEqual(configured.status, 201);

    const local = await client.issue({
      origin: 'http://localhost:4321',
      apiUrl: 'http://localhost:8787',
    });
    assert.strictEqual(local.status, 201);
  });
});

describe('PAT の件数の上限', () => {
  test('20 件を持つ利用者の発行を 409 で拒否し、他の利用者には影響しないこと。', async () => {
    const database = createDatabase();
    const full = await createClient('count-full', database);
    const other = await createClient('count-other', database);
    full.seedTokens(full.userId, 20);

    const res = await full.issue();
    assert.strictEqual(res.status, 409);
    const body = (await res.json()) as { error: { message: string } };
    assert.match(body.error.message, /20件/);
    assert.strictEqual(full.countTokens(full.userId), 20);

    assert.strictEqual((await other.issue()).status, 201);
  });

  test('残り 1 件の状態で同時に発行しても、20 件を超えないこと。', async () => {
    const client = await createClient('count-concurrent');
    client.seedTokens(client.userId, 19);

    const responses = await Promise.all([
      client.issue(),
      client.issue(),
      client.issue(),
    ]);

    assert.deepStrictEqual(
      responses.map((res) => res.status).sort(),
      [201, 409, 409],
    );
    assert.strictEqual(client.countTokens(client.userId), 20);
  });
});

describe('PAT 発行のレート制限', () => {
  test('同じ利用者の 6 回目を、IP を変えても 429 で拒否すること。', async () => {
    const database = createDatabase();
    const client = await createClient('rate-limited', database);
    const other = await createClient('rate-other', database);

    // 送信元の照合で拒否した要求は、回数に数えない。
    for (let i = 0; i < 6; i += 1) {
      await client.issue({ origin: 'https://evil.example' });
    }

    for (let i = 0; i < 5; i += 1) {
      assert.strictEqual((await client.issue()).status, 201, `${i + 1} 回目`);
    }

    const res = await client.issue({ ip: '198.51.100.7' });
    assert.strictEqual(res.status, 429);
    assert.strictEqual(res.headers.get('Retry-After'), '59');
    assert.strictEqual(client.countTokens(client.userId), 5);

    assert.strictEqual((await other.issue()).status, 201);
  });
});
