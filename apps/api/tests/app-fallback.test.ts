/** 未検出のルートと、未処理の例外に対する、アプリ全体の応答の検査。 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import app from '../src/index.ts';
import type { AppBindings } from '../src/types.ts';

describe('アプリ全体の既定の応答', () => {
  test('存在しないルートは、日本語のメッセージで 404 を返すこと。', async () => {
    const env = { FRONTEND_ORIGIN: '' } as unknown as AppBindings;

    const res = await app.request('/api/no-such-route', {}, env);

    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), {
      error: { message: 'リソースが見つかりません。' },
    });
  });

  test('未処理の例外は、内部の情報を含めず、日本語のメッセージで 500 を返すこと。', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    // 環境の参照で例外を投げさせ、ミドルウェアの中の未処理の例外を再現する。
    const throwingEnv = new Proxy(
      {},
      {
        get() {
          throw new Error('内部の詳細。');
        },
      },
    ) as unknown as AppBindings;

    const res = await app.request('/api/no-such-route', {}, throwingEnv);

    assert.equal(res.status, 500);
    const body = (await res.json()) as { error: { message: string } };
    assert.equal(body.error.message, 'サーバーでエラーが発生しました。');
    assert.equal(JSON.stringify(body).includes('内部の詳細'), false);
  });
});
