import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, describe, mock } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  generateCapabilityToken,
  hashToken,
  TURNSTILE_TEST_SECRET_KEY_PASS,
  TURNSTILE_TOKEN_HEADER,
} from '@patto-md/shared';
import { Hono } from 'hono';
import {
  copyR2Object,
  extractExpirationPrefix,
  generateR2Key,
  getExpirationPrefix,
  isValidR2Key,
  migrateR2KeyPrefix,
  relocateR2Key,
  resolveDocumentExpectedPrefix,
} from '../src/lib/storage/r2.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { uploadRouter } from '../src/routes/upload.ts';
import { documentsRouter } from '../src/routes/documents/index.ts';
import type { AppEnv } from '../src/types.ts';

describe('R2 オブジェクトキー設計およびライフサイクルプレフィックス', () => {
  const dummyFileId = '12345678-1234-4234-8234-123456789012';
  const dummyFileName = 'diagram test.png';

  test('有効期限プリセットに応じたプレフィックスが付与されること。', () => {
    assert.strictEqual(
      generateR2Key(dummyFileId, dummyFileName, '1day'),
      `exp-1d/uploads/${dummyFileId}/diagram_test.png`,
    );
    assert.strictEqual(
      generateR2Key(dummyFileId, dummyFileName, '7days'),
      `exp-7d/uploads/${dummyFileId}/diagram_test.png`,
    );
    assert.strictEqual(
      generateR2Key(dummyFileId, dummyFileName, '30days'),
      `exp-30d/uploads/${dummyFileId}/diagram_test.png`,
    );
    assert.strictEqual(
      generateR2Key(dummyFileId, dummyFileName, 'never'),
      `permanent/uploads/${dummyFileId}/diagram_test.png`,
    );
    // デフォルト未指定時は '7days' ('exp-7d/') が適用される。
    assert.strictEqual(
      generateR2Key(dummyFileId, dummyFileName),
      `exp-7d/uploads/${dummyFileId}/diagram_test.png`,
    );
  });

  test('有効期限プレフィックスマッピングの取得が正当であること。', () => {
    assert.strictEqual(getExpirationPrefix('1day'), 'exp-1d/');
    assert.strictEqual(getExpirationPrefix('7days'), 'exp-7d/');
    assert.strictEqual(getExpirationPrefix('30days'), 'exp-30d/');
    assert.strictEqual(getExpirationPrefix('never'), 'permanent/');
  });

  test('R2オブジェクトキーからプレフィックスを抽出できること。', () => {
    assert.strictEqual(
      extractExpirationPrefix('exp-1d/uploads/abc/img.png'),
      'exp-1d/',
    );
    assert.strictEqual(
      extractExpirationPrefix('exp-7d/uploads/abc/img.png'),
      'exp-7d/',
    );
    assert.strictEqual(
      extractExpirationPrefix('exp-30d/uploads/abc/img.png'),
      'exp-30d/',
    );
    assert.strictEqual(
      extractExpirationPrefix('permanent/uploads/abc/img.png'),
      'permanent/',
    );
    assert.strictEqual(
      extractExpirationPrefix('temp/uploads/abc/img.png'),
      null,
    );
    assert.strictEqual(extractExpirationPrefix('uploads/abc/img.png'), null);
  });

  test('プレフィックスの付け替えが正常に動作すること。', () => {
    assert.strictEqual(
      migrateR2KeyPrefix('exp-7d/uploads/abc/img.png', 'exp-30d/'),
      'exp-30d/uploads/abc/img.png',
    );
    assert.strictEqual(
      migrateR2KeyPrefix('temp/uploads/abc/img.png', 'exp-7d/'),
      'exp-7d/uploads/abc/img.png',
    );
    assert.strictEqual(
      migrateR2KeyPrefix('exp-1d/uploads/abc/img.png', 'permanent/'),
      'permanent/uploads/abc/img.png',
    );
  });

  test('`isValidR2Key` が新旧プレフィックスを許容し、不正キーを拒絶すること。', () => {
    // 正当なキー形式。
    assert.strictEqual(isValidR2Key('exp-1d/uploads/abc/file.md'), true);
    assert.strictEqual(isValidR2Key('exp-7d/uploads/abc/image.png'), true);
    assert.strictEqual(isValidR2Key('exp-30d/uploads/abc/image.webp'), true);
    assert.strictEqual(isValidR2Key('permanent/uploads/abc/file.md'), true);
    assert.strictEqual(isValidR2Key('temp/uploads/abc/file.md'), true);
    assert.strictEqual(isValidR2Key('exp-7d/temp/uploads/abc/file.md'), true);

    // パストラバーサルおよび危険文字の拒絶。
    assert.strictEqual(isValidR2Key('../exp-7d/uploads/abc/file.md'), false);
    assert.strictEqual(isValidR2Key('exp-7d/uploads/../file.md'), false);
    assert.strictEqual(isValidR2Key('/exp-7d/uploads/abc/file.md'), false);
    assert.strictEqual(isValidR2Key('exp-7d\\uploads\\abc\\file.md'), false);

    // 未許可プレフィックスの拒絶。
    assert.strictEqual(isValidR2Key('other/uploads/abc/file.md'), false);
    assert.strictEqual(isValidR2Key('exp-99d/uploads/abc/file.md'), false);
    assert.strictEqual(isValidR2Key('uploads/abc/file.md'), false);

    // 空文字や不正な型。
    assert.strictEqual(isValidR2Key(''), false);
    assert.strictEqual(isValidR2Key(null as unknown as string), false);
    assert.strictEqual(isValidR2Key(undefined as unknown as string), false);
  });

  test('`copyR2Object` はコピー元を残し、欠落は false を返すこと。', async () => {
    const r2Store = new Map<
      string,
      { body: string; headers?: Record<string, string> }
    >();
    r2Store.set('exp-7d/uploads/doc/content.md', {
      body: '# Hello Markdown',
      headers: { 'content-type': 'text/markdown' },
    });

    const mockBucket = {
      get: async (key: string) => {
        const item = r2Store.get(key);
        if (!item) return null;
        return {
          body: item.body,
          httpMetadata: { contentType: item.headers?.['content-type'] },
          customMetadata: {},
        };
      },
      put: async (key: string, body: unknown, options?: unknown) => {
        r2Store.set(key, {
          body: body as string,
          headers: {
            'content-type':
              (options as { httpMetadata?: { contentType?: string } })
                ?.httpMetadata?.contentType || '',
          },
        });
      },
      delete: async (key: string) => {
        r2Store.delete(key);
      },
    } as unknown as R2Bucket;

    // 別キーへのコピー。コピー元は残る。
    assert.strictEqual(
      await copyR2Object(
        mockBucket,
        'exp-7d/uploads/doc/content.md',
        'exp-30d/uploads/doc/content.md',
      ),
      true,
    );

    assert.strictEqual(r2Store.has('exp-7d/uploads/doc/content.md'), true);
    assert.strictEqual(
      r2Store.get('exp-30d/uploads/doc/content.md')?.body,
      '# Hello Markdown',
    );

    // 同一キーへの PUT (起算日の更新)。
    await copyR2Object(
      mockBucket,
      'exp-30d/uploads/doc/content.md',
      'exp-30d/uploads/doc/content.md',
    );
    assert.strictEqual(r2Store.has('exp-30d/uploads/doc/content.md'), true);

    // コピー元の欠落。
    assert.strictEqual(
      await copyR2Object(
        mockBucket,
        'exp-7d/uploads/doc/missing.md',
        'exp-30d/uploads/doc/missing.md',
      ),
      false,
    );
    assert.strictEqual(r2Store.has('exp-30d/uploads/doc/missing.md'), false);
  });
});

describe('relocateR2Key (再公開の移動先)', () => {
  const newKeyPattern = /^exp-30d\/uploads\/[0-9a-f-]{36}\/a\.png$/;

  test('プレフィックスが同じ場合は、キーを保つ。', () => {
    const key = 'exp-30d/uploads/uuid/a.png';
    assert.strictEqual(relocateR2Key(key, 'exp-30d/'), key);
  });

  test('プレフィックスが変わる場合は、呼び出しごとに新しいキーにする。', () => {
    for (const key of [
      'exp-7d/uploads/uuid/a.png',
      'temp/uploads/uuid/a.png',
    ]) {
      const first = relocateR2Key(key, 'exp-30d/');
      const second = relocateR2Key(key, 'exp-30d/');
      assert.match(first, newKeyPattern);
      assert.match(second, newKeyPattern);
      assert.notStrictEqual(first, second);
      assert.strictEqual(isValidR2Key(first), true);
    }
  });
});

/** 保存先から、指定のプレフィックスとファイル名を持つキーを 1 件取り出す。 */
function findRelocatedKey(
  store: Map<string, unknown>,
  prefix: string,
  fileName: string,
): string {
  const pattern = new RegExp(`^${prefix}uploads/[0-9a-f-]{36}/${fileName}$`);
  const found = [...store.keys()].filter((key) => pattern.test(key));
  assert.strictEqual(found.length, 1, `${prefix}${fileName}`);
  return found[0];
}

describe('POST /api/upload/sign (有効期限プレフィックス連動)', () => {
  const dummyEnv: Partial<AppEnv['Bindings']> = {
    CLOUDFLARE_ACCOUNT_ID: 'test-account-id',
    R2_ACCESS_KEY_ID: 'test-access-key-id',
    R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
    R2_BUCKET_NAME: 'patto-md-r2',
    TURNSTILE_SECRET_KEY: TURNSTILE_TEST_SECRET_KEY_PASS,
    JWT_SECRET: 'test-jwt-secret',
  };

  /** テスト用 Hono アプリケーションを構築する。 */
  function buildUploadTestApp() {
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.env = {
        ...c.env,
        ...dummyEnv,
      } as AppEnv['Bindings'];
      await next();
    });
    app.route('/api/upload', uploadRouter);
    return app;
  }

  test('有効期限未指定時は既定の 7days (exp-7d/) プレフィックスで署名が発行されること。', async () => {
    const app = buildUploadTestApp();
    const res = await app.request('http://localhost/api/upload/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [TURNSTILE_TOKEN_HEADER]: 'dummy-token',
      },
      body: JSON.stringify({
        files: [
          {
            name: 'sample.png',
            size: 1024,
            type: 'image/png',
          },
        ],
      }),
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as {
      files: Array<{ r2Key: string; uploadUrl: string }>;
    };
    assert.strictEqual(body.files.length, 1);
    assert.match(body.files[0].r2Key, /^exp-7d\/uploads\/[^/]+\/sample\.png$/);
  });

  test('有効期限 `1day` 指定時は `exp-1d/` プレフィックスで署名が発行されること。', async () => {
    const app = buildUploadTestApp();
    const res = await app.request('http://localhost/api/upload/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [TURNSTILE_TOKEN_HEADER]: 'dummy-token',
      },
      body: JSON.stringify({
        expiration: '1day',
        files: [
          {
            name: 'doc.md',
            size: 512,
            type: 'text/markdown',
          },
        ],
      }),
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as { files: Array<{ r2Key: string }> };
    assert.match(body.files[0].r2Key, /^exp-1d\/uploads\/[^/]+\/doc\.md$/);
  });

  test('有効期限 `30days` 指定時は `exp-30d/` プレフィックスで署名が発行されること。', async () => {
    const app = buildUploadTestApp();
    const res = await app.request('http://localhost/api/upload/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [TURNSTILE_TOKEN_HEADER]: 'dummy-token',
      },
      body: JSON.stringify({
        expiration: '30days',
        files: [
          {
            name: 'photo.webp',
            size: 2048,
            type: 'image/webp',
          },
        ],
      }),
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as { files: Array<{ r2Key: string }> };
    assert.match(body.files[0].r2Key, /^exp-30d\/uploads\/[^/]+\/photo\.webp$/);
  });

  test('有効期限 `never` 指定時は `permanent/` プレフィックスで署名が発行されること。', async () => {
    const app = buildUploadTestApp();
    // 無期限の署名はログインした利用者に限るため、セッションを付ける。
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: 'owner',
        username: 'owner',
        avatarUrl: null,
      },
      'test-jwt-secret',
    );
    const res = await app.request('http://localhost/api/upload/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [TURNSTILE_TOKEN_HEADER]: 'dummy-token',
        Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}`,
      },
      body: JSON.stringify({
        expiration: 'never',
        files: [
          {
            name: 'archive.md',
            size: 1024,
            type: 'text/markdown',
          },
        ],
      }),
    });

    assert.strictEqual(res.status, 200);
    const body = (await res.json()) as { files: Array<{ r2Key: string }> };
    assert.match(
      body.files[0].r2Key,
      /^permanent\/uploads\/[^/]+\/archive\.md$/,
    );
  });

  test('不正な有効期限プリセットを指定した場合は 400 Bad Request となること。', async () => {
    const app = buildUploadTestApp();
    const res = await app.request('http://localhost/api/upload/sign', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [TURNSTILE_TOKEN_HEADER]: 'dummy-token',
      },
      body: JSON.stringify({
        expiration: '99days',
        files: [
          {
            name: 'sample.png',
            size: 1024,
            type: 'image/png',
          },
        ],
      }),
    });

    assert.strictEqual(res.status, 400);
  });
});

describe('POST /api/documents (有効期限プレフィックス整合性バリデーション)', () => {
  let ipCounter = 1;
  /** レートリミット回避のため、リクエストごとに異なる IP アドレスを発行する。 */
  const nextIp = () => `198.51.100.${ipCounter++}`;

  /** ドキュメント検証用のテストアプリケーションを構築する。 */
  function buildDocumentsTestApp() {
    const mockDb = {
      prepare: (query: string) => ({
        bind: (...args: unknown[]) => ({ query, args }),
      }),
      batch: async () => [],
    };

    const mockBucket = {
      head: async (key: string) => ({
        size: 1024,
        httpMetadata: {
          contentType: key.endsWith('.md') ? 'text/markdown' : 'image/png',
        },
      }),
    };

    const app = new Hono<AppEnv>();
    app.route('/api/documents', documentsRouter);

    return {
      app,
      env: {
        DB: mockDb as unknown as D1Database,
        BUCKET: mockBucket as unknown as R2Bucket,
      },
    };
  }

  test('ドキュメントの有効期限と本文プレフィックスが一致している場合は 201 Created となること。', async () => {
    const { app, env } = buildDocumentsTestApp();
    const res = await app.request(
      '/api/documents',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': nextIp(),
        },
        body: JSON.stringify({
          title: 'テストドキュメント',
          contentR2Key: 'exp-7d/uploads/uuid-1/content.md',
          attachments: [
            {
              id: '550e8400-e29b-41d4-a716-446655440000',
              fileName: 'diagram.png',
              fileSize: 1024,
              mimeType: 'image/png',
              r2Key: 'exp-7d/uploads/uuid-2/diagram.png',
            },
          ],
          expiration: '7days',
        }),
      },
      env,
    );

    assert.strictEqual(res.status, 201);
  });

  test('旧形式の `temp/uploads/` プレフィックスも後方互換で 201 Created となること。', async () => {
    const { app, env } = buildDocumentsTestApp();
    const res = await app.request(
      '/api/documents',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': nextIp(),
        },
        body: JSON.stringify({
          title: '旧形式ドキュメント',
          contentR2Key: 'temp/uploads/uuid-1/content.md',
          attachments: [],
          expiration: '7days',
        }),
      },
      env,
    );

    assert.strictEqual(res.status, 201);
  });

  test('本文のプレフィックスが有効期限と不一致の場合は 400 Bad Request となること。', async () => {
    const { app, env } = buildDocumentsTestApp();
    const res = await app.request(
      '/api/documents',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': nextIp(),
        },
        body: JSON.stringify({
          title: '不一致ドキュメント',
          contentR2Key: 'exp-30d/uploads/uuid-1/content.md', // '30days' であるが 'expiration' は '7days'。
          attachments: [],
          expiration: '7days',
        }),
      },
      env,
    );

    assert.strictEqual(res.status, 400);
    const body = (await res.json()) as { error: { message: string } };
    assert.match(
      body.error.message,
      /本文ストレージキーが、ドキュメントの有効期限のプレフィックスと一致しません/,
    );
  });

  test('添付ファイルのプレフィックスが有効期限と不一致の場合は 400 Bad Request となること。', async () => {
    const { app, env } = buildDocumentsTestApp();
    const res = await app.request(
      '/api/documents',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': nextIp(),
        },
        body: JSON.stringify({
          title: '添付不一致ドキュメント',
          contentR2Key: 'exp-7d/uploads/uuid-1/content.md',
          attachments: [
            {
              id: '550e8400-e29b-41d4-a716-446655440000',
              fileName: 'diagram.png',
              fileSize: 1024,
              mimeType: 'image/png',
              r2Key: 'exp-1d/uploads/uuid-2/diagram.png', // '1day' であるが 'expiration' は '7days'。
            },
          ],
          expiration: '7days',
        }),
      },
      env,
    );

    assert.strictEqual(res.status, 400);
    const body = (await res.json()) as { error: { message: string } };
    assert.match(
      body.error.message,
      /ストレージキーが有効期限プレフィックスと一致しません/,
    );
  });
});

describe('POST /api/documents/:id/renew (Markdown本文内画像URL置換およびキー移行)', () => {
  test('Renew 時に添付ファイルプレフィックスが変更された際、Markdown本文内の画像URLが一括置換されて保存されること。', async () => {
    const slug = 'AbCdEf123456';
    const rawEditToken = generateCapabilityToken('edit');
    const editTokenHash = await hashToken(rawEditToken);

    const oldContentKey = 'exp-7d/uploads/uuid-doc/content.md';
    const oldImageKey = 'exp-7d/uploads/uuid-img/diagram.png';
    const initialMarkdown = `# 仕様書\n\n![図面](/api/assets/${oldImageKey})\n\n詳細は上記参照。`;

    // R2 メモリストア。
    const r2Store = new Map<string, { body: string; contentType?: string }>();
    r2Store.set(oldContentKey, {
      body: initialMarkdown,
      contentType: 'text/markdown; charset=utf-8',
    });
    r2Store.set(oldImageKey, {
      body: 'fake-png-binary-data',
      contentType: 'image/png',
    });

    const mockBucket = {
      head: async (key: string) => {
        const item = r2Store.get(key);
        if (!item) return null;
        return { key, size: item.body.length };
      },
      get: async (key: string) => {
        const item = r2Store.get(key);
        if (!item) return null;
        return {
          body: item.body,
          text: async () => item.body,
          httpMetadata: { contentType: item.contentType },
          customMetadata: {},
        };
      },
      put: async (key: string, body: unknown, options?: unknown) => {
        r2Store.set(key, {
          body: body as string,
          contentType:
            (options as { httpMetadata?: { contentType?: string } })
              ?.httpMetadata?.contentType || '',
        });
      },
      delete: async (key: string) => {
        r2Store.delete(key);
      },
    };

    const docRecord = {
      id: slug,
      title: 'テストドキュメント',
      description: '説明文',
      content_r2_key: oldContentKey,
      status: 'published',
      expires_at: '2026-10-01T00:00:00.000Z',
      edit_token_hash: editTokenHash,
      modify_token_hash: null,
      owner_user_id: null,
      owner_provider: null,
      visibility: 'public',
      passcode_hash: null,
      created_at: '2026-09-24T00:00:00.000Z',
      updated_at: '2026-09-24T00:00:00.000Z',
    };

    const attachmentRecords = [
      {
        id: 'att-uuid-1',
        document_id: slug,
        file_name: 'diagram.png',
        file_size: 1024,
        mime_type: 'image/png',
        r2_key: oldImageKey,
      },
    ];

    const mockDb = {
      prepare: (query: string) => ({
        bind: (..._args: unknown[]) => ({
          first: async () => {
            if (query.includes('FROM documents')) {
              return docRecord;
            }
            return null;
          },
          all: async () => {
            if (
              query.startsWith('SELECT id, r2_key, file_size FROM attachments')
            ) {
              return { results: attachmentRecords };
            }
            return { results: [] };
          },
          run: async () => ({ success: true }),
        }),
      }),
      batch: async (_statements: unknown[]) => {
        // バッチ実行のシミュレーション。
        return [];
      },
    };

    const app = new Hono<AppEnv>();
    app.route('/api/documents', documentsRouter);

    // '7days' から '30days' ('exp-30d/') への延長を実行。
    const res = await app.request(
      `/api/documents/${slug}/renew`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rawEditToken}`,
        },
        body: JSON.stringify({
          expiration: '30days',
        }),
      },
      {
        DB: mockDb as unknown as D1Database,
        BUCKET: mockBucket as unknown as R2Bucket,
      },
    );

    assert.strictEqual(res.status, 200);

    const expectedNewContentKey = findRelocatedKey(
      r2Store,
      'exp-30d/',
      'content.md',
    );
    const expectedNewImageKey = findRelocatedKey(
      r2Store,
      'exp-30d/',
      'diagram.png',
    );

    // 1. 新しい本文キーが存在し、旧本文キーが削除されている。
    assert.strictEqual(r2Store.has(oldContentKey), false);

    // 2. 新しい画像キーが存在し、旧画像キーが削除されている。
    assert.strictEqual(r2Store.has(oldImageKey), false);

    // 3. Markdown 本文内の画像 URL が新プレフィックスへ一括置換されている。
    const savedMarkdown = r2Store.get(expectedNewContentKey)?.body;
    assert.ok(savedMarkdown);
    assert.strictEqual(
      savedMarkdown.includes(`/api/assets/${expectedNewImageKey}`),
      true,
    );
    assert.strictEqual(
      savedMarkdown.includes(`/api/assets/${oldImageKey}`),
      false,
    );
  });

  test('POST /api/documents/:id/renew で複数の添付ファイルが存在する場合に並列でR2移行とURL置換が完了すること。', async () => {
    const slug = 'RenwMulti123';
    const oldContentKey = 'exp-1d/uploads/doc-multi/content.md';
    const oldImageKey1 = 'exp-1d/uploads/img-1/chart1.png';
    const oldImageKey2 = 'exp-1d/uploads/img-2/chart2.png';

    const originalMarkdown = `# 複数画像ドキュメント
画像1: ![図1](/api/assets/${oldImageKey1})
画像2: ![図2](/api/assets/${oldImageKey2})
`;

    const r2Store = new Map<string, { body: string; contentType: string }>();
    r2Store.set(oldContentKey, {
      body: originalMarkdown,
      contentType: 'text/markdown; charset=utf-8',
    });
    r2Store.set(oldImageKey1, {
      body: 'fake-png-1',
      contentType: 'image/png',
    });
    r2Store.set(oldImageKey2, {
      body: 'fake-png-2',
      contentType: 'image/png',
    });

    const mockBucket = {
      get: async (key: string) => {
        const item = r2Store.get(key);
        if (!item) return null;
        return {
          text: async () => item.body,
          body: item.body,
          httpMetadata: { contentType: item.contentType },
          customMetadata: {},
        };
      },
      put: async (
        key: string,
        value: unknown,
        options?: { httpMetadata?: { contentType?: string } },
      ) => {
        let bodyStr = '';
        if (typeof value === 'string') {
          bodyStr = value;
        } else if (value instanceof Uint8Array) {
          bodyStr = new TextDecoder().decode(value);
        } else {
          bodyStr = String(value);
        }
        r2Store.set(key, {
          body: bodyStr,
          contentType:
            options?.httpMetadata?.contentType ?? 'application/octet-stream',
        });
        return {};
      },
      delete: async (key: string) => {
        r2Store.delete(key);
      },
    };

    const rawEditToken = generateCapabilityToken('edit');
    const editTokenHash = await hashToken(rawEditToken);

    const docRecord = {
      id: slug,
      title: '複数画像ドキュメント',
      status: 'published',
      expires_at: '2026-11-01T00:00:00.000Z',
      content_r2_key: oldContentKey,
      edit_token_hash: editTokenHash,
      modify_token_hash: null,
      passcode_hash: null,
      owner_user_id: null,
      owner_provider: null,
    };

    const attachmentRecords = [
      {
        id: 'att-1',
        document_id: slug,
        file_name: 'chart1.png',
        file_size: 1024,
        mime_type: 'image/png',
        r2_key: oldImageKey1,
      },
      {
        id: 'att-2',
        document_id: slug,
        file_name: 'chart2.png',
        file_size: 2048,
        mime_type: 'image/png',
        r2_key: oldImageKey2,
      },
    ];

    const mockDb = {
      prepare: (query: string) => ({
        bind: (..._args: unknown[]) => ({
          first: async () => {
            if (query.includes('FROM documents')) {
              return docRecord;
            }
            return null;
          },
          all: async () => {
            if (
              query.startsWith('SELECT id, r2_key, file_size FROM attachments')
            ) {
              return { results: attachmentRecords };
            }
            return { results: [] };
          },
          run: async () => ({ success: true }),
        }),
      }),
      batch: async (_statements: unknown[]) => [],
    };

    const app = new Hono<AppEnv>();
    app.route('/api/documents', documentsRouter);

    const res = await app.request(
      `/api/documents/${slug}/renew`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${rawEditToken}`,
        },
        body: JSON.stringify({
          expiration: '7days',
        }),
      },
      {
        DB: mockDb as unknown as D1Database,
        BUCKET: mockBucket as unknown as R2Bucket,
      },
    );

    assert.strictEqual(res.status, 200);

    const expectedNewContentKey = findRelocatedKey(
      r2Store,
      'exp-7d/',
      'content.md',
    );
    const expectedNewImageKey1 = findRelocatedKey(
      r2Store,
      'exp-7d/',
      'chart1.png',
    );
    const expectedNewImageKey2 = findRelocatedKey(
      r2Store,
      'exp-7d/',
      'chart2.png',
    );

    // 全ての新キーが存在し、旧キーが削除されている。
    assert.strictEqual(r2Store.has(oldContentKey), false);
    assert.strictEqual(r2Store.has(oldImageKey1), false);
    assert.strictEqual(r2Store.has(oldImageKey2), false);

    // 本文内の全画像パスが置換されている。
    const savedMarkdown = r2Store.get(expectedNewContentKey)?.body;
    assert.ok(savedMarkdown);
    assert.strictEqual(
      savedMarkdown.includes(`/api/assets/${expectedNewImageKey1}`),
      true,
    );
    assert.strictEqual(
      savedMarkdown.includes(`/api/assets/${expectedNewImageKey2}`),
      true,
    );
    assert.strictEqual(
      savedMarkdown.includes(`/api/assets/${oldImageKey1}`),
      false,
    );
    assert.strictEqual(
      savedMarkdown.includes(`/api/assets/${oldImageKey2}`),
      false,
    );
  });
});

describe('resolveDocumentExpectedPrefix (失効プレフィックス解決処理)', () => {
  test('本文キーに新プレフィックスが含まれる場合はそれを優先すること。', () => {
    assert.strictEqual(
      resolveDocumentExpectedPrefix({
        content_r2_key: 'exp-1d/uploads/abc/content.md',
        expires_at: '2026-11-01T00:00:00.000Z',
      }),
      'exp-1d/',
    );
    assert.strictEqual(
      resolveDocumentExpectedPrefix({
        content_r2_key: 'exp-30d/uploads/abc/content.md',
        expires_at: null,
      }),
      'exp-30d/',
    );
  });

  test('移行前キー(temp/uploads/)かつ無期限(expires_at === null)の場合は permanent/ を返却すること。', () => {
    assert.strictEqual(
      resolveDocumentExpectedPrefix({
        content_r2_key: 'temp/uploads/abc/content.md',
        expires_at: null,
      }),
      'permanent/',
    );
  });

  test('移行前キー(temp/uploads/)のドキュメント有効期限日時から正確なプレフィックスを推測すること。', () => {
    const createdAt = '2026-10-01T00:00:00.000Z';

    // 24時間後 (1day)
    assert.strictEqual(
      resolveDocumentExpectedPrefix({
        content_r2_key: 'temp/uploads/abc/content.md',
        expires_at: '2026-10-02T00:00:00.000Z',
        created_at: createdAt,
      }),
      'exp-1d/',
    );

    // 7日後 (7days)
    assert.strictEqual(
      resolveDocumentExpectedPrefix({
        content_r2_key: 'temp/uploads/abc/content.md',
        expires_at: '2026-10-08T00:00:00.000Z',
        created_at: createdAt,
      }),
      'exp-7d/',
    );

    // 30日後 (30days)
    assert.strictEqual(
      resolveDocumentExpectedPrefix({
        content_r2_key: 'temp/uploads/abc/content.md',
        expires_at: '2026-10-31T00:00:00.000Z',
        created_at: createdAt,
      }),
      'exp-30d/',
    );
  });
});

describe('PUT /api/documents/:id (移行前旧プレフィックスドキュメントの更新フォールバック検証)', () => {
  // 固定データの有効期限 (2026-10-08) の手前に時刻を固定し、期限切れの判定が実行日に依存しないようにする。
  beforeEach(() => {
    mock.timers.enable({
      apis: ['Date'],
      now: new Date('2026-10-05T00:00:00.000Z'),
    });
  });

  afterEach(() => {
    mock.timers.reset();
  });

  let ipCounter = 100;
  const nextIp = () => `198.51.100.${ipCounter++}`;

  async function buildPutTestApp() {
    const slug = 'XyZ123456789';
    const rawModifyToken = generateCapabilityToken('modify');
    const modifyTokenHash = await hashToken(rawModifyToken);

    // 移行前の旧形式キー(temp/uploads/)で作成された7日間ドキュメント。
    const docRecord = {
      id: slug,
      title: '旧形式ドキュメント',
      description: '説明',
      content_r2_key: 'temp/uploads/old-doc/content.md',
      status: 'published',
      expires_at: '2026-10-08T00:00:00.000Z',
      created_at: '2026-10-01T00:00:00.000Z',
      updated_at: '2026-10-01T00:00:00.000Z',
      edit_token_hash: null,
      modify_token_hash: modifyTokenHash,
      owner_user_id: null,
      owner_provider: null,
      visibility: 'public',
      passcode_hash: null,
    };

    const mockDb = {
      prepare: (query: string) => ({
        bind: (..._args: unknown[]) => ({
          first: async () => {
            if (query.includes('FROM documents')) {
              return docRecord;
            }
            return null;
          },
          run: async () => ({ success: true }),
        }),
      }),
      batch: async () => [],
    };

    const mockBucket = {
      head: async (key: string) => ({
        size: 1024,
        httpMetadata: {
          contentType: key.endsWith('.md') ? 'text/markdown' : 'image/png',
        },
      }),
      get: async () => null,
    };

    const app = new Hono<AppEnv>();
    app.route('/api/documents', documentsRouter);

    return {
      app,
      slug,
      modifyToken: rawModifyToken,
      env: {
        DB: mockDb as unknown as D1Database,
        BUCKET: mockBucket as unknown as R2Bucket,
      },
    };
  }

  test('旧プレフィックスドキュメントに対し、推定された新プレフィックス(exp-7d/)のキーで更新できること。', async () => {
    const { app, slug, modifyToken, env } = await buildPutTestApp();

    const res = await app.request(
      `/api/documents/${slug}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${modifyToken}`,
          'cf-connecting-ip': nextIp(),
        },
        body: JSON.stringify({
          title: '更新後タイトル',
          contentR2Key: 'exp-7d/uploads/new-doc/content.md',
          attachments: [
            {
              id: '550e8400-e29b-41d4-a716-446655440000',
              fileName: 'img.png',
              fileSize: 1024,
              mimeType: 'image/png',
              r2Key: 'exp-7d/uploads/new-img/img.png',
            },
          ],
        }),
      },
      env,
    );

    assert.strictEqual(res.status, 200);
  });

  test('旧プレフィックスドキュメントに対し、旧キー形式(temp/uploads/)を維持した更新も後方互換で成功すること。', async () => {
    const { app, slug, modifyToken, env } = await buildPutTestApp();

    const res = await app.request(
      `/api/documents/${slug}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${modifyToken}`,
          'cf-connecting-ip': nextIp(),
        },
        body: JSON.stringify({
          title: '更新後タイトル(旧キー維持)',
          contentR2Key: 'temp/uploads/old-doc/content.md',
          attachments: [],
        }),
      },
      env,
    );

    assert.strictEqual(res.status, 200);
  });

  test('旧プレフィックスドキュメントに対し、推定プレフィックスと不一致なキー(exp-30d/)での更新は 400 Bad Request となること。', async () => {
    const { app, slug, modifyToken, env } = await buildPutTestApp();

    const res = await app.request(
      `/api/documents/${slug}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${modifyToken}`,
          'cf-connecting-ip': nextIp(),
        },
        body: JSON.stringify({
          title: '不一致更新',
          contentR2Key: 'exp-30d/uploads/new-doc/content.md', // 推定プレフィックスは exp-7d/ なので不一致
          attachments: [],
        }),
      },
      env,
    );

    assert.strictEqual(res.status, 400);
    const body = (await res.json()) as { error: { message: string } };
    assert.match(
      body.error.message,
      /本文ストレージキーが、ドキュメントの有効期限のプレフィックスと一致しません/,
    );
  });
});
