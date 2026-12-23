/**
 * 文書の認可と API における、PAT との併用の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  generateCapabilityToken,
  hashToken,
  type AuthMeResponse,
  type DocumentCommitResponse,
  type DocumentListResponse,
  type UploadSignResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createDocumentAuthMiddleware } from '../src/middlewares/auth.ts';
import { generatePat, hashPat } from '../src/lib/auth/pat.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { authRouter } from '../src/routes/auth.ts';
import { documentsRouter } from '../src/routes/documents/index.ts';
import { uploadRouter } from '../src/routes/upload.ts';
import type { AppEnv, AuthenticatedDocument } from '../src/types.ts';
import {
  TEST_JWT_SECRET,
  testUserA,
  createMockD1Database,
  createMockR2Bucket,
} from './helpers/pat-mocks.ts';

describe('ドキュメント認可・API統合 (PAT とのハイブリッド連携)', () => {
  const dummySlug = 'abcdef123456';

  test('PAT所有者が自ドキュメントの更新(modify)および削除(edit)を認可されること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const doc: AuthenticatedDocument = {
      id: dummySlug,
      title: '所有ドキュメント',
      description: null,
      content_r2_key: 'contents/test.md',
      status: 'published',
      expires_at: null,
      edit_token_hash: 'edithash123',
      modify_token_hash: 'modifyhash123',
      owner_user_id: 'user-github-12345',
      owner_provider: 'github',
      visibility: 'public',
      passcode_hash: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const mockDb = createMockD1Database(
      [
        {
          id: 'pat-owner',
          user_id: 'github:user-github-12345',
          name: 'Owner PAT',
          token_hash: hash,
          scopes: JSON.stringify([
            'documents:read',
            'documents:write',
            'documents:delete',
          ]),
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [doc],
    );

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = { ...c.env, DB: mockDb };
      await next();
    });

    app.put('/api/documents/:id', createDocumentAuthMiddleware('modify'), (c) =>
      c.json({ action: 'updated' }),
    );

    app.delete(
      '/api/documents/:id',
      createDocumentAuthMiddleware('edit'),
      (c) => c.json({ action: 'deleted' }),
    );

    // `PUT` リクエスト(要求ロール `modify`)の認可。
    const putRes = await app.request(`/api/documents/${dummySlug}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${plainToken}` },
    });
    assert.strictEqual(putRes.status, 200);

    // `DELETE` リクエストに対する `edit` ロール認可。
    const delRes = await app.request(`/api/documents/${dummySlug}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${plainToken}` },
    });
    assert.strictEqual(delRes.status, 200);
  });

  test('PAT所有者が他人のドキュメントを更新しようとした場合に 403 で遮断されること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const doc: AuthenticatedDocument = {
      id: dummySlug,
      title: '他人のドキュメント',
      description: null,
      content_r2_key: 'contents/test.md',
      status: 'published',
      expires_at: null,
      edit_token_hash: 'edithash123',
      modify_token_hash: 'modifyhash123',
      owner_user_id: 'another-user-999',
      owner_provider: 'github',
      visibility: 'public',
      passcode_hash: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const mockDb = createMockD1Database(
      [
        {
          id: 'pat-other',
          user_id: 'github:user-github-12345',
          name: 'PAT',
          token_hash: hash,
          scopes: JSON.stringify(['documents:write']),
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [doc],
    );

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = { ...c.env, DB: mockDb };
      await next();
    });

    app.put('/api/documents/:id', createDocumentAuthMiddleware('modify'), (c) =>
      c.json({ action: 'updated' }),
    );

    const putRes = await app.request(`/api/documents/${dummySlug}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${plainToken}` },
    });
    assert.strictEqual(putRes.status, 403);
  });

  test('ケイパビリティトークン(pt_edt_...)も競合することなく正常に認可されること。', async () => {
    const editToken = generateCapabilityToken('edit');
    const editTokenHash = await hashToken(editToken);

    const doc: AuthenticatedDocument = {
      id: dummySlug,
      title: '匿名ドキュメント',
      description: null,
      content_r2_key: 'contents/test.md',
      status: 'published',
      expires_at: null,
      edit_token_hash: editTokenHash,
      modify_token_hash: null,
      owner_user_id: null,
      owner_provider: null,
      visibility: 'public',
      passcode_hash: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const mockDb = createMockD1Database([], [doc]);

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = { ...c.env, DB: mockDb };
      await next();
    });

    app.delete(
      '/api/documents/:id',
      createDocumentAuthMiddleware('edit'),
      (c) => c.json({ action: 'deleted' }),
    );

    const delRes = await app.request(`/api/documents/${dummySlug}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${editToken}` },
    });
    assert.strictEqual(delRes.status, 200);
  });

  test('POST /api/upload/sign で PAT(documents:write) を付与した場合、Turnstile 検証をバイパスして署名が発行されること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const mockDb = createMockD1Database([
      {
        id: 'pat-uploader',
        user_id: 'github:user-github-12345',
        name: 'Uploader PAT',
        token_hash: hash,
        scopes: JSON.stringify(['documents:write']),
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
        CLOUDFLARE_ACCOUNT_ID: 'dummy-account',
        R2_ACCESS_KEY_ID: 'dummy-key',
        R2_SECRET_ACCESS_KEY: 'dummy-secret',
        R2_BUCKET_NAME: 'dummy-bucket',
      };
      await next();
    });
    app.route('/api/upload', uploadRouter);

    const res = await app.request('/api/upload/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${plainToken}`,
      },
      body: JSON.stringify({
        files: [{ name: 'test.md', size: 1024, type: 'text/markdown' }],
        expiration: '7days',
      }),
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as UploadSignResponse;
    assert.strictEqual(body.files.length, 1);
    assert.strictEqual(body.files[0]?.fileName, 'test.md');
  });

  // 無期限の署名は、利用者を特定できる PAT に限る。登録と同じ基準にし、登録で拒否される署名を発行しない。
  // 登録と同じく PAT を優先するため、正しいセッションの Cookie が付いていても PAT で判定する。
  for (const [userId, expectedStatus] of [
    ['github:user-github-12345', 200],
    ['broken', 403],
  ] as const) {
    test(`POST /api/upload/sign で利用者 ID が ${userId} の PAT による無期限の署名は ${expectedStatus}。`, async () => {
      const plainToken = generatePat();
      const mockDb = createMockD1Database([
        {
          id: 'pat-uploader',
          user_id: userId,
          name: 'Uploader PAT',
          token_hash: await hashPat(plainToken),
          scopes: JSON.stringify(['documents:write']),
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
          CLOUDFLARE_ACCOUNT_ID: 'dummy-account',
          R2_ACCESS_KEY_ID: 'dummy-key',
          R2_SECRET_ACCESS_KEY: 'dummy-secret',
          R2_BUCKET_NAME: 'dummy-bucket',
          JWT_SECRET: TEST_JWT_SECRET,
        };
        await next();
      });
      app.route('/api/upload', uploadRouter);
      const { token: sessionToken } = await createSessionToken(
        testUserA,
        TEST_JWT_SECRET,
      );

      const res = await app.request('/api/upload/sign', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${plainToken}`,
          Cookie: `${AUTH_SESSION_COOKIE_NAME}=${sessionToken}`,
        },
        body: JSON.stringify({
          files: [{ name: 'test.md', size: 1024, type: 'text/markdown' }],
          expiration: 'never',
        }),
      });

      assert.strictEqual(res.status, expectedStatus);
      if (expectedStatus === 200) {
        const body = (await res.json()) as UploadSignResponse;
        assert.match(body.files[0]?.r2Key ?? '', /^permanent\/uploads\//);
      }
    });
  }

  test('POST /api/documents で PAT(documents:write) を付与した場合、所有者情報が自動設定されること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const mockDb = createMockD1Database([
      {
        id: 'pat-writer',
        user_id: 'github:user-github-12345',
        name: 'Writer PAT',
        token_hash: hash,
        scopes: JSON.stringify(['documents:write']),
        expires_at: null,
        last_used_at: null,
        created_at: new Date().toISOString(),
      },
    ]);

    const mockBucket = createMockR2Bucket();

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        DB: mockDb,
        BUCKET: mockBucket as unknown as R2Bucket,
        CLOUDFLARE_ACCOUNT_ID: 'dummy-account',
        R2_ACCESS_KEY_ID: 'dummy-key',
        R2_SECRET_ACCESS_KEY: 'dummy-secret',
        R2_BUCKET_NAME: 'dummy-bucket',
      };
      await next();
    });
    app.route('/api/documents', documentsRouter);

    const res = await app.request('/api/documents', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${plainToken}`,
      },
      body: JSON.stringify({
        title: 'PAT作成ドキュメント',
        contentR2Key: 'exp-7d/uploads/uuid/content.md',
        attachments: [],
        expiration: '7days',
      }),
    });

    assert.strictEqual(res.status, 201);
    const body = (await res.json()) as DocumentCommitResponse;
    assert.strictEqual(body.title, 'PAT作成ドキュメント');
  });

  test('GET /api/documents?mine=true で PAT(documents:read) を付与した場合、ドキュメント一覧が取得できること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const mockDb = createMockD1Database([
      {
        id: 'pat-reader',
        user_id: 'github:user-github-12345',
        name: 'Reader PAT',
        token_hash: hash,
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
      };
      await next();
    });
    app.route('/api/documents', documentsRouter);

    const res = await app.request('/api/documents?mine=true', {
      headers: {
        Authorization: `Bearer ${plainToken}`,
      },
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as DocumentListResponse;
    assert.strictEqual(Array.isArray(body.items), true);
  });

  test('GET /api/documents/:id で PAT を付与して閲覧した場合、Cache-Control に private, no-cache, no-store および Vary に Authorization が設定されること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const doc: AuthenticatedDocument = {
      id: dummySlug,
      title: '公開ドキュメント',
      description: null,
      content_r2_key: 'exp-7d/content.md',
      edit_token_hash: 'edithash',
      modify_token_hash: 'modifyhash',
      visibility: 'public',
      status: 'published',
      passcode_hash: null,
      owner_user_id: 'user-github-12345',
      owner_provider: 'github',
      expires_at: new Date(Date.now() + 86400000).toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const mockDb = createMockD1Database(
      [
        {
          id: 'pat-reader',
          user_id: 'github:user-github-12345',
          name: 'Reader PAT',
          token_hash: hash,
          scopes: JSON.stringify(['documents:read']),
          expires_at: null,
          last_used_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      [doc],
    );

    const mockBucket = createMockR2Bucket();

    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        DB: mockDb,
        BUCKET: mockBucket as unknown as R2Bucket,
      };
      await next();
    });
    app.route('/api/documents', documentsRouter);

    const res = await app.request(`/api/documents/${dummySlug}`, {
      headers: {
        Authorization: `Bearer ${plainToken}`,
      },
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    assert.strictEqual(
      res.headers.get('Vary'),
      'Accept-Encoding, Authorization',
    );
  });

  test('GET /api/auth/me で PAT を付与した場合、PAT所有者のユーザー情報が返却されること。', async () => {
    const plainToken = generatePat();
    const hash = await hashPat(plainToken);

    const mockDb = createMockD1Database([
      {
        id: 'pat-auth-me',
        user_id: 'github:user-github-12345',
        name: 'GitHub PAT',
        token_hash: hash,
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
    app.route('/api/auth', authRouter);

    const res = await app.request('/api/auth/me', {
      headers: {
        Authorization: `Bearer ${plainToken}`,
      },
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as AuthMeResponse;
    assert.notStrictEqual(body.user, null);
    assert.strictEqual(body.user?.provider, 'github');
    assert.strictEqual(body.user?.providerUserId, 'user-github-12345');
    assert.strictEqual(body.user?.username, 'GitHub PAT');
    assert.deepStrictEqual(body.scopes, ['documents:read']);
    assert.strictEqual(body.tokenName, 'GitHub PAT');
  });
});
