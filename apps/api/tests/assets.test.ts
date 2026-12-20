/**
 * アセット配信の検査。
 *
 * 配信できるのは、公開中で期限内の文書に登録された添付だけである。
 * 応答ヘッダーは、保存された型を信用せず、許可リストの型から組み立て直す。
 */

import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test, { afterEach, describe, mock } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
} from '@patto-md/shared';
import { hashPasscode } from '../src/lib/auth/passcode.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import {
  buildFolderPasscodeSetCookieHeader,
  createViewToken,
  getFolderViewSubject,
  resolveViewTokenSecret,
} from '../src/lib/auth/view-token.ts';
import { SERVABLE_ASSET_SQL } from '../src/lib/documents/asset-access.ts';
import { calculateAssetCacheControl } from '../src/lib/http/cache.ts';
import app from '../src/index.ts';
import type { AppBindings } from '../src/types.ts';
import { insertTopLevelFolder } from './helpers/folder-rows.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 配信対象の R2 キーの例。 */
const ASSET_KEY = 'exp-7d/uploads/uuid-1/file';

/** 本文の R2 キーの例。 */
const CONTENT_KEY = 'exp-7d/uploads/uuid-1/content.md';

/** アセット配信の応答に要求する CSP。 */
const ASSET_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** 期限が無い文書の添付に要求するキャッシュ指定。 */
const ASSET_CACHE_CONTROL = 'public, max-age=300';

/** 文書の状態と期限の指定。 */
interface SeedDocument {
  /** 文書の ID。 */
  id?: string;
  /** 文書の状態。 */
  status?: 'published' | 'suspended' | 'deleted';
  /** 有効期限 (ISO 8601)。無期限は `null`。 */
  expiresAt?: string | null;
  /** 登録する添付のキー。 */
  attachmentKeys?: string[];
  /** 本文のキー。 */
  contentKey?: string;
  /** 所属するフォルダの ID。 */
  folderId?: string;
  /** 文書の公開範囲。省くと公開。 */
  visibility?: 'public' | 'unlisted' | 'protected';
  /** 文書の OGP 画像のキー。 */
  ogpImageKey?: string;
}

/** テスト用の D1 と R2 を持つ環境。 */
interface TestEnv {
  /** API に渡すバインディング。 */
  env: AppBindings;
  /** 全マイグレーションを適用した SQLite。 */
  sqlite: DatabaseSync;
  /** R2 の取得を呼んだキー。 */
  bucketReads: string[];
  /** 文書と添付を登録する。 */
  seed: (document: SeedDocument) => void;
  /** D1 に発行した問い合わせの文。登録の後に空にして、要求の分だけを数える。 */
  queries: string[];
}

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、メモリ上の R2 とともに返す。
 *
 * @param storedType - R2 に保存されたオブジェクトの `Content-Type`。
 * @param options.failDb - `true` の場合、D1 の参照を失敗させる。
 */
function createTestEnv(
  storedType: string | undefined,
  options: { failDb?: boolean } = {},
): TestEnv {
  const queries: string[] = [];
  const { db, sqlite } = createSqliteD1({
    onQuery: (query, _params, method) => {
      queries.push(query);
      if (options.failDb && method === 'first') {
        throw new Error('D1 の参照に失敗。');
      }
    },
  });

  const bucketReads: string[] = [];

  const env = {
    DB: db,
    JWT_SECRET: 'test-jwt-secret',
    BUCKET: {
      get: async (key: string) => {
        bucketReads.push(key);
        return {
          body: 'content',
          httpMetadata: { contentType: storedType },
          httpEtag: '"etag-1"',
        };
      },
    },
  } as unknown as AppBindings;

  let documentNumber = 0;
  const seed = (document: SeedDocument) => {
    documentNumber += 1;
    const id = document.id ?? `doc-${documentNumber}`;
    sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, expires_at, folder_id, visibility, ogp_image_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        'title',
        document.contentKey ?? CONTENT_KEY,
        document.status ?? 'published',
        document.expiresAt ?? null,
        document.folderId ?? null,
        document.visibility ?? 'public',
        document.ogpImageKey ?? null,
      );
    for (const [index, key] of (document.attachmentKeys ?? []).entries()) {
      sqlite
        .prepare(
          `INSERT INTO attachments (id, document_id, file_name, file_size, mime_type, r2_key)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(`${id}-att-${index}`, id, 'file', 1, 'image/png', key);
    }
  };

  return { env, sqlite, bucketReads, seed, queries };
}

/** 指定の `Content-Type` で保存された、公開中の文書の添付を取得する。 */
async function fetchAsset(storedType: string | undefined): Promise<Response> {
  const { env, seed } = createTestEnv(storedType);
  seed({ attachmentKeys: [ASSET_KEY] });
  return app.request(`/api/assets/${ASSET_KEY}`, {}, env);
}

describe('アセット配信の応答ヘッダー', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  test('許可外の型は、実行されない添付ファイルとして配信すること。', async () => {
    const res = await fetchAsset('text/html');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(
      res.headers.get('Content-Type'),
      'application/octet-stream',
    );
    assert.strictEqual(res.headers.get('Content-Disposition'), 'attachment');
    assert.strictEqual(res.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.strictEqual(res.headers.get('Content-Security-Policy'), ASSET_CSP);
  });

  test('型の指定が無いか紛らわしい場合も、添付ファイルとして配信すること。', async () => {
    for (const storedType of [
      undefined,
      'application/xhtml+xml',
      'image/png, text/html',
    ]) {
      const res = await fetchAsset(storedType);

      assert.strictEqual(
        res.headers.get('Content-Type'),
        'application/octet-stream',
        String(storedType),
      );
      assert.strictEqual(res.headers.get('Content-Disposition'), 'attachment');
    }
  });

  test('許可した型は、組み立て直した値でインライン表示すること。', async () => {
    for (const [storedType, expected] of [
      ['image/png', 'image/png'],
      ['IMAGE/JPEG', 'image/jpeg'],
      ['image/svg+xml', 'image/svg+xml'],
      ['image/png; x=",text/html', 'image/png'],
      ['text/markdown', 'text/markdown; charset=utf-8'],
      ['text/plain; charset=shift_jis', 'text/plain; charset=utf-8'],
    ] as const) {
      const res = await fetchAsset(storedType);

      assert.strictEqual(res.headers.get('Content-Type'), expected, storedType);
      assert.strictEqual(res.headers.get('Content-Disposition'), null);
      assert.strictEqual(res.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.strictEqual(res.headers.get('Content-Security-Policy'), ASSET_CSP);
      assert.strictEqual(res.headers.get('ETag'), '"etag-1"');
      assert.strictEqual(res.headers.get('Cache-Control'), ASSET_CACHE_CONTROL);
    }
  });

  test('S3 互換 API から取得した場合も、同じヘッダーに置き換えること。', async () => {
    const { env, seed } = createTestEnv('image/png');
    seed({ attachmentKeys: [ASSET_KEY] });
    const s3Env = {
      ...env,
      BUCKET: { get: async () => null },
      ENVIRONMENT: 'development',
      CLOUDFLARE_ACCOUNT_ID: 'account',
      R2_ACCESS_KEY_ID: 'access-key',
      R2_SECRET_ACCESS_KEY: 'secret-key',
    } as unknown as AppBindings;

    for (const [storedType, expectedType, expectedDisposition] of [
      ['text/html', 'application/octet-stream', 'attachment'],
      ['image/png', 'image/png', null],
    ] as const) {
      mock.method(globalThis, 'fetch', async () => {
        return new Response('content', {
          headers: {
            'Content-Type': storedType,
            'Content-Disposition': 'inline',
            ETag: '"etag-2"',
          },
        });
      });

      const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, s3Env);

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.headers.get('Content-Type'), expectedType);
      assert.strictEqual(
        res.headers.get('Content-Disposition'),
        expectedDisposition,
      );
      assert.strictEqual(res.headers.get('X-Content-Type-Options'), 'nosniff');
      assert.strictEqual(res.headers.get('Content-Security-Policy'), ASSET_CSP);
      assert.strictEqual(res.headers.get('Cache-Control'), ASSET_CACHE_CONTROL);
      assert.strictEqual(res.headers.get('ETag'), '"etag-2"');
    }
  });
});

describe('アセット配信の可否', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  test('公開中で期限内の文書に登録された添付は、配信すること。', async () => {
    const { env, seed, bucketReads } = createTestEnv('image/png');
    seed({
      attachmentKeys: [ASSET_KEY],
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, env);

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(bucketReads, [ASSET_KEY]);
  });

  test('どの文書にも登録されていないキーは、R2 を読まずに 404 を返すこと。', async () => {
    const { env, seed, bucketReads } = createTestEnv('image/png');
    seed({ attachmentKeys: ['exp-7d/uploads/uuid-2/other'] });

    for (const key of [ASSET_KEY, 'temp/uploads/uuid-3/orphan']) {
      const res = await app.request(`/api/assets/${key}`, {}, env);

      assert.strictEqual(res.status, 404, key);
    }
    assert.deepStrictEqual(bucketReads, []);
  });

  test('本文のキーは、文書が公開中でも配信しないこと。', async () => {
    const { env, seed, bucketReads } = createTestEnv('image/png');
    seed({ attachmentKeys: [ASSET_KEY], contentKey: CONTENT_KEY });

    const res = await app.request(`/api/assets/${CONTENT_KEY}`, {}, env);

    assert.strictEqual(res.status, 404);
    assert.deepStrictEqual(bucketReads, []);
  });

  test('削除済み、凍結済み、期限切れの文書の添付は、404 を返すこと。', async () => {
    for (const document of [
      { status: 'deleted' },
      { status: 'suspended' },
      { expiresAt: new Date(Date.now() - 1000).toISOString() },
    ] as const) {
      const { env, seed, bucketReads } = createTestEnv('image/png');
      seed({ ...document, attachmentKeys: [ASSET_KEY] });

      const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, env);

      assert.strictEqual(res.status, 404, JSON.stringify(document));
      assert.deepStrictEqual(bucketReads, []);
    }
  });

  test('同じキーを複数の文書が登録していても、公開中の文書が 1 つあれば配信すること。', async () => {
    const { env, seed } = createTestEnv('image/png');
    seed({ status: 'suspended', attachmentKeys: [ASSET_KEY] });
    seed({ attachmentKeys: [ASSET_KEY] });

    const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, env);

    assert.strictEqual(res.status, 200);
  });

  test('D1 の参照に失敗した場合は、R2 を読まずに 500 を返すこと。', async () => {
    mock.method(console, 'error', () => {});
    const { env, bucketReads } = createTestEnv('image/png', { failDb: true });

    const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, env);

    assert.strictEqual(res.status, 500);
    assert.deepStrictEqual(bucketReads, []);
  });

  test('キーの形式が不正な場合は、D1 を参照せずに 400 を返すこと。', async () => {
    const { env, bucketReads } = createTestEnv('image/png', { failDb: true });

    const res = await app.request('/api/assets/not-a-valid-key', {}, env);

    assert.strictEqual(res.status, 400);
    assert.deepStrictEqual(bucketReads, []);
  });

  test('キーの照会は、添付と文書の索引だけを使い、表の全件を走査しないこと。', () => {
    const { sqlite } = createTestEnv('image/png');
    const now = new Date().toISOString();
    const plan = sqlite
      .prepare(`EXPLAIN QUERY PLAN ${SERVABLE_ASSET_SQL}`)
      .all(ASSET_KEY, now, ASSET_KEY, now)
      .map((row) => String(row.detail));

    assert.ok(
      // 2 つの索引の結果をまとめた小さな副問い合わせの走査は、表の全件の走査ではない。
      plan.every((detail) => !/^SCAN (?!\(subquery)/.test(detail)),
      plan.join(' / '),
    );
  });
});

describe('OGP 画像の配信の可否', () => {
  /** OGP 画像のキーの例。 */
  const OGP_KEY = 'exp-7d/uploads/uuid-9/og.png';

  afterEach(() => {
    mock.restoreAll();
  });

  test('公開中の文書の OGP 画像は、添付として登録されていなくても配信すること。', async () => {
    const { env, seed, bucketReads } = createTestEnv('image/png');
    seed({ ogpImageKey: OGP_KEY });

    const res = await app.request(`/api/assets/${OGP_KEY}`, {}, env);

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(bucketReads, [OGP_KEY]);
  });

  test('限定公開の文書の OGP 画像は、配信すること。', async () => {
    const { env, seed } = createTestEnv('image/png');
    seed({ ogpImageKey: OGP_KEY, visibility: 'unlisted' });

    const res = await app.request(`/api/assets/${OGP_KEY}`, {}, env);

    assert.strictEqual(res.status, 200);
  });

  test('パスコード保護の文書の OGP 画像は、R2 を読まずに 404 を返すこと。', async () => {
    const { env, seed, bucketReads } = createTestEnv('image/png');
    seed({ ogpImageKey: OGP_KEY, visibility: 'protected' });

    const res = await app.request(`/api/assets/${OGP_KEY}`, {}, env);

    assert.strictEqual(res.status, 404);
    assert.deepStrictEqual(bucketReads, []);
  });

  test('凍結済みの文書と、猶予の期間内の期限切れの文書の OGP 画像は、一般の利用者に 404 を返すこと。', async () => {
    for (const document of [
      { status: 'suspended' },
      { expiresAt: new Date(Date.now() - 86_400_000).toISOString() },
    ] as const) {
      const { env, seed, bucketReads } = createTestEnv('image/png');
      seed({ ...document, ogpImageKey: OGP_KEY });

      const res = await app.request(`/api/assets/${OGP_KEY}`, {}, env);

      assert.strictEqual(res.status, 404, JSON.stringify(document));
      assert.deepStrictEqual(bucketReads, []);
    }
  });

  test('削除済みと期限切れの文書の OGP 画像は、404 を返すこと。', async () => {
    const { env, seed, bucketReads } = createTestEnv('image/png');
    seed({ ogpImageKey: 'exp-7d/uploads/uuid-9/a.png', status: 'deleted' });
    seed({
      ogpImageKey: 'exp-7d/uploads/uuid-9/b.png',
      expiresAt: new Date(Date.now() - 30 * 86_400_000).toISOString(),
    });

    for (const key of ['a.png', 'b.png']) {
      const res = await app.request(
        `/api/assets/exp-7d/uploads/uuid-9/${key}`,
        {},
        env,
      );
      assert.strictEqual(res.status, 404, key);
    }
    assert.deepStrictEqual(bucketReads, []);
  });
});

describe('アセットのキャッシュ指定 (`calculateAssetCacheControl`)', () => {
  /** 算出の起点。 */
  const now = new Date('2026-12-14T00:00:00.000Z');

  /** 起点から指定秒後の ISO 8601。 */
  const after = (seconds: number) =>
    new Date(now.getTime() + seconds * 1000).toISOString();

  test('無期限の文書は、既定の時間にすること。', () => {
    assert.strictEqual(
      calculateAssetCacheControl(null, now),
      'public, max-age=300',
    );
  });

  test('期限まで十分に長い場合は、既定の時間にすること。', () => {
    assert.strictEqual(
      calculateAssetCacheControl(after(3600), now),
      'public, max-age=300',
    );
  });

  test('期限が既定の時間より近い場合は、残りの秒数に切り詰めること。', () => {
    assert.strictEqual(
      calculateAssetCacheControl(after(120), now),
      'public, max-age=120',
    );
  });

  test('残りが 10 秒以下なら、キャッシュを使わせないこと。', () => {
    assert.strictEqual(calculateAssetCacheControl(after(10), now), 'no-cache');
    assert.strictEqual(
      calculateAssetCacheControl(after(11), now),
      'public, max-age=11',
    );
  });
});

describe('フォルダに所属する文書のアセット配信', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  /** 検査用の合言葉。 */
  const PASSCODE = 'abcd1234';

  /** フォルダを登録して、その ID とパスコードのハッシュ、編集用トークンを返す。 */
  async function seedFolder(
    sqlite: DatabaseSync,
    id: string,
    visibility: 'public' | 'unlisted' | 'protected',
  ) {
    const passcodeHash =
      visibility === 'protected' ? await hashPasscode(PASSCODE) : null;
    const editToken = generateCapabilityToken('edit');
    insertTopLevelFolder(sqlite, {
      id,
      slug: `folder-${id}`,
      title: 'フォルダ',
      visibility,
      passcodeHash,
      ownerUserId: 'owner-a',
      ownerProvider: 'github',
      editTokenHash: await hashToken(editToken),
    });
    return { passcodeHash: passcodeHash ?? '', editToken };
  }

  test('公開と限定公開のフォルダの添付は、D1 の問い合わせ 1 回で配信すること。', async () => {
    for (const visibility of ['public', 'unlisted'] as const) {
      const { env, queries } = await setup(visibility);
      queries.length = 0;

      const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, env);

      assert.strictEqual(res.status, 200, visibility);
      assert.strictEqual(
        queries.length,
        1,
        `${visibility}: ${queries.join(' / ')}`,
      );
    }
  });

  test('保護のフォルダの添付は、フォルダの行を引き直して認可を判定すること。', async () => {
    const { env, queries } = await setup('protected');
    queries.length = 0;

    const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, env);

    assert.strictEqual(res.status, 401);
    const folderLookups = queries.filter((query) =>
      /FROM folders WHERE id = \?/.test(query),
    );
    assert.strictEqual(folderLookups.length, 1);
  });

  /** 保護のフォルダ内の文書の添付を用意する。 */
  async function setup(visibility: 'public' | 'unlisted' | 'protected') {
    const testEnv = createTestEnv('image/png');
    const folder = await seedFolder(testEnv.sqlite, 'folder-1', visibility);
    testEnv.seed({ attachmentKeys: [ASSET_KEY], folderId: 'folder-1' });
    return { ...testEnv, folder };
  }

  /** 閲覧トークンを作る。 */
  async function viewToken(
    env: AppBindings,
    folderId: string,
    passcodeHash: string,
    subject = getFolderViewSubject(folderId),
  ) {
    return (
      await createViewToken(subject, resolveViewTokenSecret(env, passcodeHash))
    ).token;
  }

  test('保護のフォルダ内の文書の OGP 画像は、認証が無ければ R2 を読まずに 401 を返し、公開のフォルダでは配信すること。', async () => {
    const ogpKey = 'exp-7d/uploads/uuid-9/og.png';
    for (const [visibility, status] of [
      ['protected', 401],
      ['public', 200],
    ] as const) {
      const { env, sqlite, seed, bucketReads } = createTestEnv('image/png');
      await seedFolder(sqlite, 'folder-1', visibility);
      seed({ ogpImageKey: ogpKey, folderId: 'folder-1' });

      const res = await app.request(`/api/assets/${ogpKey}`, {}, env);

      assert.strictEqual(res.status, status, visibility);
      if (status === 401) {
        assert.deepStrictEqual(bucketReads, []);
      }
    }
  });

  test('公開と限定公開のフォルダの添付は、認証なしで、共有キャッシュ可で配信すること。', async () => {
    for (const visibility of ['public', 'unlisted'] as const) {
      const { env } = await setup(visibility);
      const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, env);
      assert.strictEqual(res.status, 200, visibility);
      assert.strictEqual(res.headers.get('Cache-Control'), ASSET_CACHE_CONTROL);
    }
  });

  test('保護のフォルダの添付は、認証がなければ R2 を読まずに 401 を返すこと。', async () => {
    const { env, bucketReads } = await setup('protected');
    const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, env);
    assert.strictEqual(res.status, 401);
    assert.strictEqual(res.headers.get('Cache-Control'), 'private, no-store');
    assert.deepStrictEqual(bucketReads, []);
  });

  test('保護の親の下の子フォルダの添付は、親の閲覧トークンで配信し、認証が無ければ 401 を返すこと。', async () => {
    const testEnv = createTestEnv('image/png');
    const parent = await seedFolder(testEnv.sqlite, 'folder-1', 'protected');
    testEnv.sqlite
      .prepare(
        `INSERT INTO folders
           (id, slug, title, parent_id, path, depth, visibility, effective_visibility,
            access_root_id, owner_user_id, owner_provider)
         SELECT 'folder-child', 'folder-child', '子', id, path || 'folder-child/', 1,
           'public', 'protected', id, owner_user_id, owner_provider
         FROM folders WHERE id = 'folder-1'`,
      )
      .run();
    testEnv.seed({ attachmentKeys: [ASSET_KEY], folderId: 'folder-child' });

    const denied = await app.request(
      `/api/assets/${ASSET_KEY}`,
      {},
      testEnv.env,
    );
    assert.strictEqual(denied.status, 401);
    assert.deepStrictEqual(testEnv.bucketReads, []);

    const token = await viewToken(testEnv.env, 'folder-1', parent.passcodeHash);
    const cookie = buildFolderPasscodeSetCookieHeader('folder-1', token).split(
      ';',
    )[0];
    const allowed = await app.request(
      `/api/assets/${ASSET_KEY}`,
      { headers: { Cookie: cookie } },
      testEnv.env,
    );
    assert.strictEqual(allowed.status, 200);
  });

  test('保護のフォルダの添付は、閲覧トークンの Cookie と Bearer で配信し、private にすること。', async () => {
    const { env, folder } = await setup('protected');
    const token = await viewToken(env, 'folder-1', folder.passcodeHash);
    const cookie = buildFolderPasscodeSetCookieHeader('folder-1', token).split(
      ';',
    )[0];
    for (const headers of [
      { Cookie: cookie },
      { Authorization: `Bearer ${token}` },
    ] as Array<Record<string, string>>) {
      const res = await app.request(
        `/api/assets/${ASSET_KEY}`,
        { headers },
        env,
      );
      assert.strictEqual(res.status, 200);
      assert.strictEqual(
        res.headers.get('Cache-Control'),
        'private, max-age=60',
      );
    }
  });

  test('保護のフォルダの添付は、他の対象や署名の違う閲覧トークンを拒否すること。', async () => {
    const { env, folder } = await setup('protected');
    const forged = [
      await viewToken(env, 'folder-1', folder.passcodeHash, 'folder-1'),
      await viewToken(env, 'folder-1', folder.passcodeHash, 'folder:other'),
      await viewToken(env, 'folder-1', 'another-hash'),
    ];
    for (const token of forged) {
      const res = await app.request(
        `/api/assets/${ASSET_KEY}`,
        { headers: { Authorization: `Bearer ${token}` } },
        env,
      );
      assert.strictEqual(res.status, 401);
    }
  });

  test('保護のフォルダの添付は、管理用トークンと所有者のセッションで配信すること。', async () => {
    const { env, folder } = await setup('protected');
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: 'owner-a',
        username: 'owner-a',
        avatarUrl: null,
      },
      'test-jwt-secret',
    );
    for (const headers of [
      { Authorization: `Bearer ${folder.editToken}` },
      { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` },
    ] as Array<Record<string, string>>) {
      const res = await app.request(
        `/api/assets/${ASSET_KEY}`,
        { headers },
        env,
      );
      assert.strictEqual(res.status, 200);
    }
  });

  test('保護のフォルダの添付は、所有者でないセッションを拒否すること。', async () => {
    const { env } = await setup('protected');
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: 'stranger',
        username: 'stranger',
        avatarUrl: null,
      },
      'test-jwt-secret',
    );
    const res = await app.request(
      `/api/assets/${ASSET_KEY}`,
      { headers: { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` } },
      env,
    );
    assert.strictEqual(res.status, 401);
  });

  test('保護のフォルダの添付は、所有者の PAT で配信し、他の利用者とスコープ不足の PAT を拒否すること。', async () => {
    const { env, sqlite } = await setup('protected');
    const issue = async (userId: string, scopes: string[]) => {
      const pat = generatePat();
      sqlite
        .prepare(
          `INSERT INTO user_api_tokens
             (id, user_id, name, token_hash, token_last4, scopes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          userId,
          'テスト',
          await hashPat(pat),
          pat.slice(-4),
          JSON.stringify(scopes),
          new Date().toISOString(),
        );
      return pat;
    };
    const cases: Array<[string, number]> = [
      [await issue('github:owner-a', ['documents:read']), 200],
      [await issue('github:owner-a', ['documents:write']), 401],
      [await issue('github:stranger', ['documents:read']), 401],
    ];
    for (const [pat, status] of cases) {
      const res = await app.request(
        `/api/assets/${ASSET_KEY}`,
        { headers: { Authorization: `Bearer ${pat}` } },
        env,
      );
      assert.strictEqual(res.status, status);
    }
  });

  test('保護のフォルダの添付は、文書の期限が近い場合、キャッシュの時間を切り詰めること。', async () => {
    const testEnv = createTestEnv('image/png');
    const folder = await seedFolder(testEnv.sqlite, 'folder-1', 'protected');
    const soon = (seconds: number) =>
      new Date(Date.now() + seconds * 1000).toISOString();
    const token = await viewToken(testEnv.env, 'folder-1', folder.passcodeHash);
    const keys = [
      ['exp-7d/uploads/uuid-a/file', 30, /^private, max-age=(\d+)$/],
      ['exp-7d/uploads/uuid-b/file', 3, /^private, no-cache$/],
    ] as const;
    for (const [key, seconds, pattern] of keys) {
      testEnv.seed({
        attachmentKeys: [key],
        folderId: 'folder-1',
        expiresAt: soon(seconds),
      });
      const res = await app.request(
        `/api/assets/${key}`,
        { headers: { Authorization: `Bearer ${token}` } },
        testEnv.env,
      );
      assert.strictEqual(res.status, 200);
      const cacheControl = res.headers.get('Cache-Control') ?? '';
      assert.match(cacheControl, pattern);
      const maxAge = /max-age=(\d+)/.exec(cacheControl);
      if (maxAge) {
        assert.ok(Number(maxAge[1]) <= seconds, cacheControl);
      }
    }
  });

  test('保護のフォルダの添付は、文書の所有者のセッションと PAT で配信すること。', async () => {
    const { env, sqlite } = await setup('protected');
    sqlite.exec(
      "UPDATE documents SET owner_user_id = 'doc-owner', owner_provider = 'github'",
    );
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: 'doc-owner',
        username: 'doc-owner',
        avatarUrl: null,
      },
      'test-jwt-secret',
    );
    const pat = generatePat();
    sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        'github:doc-owner',
        'テスト',
        await hashPat(pat),
        pat.slice(-4),
        JSON.stringify(['documents:read']),
        new Date().toISOString(),
      );
    for (const headers of [
      { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` },
      { Authorization: `Bearer ${pat}` },
    ] as Array<Record<string, string>>) {
      const res = await app.request(
        `/api/assets/${ASSET_KEY}`,
        { headers },
        env,
      );
      assert.strictEqual(res.status, 200);
    }

    // documents:read を持たない所有者の PAT は拒否する。
    const writeOnlyPat = generatePat();
    sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        'github:doc-owner',
        'テスト',
        await hashPat(writeOnlyPat),
        writeOnlyPat.slice(-4),
        JSON.stringify(['documents:write']),
        new Date().toISOString(),
      );
    const denied = await app.request(
      `/api/assets/${ASSET_KEY}`,
      { headers: { Authorization: `Bearer ${writeOnlyPat}` } },
      env,
    );
    assert.strictEqual(denied.status, 401);
  });

  test('保護のフォルダの添付は、他のフォルダの管理用トークンを拒否すること。', async () => {
    const { env, sqlite } = await setup('protected');
    const other = await seedFolder(sqlite, 'folder-2', 'protected');
    const res = await app.request(
      `/api/assets/${ASSET_KEY}`,
      { headers: { Authorization: `Bearer ${other.editToken}` } },
      env,
    );
    assert.strictEqual(res.status, 401);
  });
});
