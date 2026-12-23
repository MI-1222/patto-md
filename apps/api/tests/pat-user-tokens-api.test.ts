/**
 * PAT の管理 API (`/api/user/tokens`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  PATTO_PAT_PREFIX,
  type CreatePatResponse,
  type DeletePatResponse,
  type UserApiTokenListResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { generatePat, hashPat, isPat, verifyPat } from '../src/lib/auth/pat.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { userTokensRouter } from '../src/routes/user-tokens.ts';
import type { AppEnv } from '../src/types.ts';
import {
  TEST_JWT_SECRET,
  testUserA,
  testUserB,
  createMockD1Database,
} from './helpers/pat-mocks.ts';

describe('PAT管理APIサブルーター (`/api/user/tokens`)', () => {
  let sessionTokenUserA: string;
  let sessionTokenUserB: string;

  test('テスト用セッショントークンの事前発行。', async () => {
    sessionTokenUserA = (await createSessionToken(testUserA, TEST_JWT_SECRET))
      .token;
    sessionTokenUserB = (await createSessionToken(testUserB, TEST_JWT_SECRET))
      .token;
    assert.strictEqual(typeof sessionTokenUserA, 'string');
    assert.strictEqual(typeof sessionTokenUserB, 'string');
  });

  test('未認証(セッションCookieなし)でアクセスした場合に 401 で弾かれること。', async () => {
    const mockDb = createMockD1Database();
    const app = new Hono<AppEnv>();

    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        DB: mockDb,
        JWT_SECRET: TEST_JWT_SECRET,
      };
      await next();
    });
    app.route('/api/user/tokens', userTokensRouter);

    const postRes = await app.request('/api/user/tokens', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Cursor',
        scopes: ['documents:read'],
        expiration: '30days',
      }),
    });
    assert.strictEqual(postRes.status, 401);

    const getRes = await app.request('/api/user/tokens');
    assert.strictEqual(getRes.status, 401);

    const deleteRes = await app.request('/api/user/tokens/dummy-id', {
      method: 'DELETE',
    });
    assert.strictEqual(deleteRes.status, 401);
  });

  test('POST /api/user/tokens で PAT を新規発行し、平文トークンがワンタイム返却され DB にハッシュ保存されること。', async () => {
    const mockDb = createMockD1Database();
    const app = new Hono<AppEnv>();

    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        DB: mockDb,
        JWT_SECRET: TEST_JWT_SECRET,
      };
      await next();
    });
    app.route('/api/user/tokens', userTokensRouter);

    const res = await app.request('/api/user/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${AUTH_SESSION_COOKIE_NAME}=${sessionTokenUserA}`,
        Origin: 'http://localhost:4321',
      },
      body: JSON.stringify({
        name: 'MacBook Pro CLI',
        scopes: ['documents:read', 'documents:write'],
        expiration: '90days',
      }),
    });

    assert.strictEqual(res.status, 201);
    const body = (await res.json()) as CreatePatResponse;

    assert.strictEqual(body.name, 'MacBook Pro CLI');
    assert.strictEqual(isPat(body.token), true);
    assert.deepStrictEqual(body.scopes, ['documents:read', 'documents:write']);
    assert.notStrictEqual(body.expiresAt, null);

    // D1 に正しくハッシュで保存されていることを確認。
    assert.strictEqual(mockDb._tokenStore.length, 1);
    const stored = mockDb._tokenStore[0]!;
    assert.strictEqual(stored.user_id, 'github:user-github-12345');
    assert.strictEqual(stored.name, 'MacBook Pro CLI');
    assert.notStrictEqual(stored.token_hash, body.token);
    assert.strictEqual(await verifyPat(body.token, stored.token_hash), true);
    assert.strictEqual(stored.token_last4, body.token.slice(-4));
  });

  test('POST /api/user/tokens でリクエストが不正な場合に 400 Bad Request を返すこと。', async () => {
    const mockDb = createMockD1Database();
    const app = new Hono<AppEnv>();

    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        DB: mockDb,
        JWT_SECRET: TEST_JWT_SECRET,
      };
      await next();
    });
    app.route('/api/user/tokens', userTokensRouter);

    // 名前が空の場合。
    const resEmptyName = await app.request('/api/user/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${AUTH_SESSION_COOKIE_NAME}=${sessionTokenUserA}`,
        Origin: 'http://localhost:4321',
      },
      body: JSON.stringify({
        name: '',
        scopes: ['documents:read'],
        expiration: '30days',
      }),
    });
    assert.strictEqual(resEmptyName.status, 400);

    // スコープが空配列の場合。
    const resEmptyScopes = await app.request('/api/user/tokens', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: `${AUTH_SESSION_COOKIE_NAME}=${sessionTokenUserA}`,
        Origin: 'http://localhost:4321',
      },
      body: JSON.stringify({
        name: 'CLI',
        scopes: [],
        expiration: '30days',
      }),
    });
    assert.strictEqual(resEmptyScopes.status, 400);
  });

  test('GET /api/user/tokens で自分のトークン一覧のみがマスク形式で取得できること。', async () => {
    const plainTokenA = generatePat();
    const hashA = await hashPat(plainTokenA);

    const plainTokenB = generatePat();
    const hashB = await hashPat(plainTokenB);

    const mockDb = createMockD1Database([
      {
        id: 'token-a-1',
        user_id: 'github:user-github-12345',
        name: 'User A Token',
        token_hash: hashA,
        token_last4: plainTokenA.slice(-4),
        scopes: JSON.stringify(['documents:read', 'documents:write']),
        expires_at: null,
        last_used_at: null,
        created_at: new Date('2026-11-01T10:00:00Z').toISOString(),
      },
      {
        id: 'token-b-1',
        user_id: 'discord:user-discord-99999',
        name: 'User B Token',
        token_hash: hashB,
        token_last4: plainTokenB.slice(-4),
        scopes: JSON.stringify(['documents:read']),
        expires_at: null,
        last_used_at: null,
        created_at: new Date('2026-11-01T11:00:00Z').toISOString(),
      },
    ]);

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        DB: mockDb,
        JWT_SECRET: TEST_JWT_SECRET,
      };
      await next();
    });
    app.route('/api/user/tokens', userTokensRouter);

    const res = await app.request('/api/user/tokens', {
      headers: {
        Cookie: `${AUTH_SESSION_COOKIE_NAME}=${sessionTokenUserA}`,
      },
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as UserApiTokenListResponse;

    assert.strictEqual(body.tokens.length, 1);
    const item = body.tokens[0]!;
    assert.strictEqual(item.id, 'token-a-1');
    assert.strictEqual(item.name, 'User A Token');
    // 平文・ハッシュ値が一切漏洩せずマスクされていること。
    assert.strictEqual('token' in item, false);
    assert.strictEqual('token_hash' in item, false);
    // マスク文字列の末尾4文字が平文トークンの末尾4文字と一致すること。
    assert.strictEqual(
      item.tokenMasked,
      `${PATTO_PAT_PREFIX}...${plainTokenA.slice(-4)}`,
    );
    assert.deepStrictEqual(item.scopes, ['documents:read', 'documents:write']);
  });

  test('DELETE /api/user/tokens/:id でトークンが物理削除され、他人のトークン削除は 404 となること。', async () => {
    const mockDb = createMockD1Database([
      {
        id: 'token-a-1',
        user_id: 'github:user-github-12345',
        name: 'User A Token',
        token_hash: 'dummyhash1',
        scopes: JSON.stringify(['documents:read']),
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        DB: mockDb,
        JWT_SECRET: TEST_JWT_SECRET,
      };
      await next();
    });
    app.route('/api/user/tokens', userTokensRouter);

    // ユーザーBがユーザーAのトークンを削除しようとすると 404 を返却。
    const resOther = await app.request('/api/user/tokens/token-a-1', {
      method: 'DELETE',
      headers: {
        Cookie: `${AUTH_SESSION_COOKIE_NAME}=${sessionTokenUserB}`,
      },
    });
    assert.strictEqual(resOther.status, 404);
    assert.strictEqual(mockDb._tokenStore.length, 1);

    // ユーザーA自身が削除すると 200 で削除完了。
    const resOwner = await app.request('/api/user/tokens/token-a-1', {
      method: 'DELETE',
      headers: {
        Cookie: `${AUTH_SESSION_COOKIE_NAME}=${sessionTokenUserA}`,
      },
    });
    assert.strictEqual(resOwner.status, 200);
    const body = (await resOwner.json()) as DeletePatResponse;
    assert.strictEqual(body.success, true);
    assert.strictEqual(mockDb._tokenStore.length, 0);
  });
});
