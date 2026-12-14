import assert from 'node:assert/strict';
import test, { afterEach, beforeEach, describe, mock } from 'node:test';
import { Hono } from 'hono';
import app from '../src/index.ts';
import { createRequestLogger } from '../src/middlewares/request-logger.ts';
import type { AppBindings, AppEnv } from '../src/types.ts';

/** ログ出力を配列に集めて、ミドルウェアを載せたアプリで要求を処理する。 */
async function requestWithLogger(
  path: string,
  init?: RequestInit,
): Promise<string[]> {
  const lines: string[] = [];
  const logged = new Hono<AppEnv>();
  logged.use(
    '*',
    createRequestLogger((line) => lines.push(line)),
  );
  logged.get('/ok', (c) => c.text('ok'));
  logged.post('/created', (c) => c.text('created', 201));
  logged.get('/boom', () => {
    throw new Error('失敗');
  });
  logged.onError((_error, c) => c.text('error', 500));
  await logged.request(path, init);
  return lines;
}

describe('リクエストの記録', () => {
  test('メソッド、パス、ステータス、所要時間を 1 行で記録すること。', async () => {
    const lines = await requestWithLogger('/ok');
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /^GET \/ok 200 \d+ms$/);
  });

  test('POST の応答のステータスを記録すること。', async () => {
    const lines = await requestWithLogger('/created', { method: 'POST' });
    assert.match(lines[0], /^POST \/created 201 \d+ms$/);
  });

  test('ハンドラーが例外を投げた場合も、500 として 1 行を記録すること。', async () => {
    const lines = await requestWithLogger('/boom');
    assert.strictEqual(lines.length, 1);
    assert.match(lines[0], /^GET \/boom 500 \d+ms$/);
  });

  test('クエリ文字列を記録しないこと。', async () => {
    const lines = await requestWithLogger('/ok?code=secret-code&state=secret');
    assert.strictEqual(lines.length, 1);
    assert.doesNotMatch(lines[0], /secret|code|state|\?/);
    assert.match(lines[0], /^GET \/ok 200 \d+ms$/);
  });
});

describe('アプリ全体のアクセスログ', () => {
  const printed: string[] = [];

  beforeEach(() => {
    printed.length = 0;
    mock.method(console, 'log', (...args: unknown[]) => {
      printed.push(args.map(String).join(' '));
    });
  });

  afterEach(() => {
    mock.restoreAll();
  });

  test('OAuth のコールバックの code と state を、ログに残さないこと。', async () => {
    const env = { FRONTEND_ORIGIN: '' } as unknown as AppBindings;
    const res = await app.request(
      'https://patto-md-api.example-user.workers.dev/api/auth/github/callback?code=oauth-code-value&state=oauth-state-value',
      undefined,
      env,
    );
    // Cookie の `state` が無いため、実際のコールバックのルートが検証に失敗して転送する。
    assert.strictEqual(res.status, 302);
    assert.strictEqual(printed.length, 1);
    assert.match(printed[0], /^GET \/api\/auth\/github\/callback 302 \d+ms$/);
    assert.doesNotMatch(printed[0], /oauth-code-value|oauth-state-value|\?/);
  });
});
