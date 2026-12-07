import assert from 'node:assert/strict';
import test, { afterEach, describe, mock } from 'node:test';
import app from '../src/index.ts';
import type { AppBindings } from '../src/types.ts';

/** 配信対象の R2 キーの例。 */
const ASSET_KEY = 'exp-7d/uploads/uuid-1/file';

/** アセット配信の応答に要求する CSP。 */
const ASSET_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

/** アセット配信の応答に要求するキャッシュ指定。 */
const ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/** 指定の `Content-Type` で保存されたオブジェクトを、配信エンドポイントから取得する。 */
async function fetchAsset(storedType: string | undefined): Promise<Response> {
  const env = {
    BUCKET: {
      get: async () => ({
        body: 'content',
        httpMetadata: { contentType: storedType },
        httpEtag: '"etag-1"',
      }),
    },
  } as unknown as AppBindings;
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
    const env = {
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

      const res = await app.request(`/api/assets/${ASSET_KEY}`, {}, env);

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
