/**
 * アセット配信の検査。
 *
 * 配信できるのは、公開中で期限内の文書に登録された添付だけである。
 * 応答ヘッダーは、保存された型を信用せず、許可リストの型から組み立て直す。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { afterEach, describe, mock } from 'node:test';
import { SERVABLE_ASSET_SQL } from '../src/lib/asset-access.ts';
import { calculateAssetCacheControl } from '../src/lib/cache.ts';
import app from '../src/index.ts';
import type { AppBindings } from '../src/types.ts';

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
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

  const bucketReads: string[] = [];
  const db = {
    prepare(query: string) {
      let params: SQLInputValue[] = [];
      return {
        bind(...values: SQLInputValue[]) {
          params = values;
          return this;
        },
        async first() {
          if (options.failDb) {
            throw new Error('D1 の参照に失敗。');
          }
          return sqlite.prepare(query).get(...params) ?? null;
        },
      };
    },
  } as unknown as D1Database;

  const env = {
    DB: db,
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
        `INSERT INTO documents (id, title, content_r2_key, status, expires_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        'title',
        document.contentKey ?? CONTENT_KEY,
        document.status ?? 'published',
        document.expiresAt ?? null,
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

  return { env, sqlite, bucketReads, seed };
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

  test('キーの照会は、添付と文書の索引だけを使い、全件を走査しないこと。', () => {
    const { sqlite } = createTestEnv('image/png');
    const plan = sqlite
      .prepare(`EXPLAIN QUERY PLAN ${SERVABLE_ASSET_SQL}`)
      .all(ASSET_KEY, new Date().toISOString())
      .map((row) => String(row.detail));

    assert.ok(
      plan.every((detail) => !/^SCAN /.test(detail)),
      plan.join(' / '),
    );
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
