/**
 * 文書の詳細のうち、メタデータだけを求める取得 (`?view=meta`) の検査。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe } from 'node:test';
import { DOCUMENT_META_EXCERPT_BYTES } from '@patto-md/shared';
import { Hono } from 'hono';
import { getR2TextPrefix } from '../src/lib/storage/r2.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

/** 本文のキー。 */
const CONTENT_KEY = 'exp-7d/uploads/doc-content/content.md';

/** OGP 画像のキー。 */
const OGP_KEY = 'exp-7d/uploads/doc-ogp/og.png';

/** 本文の全体。末尾の 1 行は、先頭の読み込みの範囲に入らない大きさにする。 */
const FULL_BODY = `# 見出し\n\n${'あ'.repeat(DOCUMENT_META_EXCERPT_BYTES)}\n\nTAIL-MARKER`;

/** レート制限を避けるために、要求ごとに変える送信元の番号。 */
let clientNumber = 0;

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、文書の API を呼ぶ手段を返す。
 * 本文の読み込みと添付の問い合わせの回数を数える。
 */
function createApi(
  options: { prefixFailure?: boolean; missingContent?: boolean } = {},
) {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }
  /** 実行された問い合わせの文字列。 */
  const queries: string[] = [];
  const db = {
    prepare(query: string) {
      let params: SQLInputValue[] = [];
      const run = () => {
        const result = sqlite.prepare(query).run(...params);
        return { meta: { changes: Number(result.changes) } };
      };
      return {
        bind(...values: SQLInputValue[]) {
          params = values;
          return this;
        },
        runSync: run,
        async first() {
          queries.push(query);
          return sqlite.prepare(query).get(...params) ?? null;
        },
        async all() {
          queries.push(query);
          return { results: sqlite.prepare(query).all(...params) };
        },
        async run() {
          return run();
        },
      };
    },
    async batch(statements: Array<{ runSync: () => unknown }>) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;

  /** 本文の読み込みの記録。範囲の指定の有無を残す。 */
  const reads: Array<{
    key: string;
    offset: number | null;
    length: number | null;
  }> = [];
  const encoder = new TextEncoder();
  const bucket = {
    head: async (key: string) =>
      key === OGP_KEY
        ? { size: 5000, httpMetadata: { contentType: 'image/png' } }
        : { size: 100, httpMetadata: { contentType: 'text/markdown' } },
    get: async (
      key: string,
      getOptions?: { range?: { offset: number; length: number } },
    ) => {
      if (!key.endsWith('/content.md')) {
        return null;
      }
      if (options.missingContent) {
        return null;
      }
      const length = getOptions?.range?.length ?? null;
      reads.push({ key, offset: getOptions?.range?.offset ?? null, length });
      if (length !== null && options.prefixFailure) {
        throw new Error('範囲の読み込みの失敗を模した例外。');
      }
      const bytes = encoder.encode(FULL_BODY);
      const sliced = length === null ? bytes : bytes.slice(0, length);
      return {
        size: bytes.byteLength,
        text: async () => FULL_BODY,
        arrayBuffer: async () =>
          sliced.buffer.slice(
            sliced.byteOffset,
            sliced.byteOffset + sliced.byteLength,
          ),
      };
    },
    put: async () => ({}),
    delete: async () => undefined,
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET: 'test-jwt-secret' };

  /** 文書を登録して、ID を返す。 */
  const publish = async (body: Record<string, unknown> = {}) => {
    clientNumber++;
    const res = await app.request(
      '/api/documents',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `192.0.2.${clientNumber % 250}`,
        },
        body: JSON.stringify({
          title: 'メタデータの検査',
          contentR2Key: CONTENT_KEY,
          attachments: [],
          expiration: '7days',
          ...body,
        }),
      },
      env,
    );
    assert.equal(res.status, 201);
    return ((await res.json()) as { id: string }).id;
  };

  /** 文書を取得する。 */
  const read = (id: string, query = '') => {
    clientNumber++;
    return app.request(
      `/api/documents/${id}${query}`,
      { headers: { 'cf-connecting-ip': `203.0.113.${clientNumber % 250}` } },
      env,
    );
  };

  /** 添付を問い合わせた回数を返す。 */
  const attachmentQueryCount = () =>
    queries.filter((query) => query.includes('FROM attachments')).length;

  /** 計測の記録を空にする。 */
  const resetRecords = () => {
    queries.length = 0;
    reads.length = 0;
  };

  return { publish, read, reads, attachmentQueryCount, resetRecords };
}

/** 取得した文書の本文の形。 */
interface DocumentBody {
  content?: string;
  excerpt?: string;
  description?: string;
  ogpImageKey?: string;
  isProtected?: boolean;
  title?: string;
}

describe('メタデータだけの取得', () => {
  test('説明と OGP 画像を持つ文書は、本文も添付も読まずにメタデータを返す。', async () => {
    const api = createApi();
    const id = await api.publish({
      description: '保存した説明',
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });
    api.resetRecords();

    const res = await api.read(id, '?view=meta');
    const body = (await res.json()) as DocumentBody;

    assert.equal(res.status, 200);
    assert.equal(body.title, 'メタデータの検査');
    assert.equal(body.description, '保存した説明');
    assert.equal(body.ogpImageKey, OGP_KEY);
    assert.equal(body.content, '');
    assert.equal(body.excerpt, undefined);
    assert.deepEqual(api.reads, []);
    assert.equal(api.attachmentQueryCount(), 0);
  });

  test('説明が保存されていない文書は、本文の先頭だけを返し、全体は読まない。', async () => {
    const api = createApi();
    const id = await api.publish({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });
    api.resetRecords();

    const body = (await (
      await api.read(id, '?view=meta')
    ).json()) as DocumentBody;

    assert.deepEqual(api.reads, [
      { key: CONTENT_KEY, offset: 0, length: DOCUMENT_META_EXCERPT_BYTES },
    ]);
    assert.equal(body.content, '');
    assert.ok(body.excerpt?.startsWith('# 見出し'));
    assert.ok(!body.excerpt?.includes('TAIL-MARKER'));
    // 8192 バイト目は文字の途中に当たるため、切れた文字が残っていないことも確かめる。
    assert.ok(!body.excerpt?.includes('\uFFFD'));
    assert.equal(body.description, undefined);
  });

  test('OGP 画像が無い文書は、説明があっても先頭を読み、添付を問い合わせる。', async () => {
    const api = createApi();
    const id = await api.publish({ description: '保存した説明' });
    api.resetRecords();

    const body = (await (
      await api.read(id, '?view=meta')
    ).json()) as DocumentBody;

    assert.equal(api.reads.length, 1);
    assert.equal(api.attachmentQueryCount(), 1);
    assert.equal(body.description, '保存した説明');
    assert.ok(body.excerpt?.startsWith('# 見出し'));
  });

  test('先頭の読み込みに失敗しても、メタデータは 200 で返す。', async () => {
    const api = createApi({ prefixFailure: true });
    const id = await api.publish({});

    const res = await api.read(id, '?view=meta');
    const body = (await res.json()) as DocumentBody;

    assert.equal(res.status, 200);
    assert.equal(body.title, 'メタデータの検査');
    assert.equal(body.excerpt, undefined);
  });

  test('パスコード保護の文書は、説明も先頭も含めず、本文を読まない。', async () => {
    const api = createApi();
    const id = await api.publish({
      visibility: 'protected',
      passcode: 'abcd1234',
      description: '伏せる説明',
    });
    api.resetRecords();

    const res = await api.read(id, '?view=meta');
    const body = (await res.json()) as { document?: DocumentBody };

    assert.equal(res.status, 401);
    assert.equal(body.document?.isProtected, true);
    assert.equal(body.document?.description, undefined);
    assert.equal(body.document?.excerpt, undefined);
    assert.deepEqual(api.reads, []);
  });

  test('存在しない文書は、メタデータの取得でも 404。', async () => {
    const api = createApi();

    const res = await api.read('abcdefghijkl', '?view=meta');

    assert.equal(res.status, 404);
  });

  test('指定しない取得は、従来どおり本文の全体を返し、先頭だけの項目を含めない。', async () => {
    const api = createApi();
    const id = await api.publish({
      description: '保存した説明',
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });
    api.resetRecords();

    const body = (await (await api.read(id)).json()) as DocumentBody;

    assert.equal(body.content, FULL_BODY);
    assert.equal(body.excerpt, undefined);
    assert.equal(body.description, undefined);
    assert.deepEqual(api.reads, [
      { key: CONTENT_KEY, offset: null, length: null },
    ]);
  });

  test('`view` が `meta` 以外の値なら、従来どおり本文の全体を返す。', async () => {
    const api = createApi();
    const id = await api.publish({ description: '保存した説明' });

    const body = (await (
      await api.read(id, '?view=foo')
    ).json()) as DocumentBody;

    assert.equal(body.content, FULL_BODY);
    assert.equal(body.description, undefined);
  });

  test('本文の実体が無い場合は、先頭を付けずに 200 で返す。', async () => {
    const api = createApi({ missingContent: true });
    const id = await api.publish({});

    const res = await api.read(id, '?view=meta');
    const body = (await res.json()) as DocumentBody;

    assert.equal(res.status, 200);
    assert.equal(body.excerpt, undefined);
  });
});

describe('本文の先頭の読み込み', () => {
  /** 指定のバイト列を返す R2 の代わり。 */
  const bucketOf = (bytes: Uint8Array | null) =>
    ({
      get: async () =>
        bytes === null
          ? null
          : {
              arrayBuffer: async () =>
                bytes.buffer.slice(
                  bytes.byteOffset,
                  bytes.byteOffset + bytes.byteLength,
                ),
            },
    }) as unknown as R2Bucket;

  test('バイト数の途中で切れた文字は、末尾から取り除く。', async () => {
    const full = new TextEncoder().encode('あいう');

    const text = await getR2TextPrefix(bucketOf(full.slice(0, 7)), 'k', 7);

    assert.equal(text, 'あい');
  });

  test('オブジェクトが無い場合は null を返す。', async () => {
    assert.equal(await getR2TextPrefix(bucketOf(null), 'k', 10), null);
  });
});
