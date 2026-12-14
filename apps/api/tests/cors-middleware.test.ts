import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, describe, mock } from 'node:test';
import app from '../src/index.ts';
import type { AppBindings } from '../src/types.ts';

/** 本番の API のヘルスチェック URL の例。 */
const API_URL = 'https://patto-md-api.example-user.workers.dev/api/health';

/** 上記の API と同じアカウントの Web のオリジン。 */
const WEB_ORIGIN = 'https://patto-md-web.example-user.workers.dev';

/** 別アカウントの Web のオリジン。 */
const FOREIGN_ORIGIN = 'https://patto-md-web.attacker.workers.dev';

/** 指定のオリジンから、アプリへプリフライトと通常のリクエストを送る。 */
async function requestFrom(
  origin: string,
  configuredOrigin: string,
): Promise<Response[]> {
  const env = { FRONTEND_ORIGIN: configuredOrigin } as unknown as AppBindings;
  return Promise.all(
    ['OPTIONS', 'GET'].map(async (method) =>
      app.request(API_URL, { method, headers: { Origin: origin } }, env),
    ),
  );
}

describe('CORS ミドルウェアの応答ヘッダー', () => {
  beforeEach(() => {
    // アクセスログの出力を抑える。
    mock.method(console, 'log', () => {});
  });

  afterEach(() => {
    mock.restoreAll();
  });

  test('自分のフロントエンドには、資格情報付きの許可ヘッダーを返すこと。', async () => {
    const custom = 'https://patto-md.example.com';
    for (const [origin, configured] of [
      [WEB_ORIGIN, ''],
      [custom, custom],
    ] as const) {
      for (const res of await requestFrom(origin, configured)) {
        assert.strictEqual(
          res.headers.get('Access-Control-Allow-Origin'),
          origin,
        );
        assert.strictEqual(
          res.headers.get('Access-Control-Allow-Credentials'),
          'true',
        );
      }
    }
  });

  test('プリフライトで、文書の整理に使う PATCH を許可すること。', async () => {
    const env = { FRONTEND_ORIGIN: '' } as unknown as AppBindings;
    const res = await app.request(
      API_URL,
      {
        method: 'OPTIONS',
        headers: {
          Origin: WEB_ORIGIN,
          'Access-Control-Request-Method': 'PATCH',
        },
      },
      env,
    );
    const allowed = (res.headers.get('Access-Control-Allow-Methods') ?? '')
      .split(',')
      .map((method) => method.trim());
    assert.ok(allowed.includes('PATCH'), allowed.join(','));
  });

  test('別アカウントのオリジンには、許可オリジンを返さないこと。', async () => {
    for (const res of await requestFrom(FOREIGN_ORIGIN, '')) {
      assert.strictEqual(res.headers.get('Access-Control-Allow-Origin'), null);
    }
  });
});
