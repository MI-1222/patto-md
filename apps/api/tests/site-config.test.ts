/** サイト設定の解決と、サイト設定の取得 API の単体テスト。 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Hono } from 'hono';
import {
  InvalidSiteConfigError,
  resolveAllowAnonymousUpload,
} from '../src/lib/site-config.ts';
import { configRouter } from '../src/routes/config.ts';
import type { AppBindings, AppEnv } from '../src/types.ts';

describe('resolveAllowAnonymousUpload', () => {
  test('未設定と空文字では、従来どおり許可。', () => {
    assert.equal(resolveAllowAnonymousUpload({}), true);
    assert.equal(
      resolveAllowAnonymousUpload({ ALLOW_ANONYMOUS_UPLOAD: '' }),
      true,
    );
    assert.equal(
      resolveAllowAnonymousUpload({ ALLOW_ANONYMOUS_UPLOAD: '  ' }),
      true,
    );
  });

  test('`true` と `false` を、大文字小文字と前後の空白を無視して解釈。', () => {
    assert.equal(
      resolveAllowAnonymousUpload({ ALLOW_ANONYMOUS_UPLOAD: 'true' }),
      true,
    );
    assert.equal(
      resolveAllowAnonymousUpload({ ALLOW_ANONYMOUS_UPLOAD: ' TRUE ' }),
      true,
    );
    assert.equal(
      resolveAllowAnonymousUpload({ ALLOW_ANONYMOUS_UPLOAD: 'false' }),
      false,
    );
    assert.equal(
      resolveAllowAnonymousUpload({ ALLOW_ANONYMOUS_UPLOAD: ' False ' }),
      false,
    );
  });

  test('`true` と `false` 以外の値は、許可に倒さずに例外。', () => {
    for (const value of ['0', 'no', 'off', 'disabled', '1']) {
      assert.throws(
        () => resolveAllowAnonymousUpload({ ALLOW_ANONYMOUS_UPLOAD: value }),
        InvalidSiteConfigError,
        `値「${value}」で例外にならず。`,
      );
    }
  });
});

describe('GET /api/config', () => {
  /** 環境変数を指定して、サイト設定の取得を要求する。 */
  async function requestConfig(values: Record<string, string>) {
    const app = new Hono<AppEnv>();
    app.route('/api/config', configRouter);
    return app.request('/api/config', {}, values as Partial<AppBindings>);
  }

  test('未設定では、匿名のアップロードを許可と返す。', async () => {
    const response = await requestConfig({});
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { allowAnonymousUpload: true });
  });

  test('`false` では、匿名のアップロードを不許可と返す。', async () => {
    const response = await requestConfig({ ALLOW_ANONYMOUS_UPLOAD: 'false' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { allowAnonymousUpload: false });
  });

  test('不正な値では、設定が不正であることを示して 500。', async () => {
    const response = await requestConfig({ ALLOW_ANONYMOUS_UPLOAD: 'no' });
    assert.equal(response.status, 500);
    const body = (await response.json()) as { error: { message: string } };
    assert.match(body.error.message, /設定が不正/);
    assert.doesNotMatch(body.error.message, /no\b/);
  });
});
