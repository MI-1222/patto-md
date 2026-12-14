/**
 * フォルダごとのタグの種類の上限の検査。
 *
 * 全マイグレーションを適用した SQLite に対して、タグの付与、文書の移動、フォルダの移動が、
 * 祖先のフォルダの上限を超える場合に断られること、既存のタグが残ることを確かめる。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test, { describe } from 'node:test';
import { MAX_TAGS_PER_FOLDER } from '@patto-md/shared';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

const LIMIT_ERROR = /folder tag limit exceeded/;

/** 全マイグレーションを名前順に適用した、メモリ上の SQLite を作る。 */
function createDatabase(): DatabaseSync {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }
  return sqlite;
}

/** 公開のフォルダを追加する。親を指定すると、親の経路と深さから子の位置を決める。 */
function addFolder(
  sqlite: DatabaseSync,
  id: string,
  parentId: string | null,
  tagLimit: number | null = null,
): void {
  const parent = parentId
    ? (sqlite
        .prepare('SELECT path, depth FROM folders WHERE id = ?')
        .get(parentId) as { path: string; depth: number })
    : null;
  sqlite
    .prepare(
      `INSERT INTO folders
         (id, slug, title, owner_user_id, owner_provider, parent_id, path, depth,
          visibility, effective_visibility, tag_limit)
       VALUES (?, ?, ?, 'owner', 'github', ?, ?, ?, 'public', 'public', ?)`,
    )
    .run(
      id,
      `slug-${id}`,
      `題名 ${id}`,
      parentId,
      `${parent?.path ?? '/'}${id}/`,
      parent ? parent.depth + 1 : 0,
      tagLimit,
    );
}

/** 文書を追加する。フォルダを指定しなければ、どのフォルダにも属さない。 */
function addDocument(
  sqlite: DatabaseSync,
  id: string,
  folderId: string | null = null,
  status = 'published',
): void {
  sqlite
    .prepare(
      'INSERT INTO documents (id, title, content_r2_key, folder_id, status) VALUES (?, ?, ?, ?, ?)',
    )
    .run(id, `題名 ${id}`, `key-${id}`, folderId, status);
}

/** 文書へタグを付ける。 */
function addTag(sqlite: DatabaseSync, documentId: string, tag: string): void {
  sqlite
    .prepare(
      `INSERT INTO document_tags (document_id, tag, doc_created_at)
       SELECT ?, ?, created_at FROM documents WHERE id = ?`,
    )
    .run(documentId, tag, documentId);
}

/** 文書を別のフォルダへ移す。 */
function moveDocument(
  sqlite: DatabaseSync,
  documentId: string,
  folderId: string | null,
): void {
  sqlite
    .prepare('UPDATE documents SET folder_id = ? WHERE id = ?')
    .run(folderId, documentId);
}

/** フォルダを別の親の下へ移す。部分木の子孫は、このテストでは持たせない。 */
function moveFolder(
  sqlite: DatabaseSync,
  folderId: string,
  parentId: string | null,
): void {
  const parent = parentId
    ? (sqlite
        .prepare('SELECT path, depth FROM folders WHERE id = ?')
        .get(parentId) as { path: string; depth: number })
    : null;
  sqlite
    .prepare(
      'UPDATE folders SET parent_id = ?, path = ?, depth = ? WHERE id = ?',
    )
    .run(
      parentId,
      `${parent?.path ?? '/'}${folderId}/`,
      parent ? parent.depth + 1 : 0,
      folderId,
    );
}

describe('フォルダごとのタグの上限: 列の制約', () => {
  test('上限が 200 件以下の整数と NULL の保存に成功。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'a', null, 0);
    addFolder(sqlite, 'b', null, MAX_TAGS_PER_FOLDER);
    addFolder(sqlite, 'c', null, null);
    const rows = sqlite
      .prepare('SELECT id, tag_limit FROM folders ORDER BY id')
      .all();
    assert.deepEqual(
      rows.map((row) => row.tag_limit),
      [0, MAX_TAGS_PER_FOLDER, null],
    );
  });

  test('200 件を超える値と負の値の保存を拒否。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () => addFolder(sqlite, 'a', null, MAX_TAGS_PER_FOLDER + 1),
      /CHECK constraint failed/,
    );
    assert.throws(
      () => addFolder(sqlite, 'b', null, -1),
      /CHECK constraint failed/,
    );
  });
});

describe('フォルダごとのタグの上限: タグの付与', () => {
  test('上限に達したフォルダで、新しい種類のタグを断り、既存の種類のタグは許可。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'f', null, 2);
    addDocument(sqlite, 'd1', 'f');
    addDocument(sqlite, 'd2', 'f');
    addTag(sqlite, 'd1', 'a');
    addTag(sqlite, 'd1', 'b');

    assert.throws(() => addTag(sqlite, 'd2', 'c'), LIMIT_ERROR);
    addTag(sqlite, 'd2', 'a');
    const count = sqlite
      .prepare('SELECT COUNT(*) AS n FROM document_tags')
      .get() as { n: number };
    assert.equal(count.n, 3);
  });

  test('上限が 0 のフォルダでは、どのタグも断る。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'f', null, 0);
    addDocument(sqlite, 'd1', 'f');
    assert.throws(() => addTag(sqlite, 'd1', 'a'), LIMIT_ERROR);
  });

  test('上限が未設定のフォルダでは、既定の 200 件まで付けられ、201 件目を断る。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'f', null);
    addDocument(sqlite, 'd1', 'f');
    for (let index = 0; index < MAX_TAGS_PER_FOLDER; index++) {
      addTag(sqlite, 'd1', `tag-${index}`);
    }
    assert.throws(() => addTag(sqlite, 'd1', 'extra'), LIMIT_ERROR);
  });

  test('フォルダに属さない文書のタグは、上限の対象外。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'f', null, 0);
    addDocument(sqlite, 'free');
    addTag(sqlite, 'free', 'a');
    addTag(sqlite, 'free', 'b');
  });

  test('子孫のフォルダの文書のタグを、祖先の上限に数える。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'root', null, 2);
    addFolder(sqlite, 'child1', 'root');
    addFolder(sqlite, 'child2', 'root');
    addDocument(sqlite, 'd1', 'child1');
    addDocument(sqlite, 'd2', 'child2');
    addDocument(sqlite, 'd3', 'root');
    addTag(sqlite, 'd1', 'a');
    addTag(sqlite, 'd2', 'b');

    assert.throws(() => addTag(sqlite, 'd3', 'c'), LIMIT_ERROR);
    assert.throws(() => addTag(sqlite, 'd1', 'c'), LIMIT_ERROR);
    addTag(sqlite, 'd3', 'a');
    addTag(sqlite, 'd1', 'b');
  });

  test('子の上限が緩くても、祖先の上限に達していれば断る。子の上限は、子の部分木だけを数える。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'root', null, 3);
    addFolder(sqlite, 'child', 'root', 1);
    addFolder(sqlite, 'other', 'root');
    addDocument(sqlite, 'dc', 'child');
    addDocument(sqlite, 'do', 'other');
    addTag(sqlite, 'do', 'x');
    addTag(sqlite, 'do', 'y');
    addTag(sqlite, 'dc', 'a');

    // 子の上限 (1 件) に達している。
    assert.throws(() => addTag(sqlite, 'dc', 'b'), LIMIT_ERROR);
    // 兄弟のフォルダは、子の上限の対象外。ただし、根の上限 (3 件) には数える。
    assert.throws(() => addTag(sqlite, 'do', 'z'), LIMIT_ERROR);
    addTag(sqlite, 'do', 'a');
  });

  test('上限を今の種類の数より下げても、今のタグは残り、新しい種類だけを断る。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'f', null);
    addDocument(sqlite, 'd1', 'f');
    addTag(sqlite, 'd1', 'a');
    addTag(sqlite, 'd1', 'b');
    addTag(sqlite, 'd1', 'c');

    sqlite.prepare('UPDATE folders SET tag_limit = 1 WHERE id = ?').run('f');

    const rows = sqlite
      .prepare('SELECT tag FROM document_tags ORDER BY tag')
      .all();
    assert.deepEqual(
      rows.map((row) => row.tag),
      ['a', 'b', 'c'],
    );
    addDocument(sqlite, 'd2', 'f');
    addTag(sqlite, 'd2', 'a');
    assert.throws(() => addTag(sqlite, 'd2', 'd'), LIMIT_ERROR);
  });

  test('削除済みの文書のタグは、種類の数に数えない。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'f', null, 1);
    addDocument(sqlite, 'gone', 'f', 'deleted');
    addDocument(sqlite, 'live', 'f');
    addTag(sqlite, 'gone', 'a');
    addTag(sqlite, 'live', 'b');
    assert.throws(() => addTag(sqlite, 'live', 'c'), LIMIT_ERROR);
  });

  test('期限切れで削除前の文書のタグは、種類の数に数える。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'f', null, 1);
    addDocument(sqlite, 'expired', 'f');
    sqlite
      .prepare("UPDATE documents SET expires_at = '2000-01-01T00:00:00.000Z'")
      .run();
    addDocument(sqlite, 'live', 'f');
    addTag(sqlite, 'expired', 'a');
    assert.throws(() => addTag(sqlite, 'live', 'b'), LIMIT_ERROR);
  });

  test('batch の途中で断られると、同じ batch の書き込みを巻き戻す。', async () => {
    const { db, sqlite } = createSqliteD1();
    addFolder(sqlite, 'f', null, 1);
    addDocument(sqlite, 'd1', 'f');
    const insertTag = (tag: string) =>
      db
        .prepare(
          `INSERT INTO document_tags (document_id, tag, doc_created_at)
           SELECT ?, ?, created_at FROM documents WHERE id = ?`,
        )
        .bind('d1', tag, 'd1');
    await assert.rejects(
      db.batch([insertTag('a'), insertTag('b')]),
      LIMIT_ERROR,
    );
    const count = sqlite
      .prepare('SELECT COUNT(*) AS n FROM document_tags')
      .get() as { n: number };
    assert.equal(count.n, 0);
  });
});

describe('フォルダごとのタグの上限: 文書の移動', () => {
  test('移動先の祖先の上限を超える種類が増える場合は断り、移動前のフォルダへ残る。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'src', null);
    addFolder(sqlite, 'dest', null, 1);
    addDocument(sqlite, 'resident', 'dest');
    addDocument(sqlite, 'mover', 'src');
    addTag(sqlite, 'resident', 'a');
    addTag(sqlite, 'mover', 'b');

    assert.throws(() => moveDocument(sqlite, 'mover', 'dest'), LIMIT_ERROR);
    const row = sqlite
      .prepare('SELECT folder_id FROM documents WHERE id = ?')
      .get('mover');
    assert.equal(row?.folder_id, 'src');
  });

  test('移動先にすでにある種類だけなら、上限に達していても移動できる。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'src', null);
    addFolder(sqlite, 'dest', null, 1);
    addDocument(sqlite, 'resident', 'dest');
    addDocument(sqlite, 'mover', 'src');
    addTag(sqlite, 'resident', 'a');
    addTag(sqlite, 'mover', 'a');
    moveDocument(sqlite, 'mover', 'dest');
  });

  test('タグの無い文書の移動と、フォルダの外へ出す移動は、上限に達していても許可。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'dest', null, 1);
    addDocument(sqlite, 'resident', 'dest');
    addTag(sqlite, 'resident', 'a');
    addDocument(sqlite, 'plain');
    addDocument(sqlite, 'inside', 'dest');
    addTag(sqlite, 'inside', 'a');
    moveDocument(sqlite, 'plain', 'dest');
    moveDocument(sqlite, 'inside', null);
    const row = sqlite
      .prepare('SELECT folder_id FROM documents WHERE id = ?')
      .get('inside');
    assert.equal(row?.folder_id, null);
  });

  test('同じ祖先の部分木の中での移動は、上限を超えていても許可。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'root', null);
    addFolder(sqlite, 'c1', 'root');
    addFolder(sqlite, 'c2', 'root');
    addDocument(sqlite, 'd1', 'c1');
    addTag(sqlite, 'd1', 'a');
    addTag(sqlite, 'd1', 'b');
    sqlite.prepare('UPDATE folders SET tag_limit = 1 WHERE id = ?').run('root');
    moveDocument(sqlite, 'd1', 'c2');
  });

  test('移動先の子フォルダには入るが、祖先の上限を超える移動は、祖先の上限で断る。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'root', null, 1);
    addFolder(sqlite, 'child', 'root');
    addDocument(sqlite, 'resident', 'root');
    addDocument(sqlite, 'mover');
    addTag(sqlite, 'resident', 'a');
    addTag(sqlite, 'mover', 'b');
    assert.throws(() => moveDocument(sqlite, 'mover', 'child'), LIMIT_ERROR);
  });

  test('移動の前にタグを外しておけば、移動に成功。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'dest', null, 1);
    addDocument(sqlite, 'resident', 'dest');
    addDocument(sqlite, 'mover');
    addTag(sqlite, 'resident', 'a');
    addTag(sqlite, 'mover', 'b');
    sqlite
      .prepare('DELETE FROM document_tags WHERE document_id = ?')
      .run('mover');
    moveDocument(sqlite, 'mover', 'dest');
    addTag(sqlite, 'mover', 'a');
  });
});

describe('フォルダごとのタグの上限: フォルダの移動', () => {
  test('移動先の祖先の上限を超える種類が増える場合は断る。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'dest', null, 1);
    addFolder(sqlite, 'moving', null);
    addDocument(sqlite, 'resident', 'dest');
    addDocument(sqlite, 'inside', 'moving');
    addTag(sqlite, 'resident', 'a');
    addTag(sqlite, 'inside', 'b');

    assert.throws(() => moveFolder(sqlite, 'moving', 'dest'), LIMIT_ERROR);
    const row = sqlite
      .prepare('SELECT parent_id FROM folders WHERE id = ?')
      .get('moving');
    assert.equal(row?.parent_id, null);
  });

  test('移動先にすでにある種類だけなら、移動に成功。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'dest', null, 1);
    addFolder(sqlite, 'moving', null);
    addDocument(sqlite, 'resident', 'dest');
    addDocument(sqlite, 'inside', 'moving');
    addTag(sqlite, 'resident', 'a');
    addTag(sqlite, 'inside', 'a');
    moveFolder(sqlite, 'moving', 'dest');
  });

  test('移動先の上位の祖先の上限も検査する。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'root', null, 1);
    addFolder(sqlite, 'mid', 'root');
    addFolder(sqlite, 'moving', null);
    addDocument(sqlite, 'resident', 'root');
    addDocument(sqlite, 'inside', 'moving');
    addTag(sqlite, 'resident', 'a');
    addTag(sqlite, 'inside', 'b');
    assert.throws(() => moveFolder(sqlite, 'moving', 'mid'), LIMIT_ERROR);
  });

  test('最上位へ移す場合と、親が変わらない更新は、検査の対象外。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'root', null);
    addFolder(sqlite, 'child', 'root');
    addDocument(sqlite, 'inside', 'child');
    addTag(sqlite, 'inside', 'a');
    sqlite.prepare('UPDATE folders SET tag_limit = 0 WHERE id = ?').run('root');
    sqlite
      .prepare('UPDATE folders SET parent_id = ? WHERE id = ?')
      .run('root', 'child');
    moveFolder(sqlite, 'child', null);
  });

  test('移す部分木にタグが無ければ、上限に達していても移動に成功。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'dest', null, 0);
    addFolder(sqlite, 'moving', null);
    addDocument(sqlite, 'inside', 'moving');
    moveFolder(sqlite, 'moving', 'dest');
  });

  test('移す部分木の子孫のフォルダの文書のタグも、種類の数に含める。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'dest', null, 1);
    addFolder(sqlite, 'moving', null);
    addFolder(sqlite, 'grandchild', 'moving');
    addDocument(sqlite, 'deep', 'grandchild');
    addDocument(sqlite, 'resident', 'dest');
    addTag(sqlite, 'resident', 'a');
    addTag(sqlite, 'deep', 'b');
    assert.throws(() => moveFolder(sqlite, 'moving', 'dest'), LIMIT_ERROR);
  });

  test('移す部分木の削除済みの文書のタグは、種類の数に含めない。', () => {
    const sqlite = createDatabase();
    addFolder(sqlite, 'dest', null, 1);
    addFolder(sqlite, 'moving', null);
    addDocument(sqlite, 'gone', 'moving', 'deleted');
    addDocument(sqlite, 'resident', 'dest');
    addTag(sqlite, 'resident', 'a');
    addTag(sqlite, 'gone', 'b');
    moveFolder(sqlite, 'moving', 'dest');
  });
});
