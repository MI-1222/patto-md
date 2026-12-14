/**
 * 文書を絞る条件 (`buildDocumentScope`) の検査。
 *
 * 束縛値の並びと、条件に含まれる語を確かめる。実際の絞り込みの結果は、一覧の API のテストで確かめる。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { FolderRecord } from '@patto-md/shared';
import { buildDocumentScope } from '../src/lib/document-scope.ts';

const NOW = '2026-12-14T00:00:00.000Z';
const FOLDER = { id: 'folder-1' } as FolderRecord;

const base = {
  mineUser: null,
  targetIds: [],
  folder: null,
  isFolderAdmin: false,
  nowIso: NOW,
};

describe('buildDocumentScope', () => {
  test('指定が無ければ、公開中で期限内の公開の文書に絞り、公開でないフォルダの文書を除く。', () => {
    const scope = buildDocumentScope(base);
    assert.deepEqual(scope.params, [NOW]);
    assert.match(scope.where, /d\.status = 'published'/);
    assert.match(scope.where, /d\.visibility = 'public'/);
    assert.match(scope.where, /f\.effective_visibility != 'public'/);
  });

  test('所有者を指定すると、その利用者の文書に絞り、公開状態と期限を問わない。', () => {
    const scope = buildDocumentScope({
      ...base,
      mineUser: { provider: 'github', providerUserId: '42' },
    });
    assert.deepEqual(scope.params, ['42', 'github']);
    assert.match(scope.where, /d\.status != 'deleted'/);
    assert.doesNotMatch(scope.where, /expires_at/);
    assert.doesNotMatch(scope.where, /visibility/);
  });

  test('フォルダを指定すると、フォルダの ID で絞り、公開でないフォルダの除外はしない。', () => {
    const scope = buildDocumentScope({ ...base, folder: FOLDER });
    assert.deepEqual(scope.params, [NOW, 'folder-1']);
    assert.match(scope.where, /d\.folder_id = \?$/);
    assert.doesNotMatch(scope.where, /f\.visibility/);
  });

  test('フォルダの管理者には、文書の公開範囲による絞り込みをしない。', () => {
    const scope = buildDocumentScope({
      ...base,
      folder: FOLDER,
      isFolderAdmin: true,
    });
    assert.doesNotMatch(scope.where, /d\.visibility/);
  });

  test('ID を指定すると、JSON 配列 1 個で束縛し、保護のフォルダの文書を除く。', () => {
    const scope = buildDocumentScope({ ...base, targetIds: ['a', 'b'] });
    assert.deepEqual(scope.params, [NOW, '["a","b"]']);
    assert.match(scope.where, /json_each\(\?\)/);
    assert.match(scope.where, /f\.effective_visibility = 'protected'/);
    assert.doesNotMatch(scope.where, /d\.visibility = 'public'/);
  });

  test('ID とフォルダを指定すると、保護のフォルダの除外はせず、フォルダの ID で絞る。', () => {
    const scope = buildDocumentScope({
      ...base,
      targetIds: ['a'],
      folder: FOLDER,
    });
    assert.deepEqual(scope.params, [NOW, '["a"]', 'folder-1']);
    assert.doesNotMatch(scope.where, /f\.visibility/);
  });

  test('所有者とフォルダを指定すると、所有者の文書のうち、そのフォルダのものに絞る。', () => {
    const scope = buildDocumentScope({
      ...base,
      mineUser: { provider: 'github', providerUserId: '42' },
      folder: FOLDER,
    });
    assert.deepEqual(scope.params, ['42', 'github', 'folder-1']);
    assert.match(scope.where, /d\.folder_id = \?$/);
  });

  test('所有者と ID の両方を指定しても、所有者の条件だけを使う。', () => {
    const scope = buildDocumentScope({
      ...base,
      mineUser: { provider: 'github', providerUserId: '42' },
      targetIds: ['a'],
    });
    assert.deepEqual(scope.params, ['42', 'github']);
  });
});
