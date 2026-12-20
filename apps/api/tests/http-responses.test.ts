import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { z } from '@patto-md/shared';
import { Hono } from 'hono';
import {
  DATABASE_LOOKUP_FAILED_MESSAGE,
  INVALID_JSON_MESSAGE,
  errorBody,
  parseJsonBody,
  respondDatabaseError,
} from '../src/lib/http/responses.ts';
import type { AppEnv } from '../src/types.ts';

const schema = z.object({ name: z.string().min(1) });

/** 検証した結果をそのまま JSON で返す、試験用のアプリを作る。 */
function createApp() {
  const app = new Hono<AppEnv>();
  app.post('/body', async (c) => {
    const result = await parseJsonBody(c, schema, '検証に失敗しました。');
    if (!result.ok) {
      return result.response;
    }
    return c.json({ name: result.data.name });
  });
  app.get('/database', (c) => respondDatabaseError(c));
  app.get('/database-custom', (c) => respondDatabaseError(c, '更新に失敗。'));
  return app;
}

describe('共通の文言', () => {
  test('既存の応答と同じ文言であること。', () => {
    assert.strictEqual(INVALID_JSON_MESSAGE, '不正なJSON形式のリクエスト。');
    assert.strictEqual(
      DATABASE_LOOKUP_FAILED_MESSAGE,
      'データベースの参照に失敗しました。',
    );
  });
});

describe('エラー応答 (`errorBody`)', () => {
  test('文言を `{ error: { message } }` の形にすること。', () => {
    assert.deepStrictEqual(errorBody('失敗しました。'), {
      error: { message: '失敗しました。' },
    });
  });
});

describe('D1 の参照失敗の応答 (`respondDatabaseError`)', () => {
  test('既定の文言で、500 を返すこと。', async () => {
    const response = await createApp().request('/database');
    assert.strictEqual(response.status, 500);
    assert.deepStrictEqual(await response.json(), {
      error: { message: DATABASE_LOOKUP_FAILED_MESSAGE },
    });
  });

  test('文言を指定した場合は、その文言で 500 を返すこと。', async () => {
    const response = await createApp().request('/database-custom');
    assert.strictEqual(response.status, 500);
    assert.deepStrictEqual(await response.json(), {
      error: { message: '更新に失敗。' },
    });
  });
});

describe('リクエストボディの読み取り (`parseJsonBody`)', () => {
  const post = (body: string) =>
    createApp().request('/body', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });

  test('スキーマに合う JSON は、検証済みの値を返すこと。', async () => {
    const response = await post(JSON.stringify({ name: 'abc' }));
    assert.strictEqual(response.status, 200);
    assert.deepStrictEqual(await response.json(), { name: 'abc' });
  });

  test('JSON として読めない本文は、400 と専用の文言を返すこと。', async () => {
    const response = await post('{not json');
    assert.strictEqual(response.status, 400);
    assert.deepStrictEqual(await response.json(), {
      error: { message: INVALID_JSON_MESSAGE },
    });
  });

  test('スキーマに合わない JSON は、400 と文言と details を返すこと。', async () => {
    const response = await post(JSON.stringify({ name: '' }));
    assert.strictEqual(response.status, 400);
    const body = (await response.json()) as {
      error: {
        message: string;
        details: {
          formErrors: string[];
          fieldErrors: Record<string, string[]>;
        };
      };
    };
    assert.strictEqual(body.error.message, '検証に失敗しました。');
    assert.deepStrictEqual(body.error.details.formErrors, []);
    assert.ok(Array.isArray(body.error.details.fieldErrors.name));
  });
});
