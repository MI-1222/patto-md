/**
 * PAT の認可ミドルウェアの検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { Hono } from 'hono';
import { generatePat, hashPat } from '../src/lib/auth/pat.ts';
import {
  createOptionalPatOrTurnstileMiddleware,
  requirePatScope,
} from '../src/middlewares/pat-auth.ts';
import type { AppEnv } from '../src/types.ts';
import { createMockD1Database } from './helpers/pat-mocks.ts';

describe('PAT認可ミドルウェア (`createPatAuthMiddleware` / `requirePatScope`)', () => {
  test('有効な PAT を指定した場合に認可され、コンテキスト変数へ注入されること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const mockDb = createMockD1Database([
      {
        id: 'pat-1',
        user_id: 'github:user-github-12345',
        name: 'Cursor IDE',
        token_hash: hash,
        scopes: JSON.stringify(['documents:read', 'documents:write']),
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = { ...c.env, DB: mockDb };
      await next();
    });

    app.get('/test-protected', requirePatScope('documents:read'), (c) => {
      const patUser = c.get('patUser');
      const user = c.get('user');
      return c.json({
        ok: true,
        patUser,
        user,
      });
    });

    const res = await app.request('/test-protected', {
      headers: {
        Authorization: `Bearer ${plainToken}`,
      },
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      patUser: { userId: string };
      user: { provider: string; providerUserId: string };
    };
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.patUser.userId, 'github:user-github-12345');
    assert.strictEqual(body.user.provider, 'github');
    assert.strictEqual(body.user.providerUserId, 'user-github-12345');
  });

  test('スコープ不足の PAT でアクセスした場合に 403 Forbidden が返却されること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const mockDb = createMockD1Database([
      {
        id: 'pat-read-only',
        user_id: 'github:user-github-12345',
        name: 'Read Only Token',
        token_hash: hash,
        scopes: JSON.stringify(['documents:read']),
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = { ...c.env, DB: mockDb };
      await next();
    });

    app.post('/test-write', requirePatScope('documents:write'), (c) => {
      return c.json({ ok: true });
    });

    const res = await app.request('/test-write', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${plainToken}`,
      },
    });

    assert.strictEqual(res.status, 403);
    const body = (await res.json()) as { error: { message: string } };
    assert.strictEqual(
      body.error.message,
      '操作に必要な権限(スコープ: documents:write)がありません。',
    );
  });

  test('有効期限切れの PAT でアクセスした場合に 401 が返却されること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const expiredIso = new Date('2020-01-01T00:00:00Z').toISOString();
    const mockDb = createMockD1Database([
      {
        id: 'pat-expired',
        user_id: 'github:user-github-12345',
        name: 'Expired Token',
        token_hash: hash,
        scopes: JSON.stringify(['documents:read']),
        expires_at: expiredIso,
        last_used_at: null,
        created_at: new Date('2019-12-01T00:00:00Z').toISOString(),
      },
    ]);

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = { ...c.env, DB: mockDb };
      await next();
    });

    app.get('/test-route', requirePatScope('documents:read'), (c) => {
      return c.json({ ok: true });
    });

    const res = await app.request('/test-route', {
      headers: {
        Authorization: `Bearer ${plainToken}`,
      },
    });

    assert.strictEqual(res.status, 401);
    const body = (await res.json()) as { error: { message: string } };
    assert.strictEqual(
      body.error.message,
      '無効または有効期限切れのPATトークンです。',
    );
  });

  test('`createOptionalPatOrTurnstileMiddleware` でトークン未指定時は Turnstile が実行されること。', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      };
      await next();
    });

    app.post(
      '/test-upload',
      createOptionalPatOrTurnstileMiddleware('documents:write'),
      (c) => c.json({ ok: true }),
    );

    // Turnstile ヘッダーなし時は 400 を返却。
    const resNoHeader = await app.request('/test-upload', {
      method: 'POST',
    });
    assert.strictEqual(resNoHeader.status, 400);

    // テスト用 Always Pass トークン指定時は 200 で通過。
    const resValidTurnstile = await app.request('/test-upload', {
      method: 'POST',
      headers: {
        'cf-turnstile-response': 'dummy-turnstile-token',
      },
    });
    assert.strictEqual(resValidTurnstile.status, 200);
  });

  test('last_used_at が未設定または5分以上前の場合に更新され、5分以内のアクセスでは更新がスキップされること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    // 10分前の利用履歴。
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const mockDb = createMockD1Database([
      {
        id: 'pat-throttling',
        user_id: 'github:user-github-12345',
        name: 'Throttling Test',
        token_hash: hash,
        scopes: JSON.stringify(['documents:read']),
        expires_at: null,
        last_used_at: tenMinutesAgo,
        created_at: new Date().toISOString(),
      },
    ]);

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = { ...c.env, DB: mockDb };
      await next();
    });
    app.get('/test-route', requirePatScope('documents:read'), (c) => {
      return c.json({ ok: true });
    });

    // 1回目のアクセス: 10分前なので更新が発火する。
    const res1 = await app.request('/test-route', {
      headers: { Authorization: `Bearer ${plainToken}` },
    });
    assert.strictEqual(res1.status, 200);
    assert.strictEqual(mockDb._updatedTokens.length, 1);

    // 2回目の連続アクセス: `last_used_at` は直前(5分以内)のためスキップされる。
    const res2 = await app.request('/test-route', {
      headers: { Authorization: `Bearer ${plainToken}` },
    });
    assert.strictEqual(res2.status, 200);
    assert.strictEqual(mockDb._updatedTokens.length, 1);
  });
});
