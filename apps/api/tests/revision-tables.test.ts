/**
 * リビジョン履歴のテーブルの制約の検査。
 *
 * 全マイグレーションを適用した SQLite に対して、既定値、CHECK 制約、一意制約、
 * 親の文書の削除との連動、インデックスの利用を確かめる。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { DatabaseSync } from 'node:sqlite';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 文書を 1 件追加する。 */
function insertDocument(sqlite: DatabaseSync, id: string): void {
  sqlite
    .prepare(
      'INSERT INTO documents (id, title, content_r2_key) VALUES (?, ?, ?)',
    )
    .run(id, `題名 ${id}`, `exp-7d/${id}.md`);
}

/** リビジョンを 1 件追加する。 */
function insertRevision(
  sqlite: DatabaseSync,
  documentId: string,
  revisionNumber: number,
  extra: {
    userId?: string | null;
    provider?: string | null;
    via?: string;
  } = {},
): void {
  sqlite
    .prepare(
      `INSERT INTO document_revisions
         (id, document_id, revision_number, title, content_r2_key, created_at,
          created_by_user_id, created_by_provider, created_via)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      `rev-${documentId}-${revisionNumber}`,
      documentId,
      revisionNumber,
      `題名 ${revisionNumber}`,
      `exp-7d/revisions/${documentId}/${revisionNumber}.md`,
      '2026-12-15T00:00:00.000Z',
      extra.userId ?? null,
      extra.provider ?? null,
      extra.via ?? 'api',
    );
}

describe('document_revisions テーブル', () => {
  test('既定値の挿入に成功。経路は api、実行者は無しになる。', () => {
    const { sqlite } = createSqliteD1();
    insertDocument(sqlite, 'doc-1');
    sqlite
      .prepare(
        `INSERT INTO document_revisions
           (id, document_id, revision_number, title, content_r2_key, created_at)
         VALUES ('rev-1', 'doc-1', 1, '題名', 'exp-7d/revisions/doc-1/1.md',
                 '2026-12-15T00:00:00.000Z')`,
      )
      .run();
    const row = sqlite
      .prepare('SELECT * FROM document_revisions WHERE id = ?')
      .get('rev-1');
    assert.equal(row?.created_via, 'api');
    assert.equal(row?.created_by_user_id, null);
    assert.equal(row?.created_by_provider, null);
    assert.equal(row?.created_at, '2026-12-15T00:00:00.000Z');
  });

  test('存在しない文書へのリビジョンの挿入の拒否に成功。', () => {
    const { sqlite } = createSqliteD1();
    assert.throws(() => insertRevision(sqlite, 'missing', 1), /FOREIGN KEY/);
  });

  test('同じ文書の同じ番号の重複の拒否に成功。別の文書なら同じ番号を使える。', () => {
    const { sqlite } = createSqliteD1();
    insertDocument(sqlite, 'doc-1');
    insertDocument(sqlite, 'doc-2');
    insertRevision(sqlite, 'doc-1', 1);
    assert.throws(() => insertRevision(sqlite, 'doc-1', 1), /UNIQUE/);
    insertRevision(sqlite, 'doc-2', 1);
  });

  test('番号が 1 未満の場合の拒否に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertDocument(sqlite, 'doc-1');
    assert.throws(() => insertRevision(sqlite, 'doc-1', 0), /CHECK/);
    assert.throws(() => insertRevision(sqlite, 'doc-1', -1), /CHECK/);
  });

  test('経路が api と mcp 以外の場合の拒否に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertDocument(sqlite, 'doc-1');
    insertRevision(sqlite, 'doc-1', 1, { via: 'mcp' });
    assert.throws(
      () => insertRevision(sqlite, 'doc-1', 2, { via: 'web' }),
      /CHECK/,
    );
  });

  test('実行者の識別子とプロバイダが片方だけの場合の拒否に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertDocument(sqlite, 'doc-1');
    insertRevision(sqlite, 'doc-1', 1, { userId: 'u1', provider: 'github' });
    assert.throws(
      () => insertRevision(sqlite, 'doc-1', 2, { userId: 'u1' }),
      /CHECK/,
    );
    assert.throws(
      () => insertRevision(sqlite, 'doc-1', 3, { provider: 'github' }),
      /CHECK/,
    );
  });

  test('文書の物理削除に伴うリビジョンの連動削除に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertDocument(sqlite, 'doc-1');
    insertDocument(sqlite, 'doc-2');
    insertRevision(sqlite, 'doc-1', 1);
    insertRevision(sqlite, 'doc-1', 2);
    insertRevision(sqlite, 'doc-2', 1);
    sqlite.prepare('DELETE FROM documents WHERE id = ?').run('doc-1');
    const count = sqlite
      .prepare('SELECT COUNT(*) AS n FROM document_revisions')
      .get();
    assert.equal(count?.n, 1);
  });

  test('文書の論理削除後のリビジョンの保持に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertDocument(sqlite, 'doc-1');
    insertRevision(sqlite, 'doc-1', 1);
    sqlite
      .prepare("UPDATE documents SET status = 'deleted' WHERE id = ?")
      .run('doc-1');
    const count = sqlite
      .prepare('SELECT COUNT(*) AS n FROM document_revisions')
      .get();
    assert.equal(count?.n, 1);
  });

  test('作成日時が無い場合の拒否に成功。', () => {
    const { sqlite } = createSqliteD1();
    insertDocument(sqlite, 'doc-1');
    assert.throws(
      () =>
        sqlite
          .prepare(
            `INSERT INTO document_revisions
               (id, document_id, revision_number, title, content_r2_key)
             VALUES ('rev-1', 'doc-1', 1, '題名', 'exp-7d/revisions/doc-1/1.md')`,
          )
          .run(),
      /NOT NULL/,
    );
  });

  test('新しい順の一覧と R2 キーの検索での索引の利用に成功。', () => {
    const { sqlite } = createSqliteD1();
    const listPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT revision_number FROM document_revisions WHERE document_id = ? ORDER BY revision_number DESC',
      )
      .all('doc-1');
    assert.ok(
      listPlan.some((row) =>
        String(row.detail).includes('idx_revisions_doc_rev'),
      ),
      JSON.stringify(listPlan),
    );
    assert.ok(
      listPlan.every((row) => !String(row.detail).includes('TEMP B-TREE')),
      JSON.stringify(listPlan),
    );
    const keyPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT id FROM document_revisions WHERE content_r2_key = ?',
      )
      .all('exp-7d/revisions/doc-1/1.md');
    assert.ok(
      keyPlan.some((row) =>
        String(row.detail).includes('idx_revisions_r2_key'),
      ),
      JSON.stringify(keyPlan),
    );
  });
});
