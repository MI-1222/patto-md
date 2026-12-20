/** サイト設定の解決と、サイト設定の取得 API の単体テスト。 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Hono } from 'hono';
import {
  InvalidSiteConfigError,
  resolveAllowAnonymousUpload,
  resolveEditProtectedFolders,
} from '../src/lib/policy/site-config.ts';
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

describe('resolveEditProtectedFolders', () => {
  test('未設定と空白だけの値では、編集を制限しない。', () => {
    assert.equal(resolveEditProtectedFolders({}), null);
    assert.equal(
      resolveEditProtectedFolders({ EDIT_PROTECTED_FOLDERS: '' }),
      null,
    );
    assert.equal(
      resolveEditProtectedFolders({ EDIT_PROTECTED_FOLDERS: '   ' }),
      null,
    );
  });

  test('カンマ区切りの slug を、空白を除き小文字にそろえ、重複を除いて解決。', () => {
    assert.deepEqual(
      resolveEditProtectedFolders({
        EDIT_PROTECTED_FOLDERS: ' Team , notes,team ',
      }),
      ['team', 'notes'],
    );
  });

  test('slug の形式が不正な値は、制限を外さずに例外。', () => {
    for (const value of [
      'team,',
      ',team',
      'a',
      'has space',
      'bad_slug',
      '日本語',
    ]) {
      assert.throws(
        () => resolveEditProtectedFolders({ EDIT_PROTECTED_FOLDERS: value }),
        InvalidSiteConfigError,
        `値「${value}」で例外にならず。`,
      );
    }
  });

  test('件数の上限を超える値は例外。', () => {
    const slugs = Array.from({ length: 21 }, (_, index) => `folder-${index}`);
    assert.throws(
      () =>
        resolveEditProtectedFolders({
          EDIT_PROTECTED_FOLDERS: slugs.join(','),
        }),
      InvalidSiteConfigError,
    );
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
    assert.deepEqual(await response.json(), {
      allowAnonymousUpload: true,
      editProtectedFolders: null,
    });
  });

  test('保護フォルダを指定した場合は、正規化した slug の一覧を返す。', async () => {
    const response = await requestConfig({
      EDIT_PROTECTED_FOLDERS: 'Team, notes',
    });
    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      editProtectedFolders: string[] | null;
    };
    assert.deepEqual(body.editProtectedFolders, ['team', 'notes']);
  });

  test('保護フォルダの値が不正な場合は、設定が不正であることを示して 500。', async () => {
    const response = await requestConfig({ EDIT_PROTECTED_FOLDERS: 'a b' });
    assert.equal(response.status, 500);
  });

  test('`false` では、匿名のアップロードを不許可と返す。', async () => {
    const response = await requestConfig({ ALLOW_ANONYMOUS_UPLOAD: 'false' });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      allowAnonymousUpload: false,
      editProtectedFolders: null,
    });
  });

  test('不正な値では、設定が不正であることを示して 500。', async () => {
    const response = await requestConfig({ ALLOW_ANONYMOUS_UPLOAD: 'no' });
    assert.equal(response.status, 500);
    const body = (await response.json()) as { error: { message: string } };
    assert.match(body.error.message, /設定が不正/);
    assert.doesNotMatch(body.error.message, /no\b/);
  });
});
