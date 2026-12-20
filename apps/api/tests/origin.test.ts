import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { resolveFrontendOrigin } from '../src/lib/http/origin.ts';

/** 導出の対象となる API の URL。 */
const API_URL = 'https://patto-md-api.example-user.workers.dev/api/mcp';

/** `API_URL` から導出される Web のオリジン。 */
const DERIVED_ORIGIN = 'https://patto-md-web.example-user.workers.dev';

describe('フロントエンドのオリジン解決 (`resolveFrontendOrigin`)', () => {
  test('指定値は `workers.dev` ホストからの導出より優先されること。', () => {
    assert.strictEqual(
      resolveFrontendOrigin(API_URL, 'https://patto.example.com'),
      'https://patto.example.com',
    );
  });

  test('指定値の前後の空白と末尾のスラッシュが除去されること。', () => {
    assert.strictEqual(
      resolveFrontendOrigin(API_URL, '  https://patto.example.com//  '),
      'https://patto.example.com',
    );
  });

  test('指定値が実質的に空の場合は未指定として扱うこと。', () => {
    for (const configured of [undefined, '', '   ', '/']) {
      assert.strictEqual(
        resolveFrontendOrigin(API_URL, configured),
        DERIVED_ORIGIN,
        `指定値: ${JSON.stringify(configured)}`,
      );
    }
  });

  test('導出の対象外のホストはローカルの既定値になること。', () => {
    const reqUrls = [
      'http://localhost:8787/api/mcp',
      'https://api.example.com/api/mcp',
      'https://other-api.example-user.workers.dev/api/mcp',
      'https://preview-patto-md-api.example-user.workers.dev/api/mcp',
      'https://x.patto-md-api.example-user.workers.dev/api/mcp',
      'https://patto-md-api.example-user.workers.dev.example.com/api/mcp',
    ];

    for (const reqUrl of reqUrls) {
      assert.strictEqual(
        resolveFrontendOrigin(reqUrl),
        'http://localhost:4321',
        `リクエスト URL: ${reqUrl}`,
      );
    }
  });
});
