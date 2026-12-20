/** 閲覧トークンの Cookie 抽出 (`extractViewTokenFromCookie`、`extractFolderViewTokenFromCookie`) の検査。 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  extractFolderViewTokenFromCookie,
  extractViewTokenFromCookie,
  getFolderPasscodeCookieName,
  getPasscodeCookieName,
} from '../src/lib/auth/view-token.ts';

/** 文書とフォルダの抽出関数を、同じ観点で検査するための組。 */
const extractors = [
  {
    label: '文書',
    cookieName: getPasscodeCookieName('abc123456789'),
    extract: (header: string | null | undefined) =>
      extractViewTokenFromCookie(header, 'abc123456789'),
  },
  {
    label: 'フォルダ',
    cookieName: getFolderPasscodeCookieName('folder-1'),
    extract: (header: string | null | undefined) =>
      extractFolderViewTokenFromCookie(header, 'folder-1'),
  },
];

for (const { label, cookieName, extract } of extractors) {
  describe(`${label}の閲覧トークンの Cookie 抽出`, () => {
    test('対象の Cookie の値を、パーセントエンコードを戻して取り出せること。', () => {
      const header = `other=1; ${cookieName}=${encodeURIComponent('a.b/c=')}; extra=2`;
      assert.equal(extract(header), 'a.b/c=');
    });

    test('値に生の = を含む場合は、そのまま取り出し、同名の Cookie が複数ある場合は最初のものだけを見ること。', () => {
      assert.equal(extract(`${cookieName}=a=b==`), 'a=b==');
      assert.equal(
        extract(`${cookieName}=first; ${cookieName}=second`),
        'first',
      );
      assert.equal(extract(`${cookieName}=; ${cookieName}=second`), null);
    });

    test('名前が部分一致するだけの Cookie は、取り出さないこと。', () => {
      assert.equal(
        extract(`x_${cookieName}=token; ${cookieName}x=token`),
        null,
      );
    });

    test('ヘッダーが無い、空、対象の Cookie が無い場合は、null を返すこと。', () => {
      assert.equal(extract(undefined), null);
      assert.equal(extract(null), null);
      assert.equal(extract(''), null);
      assert.equal(extract('other=1'), null);
    });

    test('値が空の Cookie は、null を返すこと。', () => {
      assert.equal(extract(`${cookieName}=`), null);
    });

    test('不正なパーセントエンコードの値は、例外を投げずに null を返すこと。', () => {
      assert.equal(extract(`${cookieName}=%E0%A4%A`), null);
      assert.equal(extract(`${cookieName}=%`), null);
    });
  });
}
