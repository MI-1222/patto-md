/**
 * 複数の文書のタグの一括取得 (`fetchTagsByDocument`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { fetchTagsByDocument } from '../src/lib/documents/document-tags.ts';
import { insertDocumentRow } from './helpers/document-rows.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 文書の作成日時。タグの `doc_created_at` は、これと一致させる。 */
const CREATED_AT = '2026-01-01T00:00:00.000Z';

/** 文書を 3 件と、そのタグを登録した D1 を作る。 */
function createDatabase() {
  const { db, sqlite } = createSqliteD1();
  for (const id of ['doc-a', 'doc-b', 'doc-c']) {
    insertDocumentRow(sqlite, {
      id,
      title: id,
      content_r2_key: `documents/${id}/index.md`,
      created_at: CREATED_AT,
    });
  }
  const insertTag = sqlite.prepare(
    `INSERT INTO document_tags (document_id, tag, doc_created_at)
     VALUES (?, ?, ?)`,
  );
  insertTag.run('doc-a', 'zeta', CREATED_AT);
  insertTag.run('doc-a', 'alpha', CREATED_AT);
  insertTag.run('doc-b', 'beta', CREATED_AT);
  return db;
}

describe('文書のタグの一括取得 (`fetchTagsByDocument`)', () => {
  test('文書ごとに、タグを昇順で返すこと。', async () => {
    const tags = await fetchTagsByDocument(createDatabase(), [
      'doc-a',
      'doc-b',
    ]);
    assert.deepStrictEqual(tags.get('doc-a'), ['alpha', 'zeta']);
    assert.deepStrictEqual(tags.get('doc-b'), ['beta']);
  });

  test('タグを持たない文書と、指定していない文書は、含めないこと。', async () => {
    const tags = await fetchTagsByDocument(createDatabase(), [
      'doc-b',
      'doc-c',
    ]);
    assert.deepStrictEqual([...tags.keys()], ['doc-b']);
  });

  test('文書の ID が空の場合は、問い合わせずに空の結果を返すこと。', async () => {
    const { db } = createSqliteD1({
      onQuery: () => {
        throw new Error('問い合わせは行わない想定。');
      },
    });
    const tags = await fetchTagsByDocument(db, []);
    assert.strictEqual(tags.size, 0);
  });
});
