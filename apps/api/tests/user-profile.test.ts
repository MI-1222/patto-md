/**
 * 表示名の取得と更新 (`/api/user/profile`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe, mock } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  MAX_DISPLAY_NAME_LENGTH,
  RATE_LIMIT_PROFILE_UPDATE_LIMIT,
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

const { userProfileRouter } = await import('../src/routes/user-profile.ts');

const TEST_JWT_SECRET = 'test-jwt-secret-key-32bytes-long-for-testing';
const API_URL = 'https://patto-md-api.example-user.workers.dev';
const WEB_ORIGIN = 'https://patto-md-web.example-user.workers.dev';

/** テストごとに利用者を分け、レート制限のカウンタを共有しないようにする。 */
async function createClient(
  providerUserId: string,
  database = createSqliteD1(),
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
  app.route('/api/user/profile', userProfileRouter);

  const request = (
    method: 'GET' | 'PUT',
    options: { body?: unknown; origin?: string | null; session?: boolean } = {},
  ) => {
    const { body, origin = WEB_ORIGIN, session = true } = options;
    return app.request(
      `${API_URL}/api/user/profile`,
      {
        method,
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(session
            ? { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` }
            : {}),
          'cf-connecting-ip': '203.0.113.1',
          ...(origin === null ? {} : { Origin: origin }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      { DB: database.db, JWT_SECRET: TEST_JWT_SECRET, FRONTEND_ORIGIN: '' },
    );
  };

  return { ...database, userId: `github:${providerUserId}`, request };
}

describe('表示名の取得', () => {
  test('未設定の利用者は `null` を返し、保存した後はその値を返す。', async () => {
    const client = await createClient('profile-get');

    const before = await client.request('GET');
    assert.equal(before.status, 200);
    assert.deepEqual(await before.json(), { displayName: null });
    assert.match(before.headers.get('Cache-Control') ?? '', /no-store/);

    await client.request('PUT', { body: { displayName: '山田 太郎' } });
    const after = await client.request('GET');
    assert.deepEqual(await after.json(), { displayName: '山田 太郎' });
  });

  test('未ログインの取得は 401 で拒否する。', async () => {
    const client = await createClient('profile-anon');

    const res = await client.request('GET', { session: false });

    assert.equal(res.status, 401);
  });

  test('他の利用者の表示名は返さない。', async () => {
    const database = createSqliteD1();
    const owner = await createClient('profile-owner', database);
    const other = await createClient('profile-other', database);
    await owner.request('PUT', { body: { displayName: '本人' } });

    const res = await other.request('GET');

    assert.deepEqual(await res.json(), { displayName: null });
  });
});

describe('表示名の更新', () => {
  test('正規化した値を保存し、同じ利用者の更新は 1 行のまま上書きする。', async () => {
    const client = await createClient('profile-put');

    const first = await client.request('PUT', {
      body: { displayName: '  山田   太郎 ' },
    });
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), { displayName: '山田 太郎' });
    await client.request('PUT', { body: { displayName: '山田 花子' } });

    const rows = client.sqlite
      .prepare('SELECT user_id, display_name FROM user_profiles')
      .all()
      .map((row) => ({ ...row }));
    assert.deepEqual(rows, [
      { user_id: client.userId, display_name: '山田 花子' },
    ]);
  });

  test('`null` を指定すると、設定を消して未設定に戻す。', async () => {
    const client = await createClient('profile-clear');
    await client.request('PUT', { body: { displayName: '山田' } });

    const res = await client.request('PUT', { body: { displayName: null } });

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { displayName: null });
    const total = client.sqlite
      .prepare('SELECT COUNT(*) AS n FROM user_profiles')
      .get() as { n: number };
    assert.equal(total.n, 0);
  });

  test('空、上限超過、制御文字、型の違いは 400 で拒否し、保存しない。', async () => {
    const client = await createClient('profile-invalid');

    for (const displayName of [
      '',
      '   ',
      'あ'.repeat(MAX_DISPLAY_NAME_LENGTH + 1),
      'a' + String.fromCharCode(0) + 'b',
      'a' + String.fromCharCode(0x202e) + 'b',
      123,
    ]) {
      const res = await client.request('PUT', { body: { displayName } });
      assert.equal(res.status, 400, JSON.stringify(displayName));
    }
    const missing = await client.request('PUT', { body: {} });
    assert.equal(missing.status, 400);

    const total = client.sqlite
      .prepare('SELECT COUNT(*) AS n FROM user_profiles')
      .get() as { n: number };
    assert.equal(total.n, 0);
  });

  test('Web のオリジン以外からの更新は 403 で拒否する。', async () => {
    const client = await createClient('profile-origin');

    for (const origin of [null, 'https://evil.example', API_URL]) {
      const res = await client.request('PUT', {
        body: { displayName: '山田' },
        origin,
      });
      assert.equal(res.status, 403, `Origin: ${origin}`);
    }
  });

  test('未ログインの更新は 401 で拒否する。', async () => {
    const client = await createClient('profile-put-anon');

    const res = await client.request('PUT', {
      body: { displayName: '山田' },
      session: false,
    });

    assert.equal(res.status, 401);
  });

  test('上限を超える更新は 429 で拒否する。', async () => {
    const client = await createClient('profile-rate');

    for (let i = 0; i < RATE_LIMIT_PROFILE_UPDATE_LIMIT; i += 1) {
      const res = await client.request('PUT', {
        body: { displayName: `n${i}` },
      });
      assert.equal(res.status, 200);
    }
    const blocked = await client.request('PUT', { body: { displayName: 'x' } });

    assert.equal(blocked.status, 429);
  });
});
