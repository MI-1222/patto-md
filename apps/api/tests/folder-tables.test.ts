/**
 * フォルダ・タグ・エイリアスのテーブルの制約の検査。
 *
 * 全マイグレーションを適用した SQLite に対して、主キー、外部キー、CHECK 制約、
 * slug と別名の衝突、既存の文書への影響、インデックスの利用を確かめる。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test, { describe } from 'node:test';
import { getSubtreePathRange, MAX_FOLDER_DEPTH } from '@patto-md/shared';

/** 全マイグレーションを名前順に適用した、メモリ上の SQLite を作る。 */
function createDatabase(): DatabaseSync {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }
  return sqlite;
}

/**
 * 最上位のフォルダを 1 件追加する。経路、深さ、継承の結果は、公開範囲から決める。
 * 公開範囲が不正な値の場合は、その値のまま挿入して、制約の検査に回す。
 */
function insertFolder(
  sqlite: DatabaseSync,
  id: string,
  slug: string,
  extra: { visibility?: string; acceptSubmissions?: number } = {},
): void {
  const visibility = extra.visibility ?? 'public';
  sqlite
    .prepare(
      `INSERT INTO folders
         (id, slug, title, path, depth, visibility, effective_visibility,
          access_root_id, accept_submissions)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    )
    .run(
      id,
      slug,
      `題名 ${slug}`,
      `/${id}/`,
      visibility,
      visibility,
      visibility === 'protected' ? id : null,
      extra.acceptSubmissions ?? 0,
    );
}

/** 所有者のある最上位のフォルダを 1 件追加する。子フォルダの親に使う。 */
function insertOwnedTopLevelFolder(
  sqlite: DatabaseSync,
  id: string,
  ownerUserId: string,
  visibility = 'public',
): void {
  sqlite
    .prepare(
      `INSERT INTO folders
         (id, slug, title, path, depth, visibility, effective_visibility,
          access_root_id, owner_user_id, owner_provider)
       VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, 'github')`,
    )
    .run(
      id,
      `slug-${id}`,
      `題名 ${id}`,
      `/${id}/`,
      visibility,
      visibility,
      visibility === 'protected' ? id : null,
      ownerUserId,
    );
}

/** 親を持つフォルダを 1 件追加する。列の値は、呼び出し側が決める。所有者は、既定で `owner`。 */
function insertChildFolder(
  sqlite: DatabaseSync,
  row: {
    id: string;
    parentId: string | null;
    path: string;
    depth: number;
    visibility?: string;
    effectiveVisibility?: string;
    accessRootId?: string | null;
    ownerUserId?: string | null;
  },
): void {
  sqlite
    .prepare(
      `INSERT INTO folders
         (id, slug, title, parent_id, path, depth, visibility, effective_visibility,
          access_root_id, owner_user_id, owner_provider)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.id,
      `slug-${row.id}`,
      `題名 ${row.id}`,
      row.parentId,
      row.path,
      row.depth,
      row.visibility ?? 'public',
      row.effectiveVisibility ?? row.visibility ?? 'public',
      row.accessRootId ?? null,
      row.ownerUserId === undefined ? 'owner' : row.ownerUserId,
      'github',
    );
}

/** 文書を 1 件追加する。 */
function insertDocument(
  sqlite: DatabaseSync,
  id: string,
  folderId: string | null = null,
): void {
  sqlite
    .prepare(
      'INSERT INTO documents (id, title, content_r2_key, folder_id) VALUES (?, ?, ?, ?)',
    )
    .run(id, `題名 ${id}`, `exp-7d/${id}.md`, folderId);
}

describe('folders テーブル', () => {
  test('既定値の挿入に成功。公開、投稿の受付なし、所有者なしになる。', () => {
    const sqlite = createDatabase();
    sqlite
      .prepare(
        "INSERT INTO folders (id, slug, title, path, depth, effective_visibility) VALUES (?, ?, ?, ?, 0, 'public')",
      )
      .run('folder-1', 'team-notes', '題名', '/folder-1/');
    const row = sqlite
      .prepare('SELECT * FROM folders WHERE id = ?')
      .get('folder-1');
    assert.equal(row?.visibility, 'public');
    assert.equal(row?.effective_visibility, 'public');
    assert.equal(row?.parent_id, null);
    assert.equal(row?.access_root_id, null);
    assert.equal(row?.accept_submissions, 0);
    assert.equal(row?.owner_user_id, null);
    assert.equal(row?.owner_provider, null);
    assert.equal(row?.passcode_hash, null);
    assert.equal(row?.edit_token_hash, null);
    assert.ok(row?.created_at);
    assert.ok(row?.updated_at);
  });

  test('大文字を含む slug の挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () => insertFolder(sqlite, 'folder-1', 'Team-Notes'),
      /CHECK/,
    );
  });

  test('id が null の挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        sqlite
          .prepare(
            "INSERT INTO folders (id, slug, title, path, depth, effective_visibility) VALUES (?, ?, ?, ?, 0, 'public')",
          )
          .run(null, 'team-notes', '題名', '/x/'),
      /NOT NULL/,
    );
  });

  test('同じ slug の挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    assert.throws(
      () => insertFolder(sqlite, 'folder-2', 'team-notes'),
      /UNIQUE/,
    );
  });

  test('実効の公開範囲に範囲外の値を指定した挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        sqlite
          .prepare(
            `INSERT INTO folders (id, slug, title, path, depth, effective_visibility)
             VALUES ('a', 'aaa', '題名', '/a/', 0, 'x')`,
          )
          .run(),
      /CHECK/,
    );
  });

  test('公開範囲に範囲外の値を指定した挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () => insertFolder(sqlite, 'folder-1', 'team-notes', { visibility: 'x' }),
      /CHECK/,
    );
  });

  test('投稿の受付に 0 と 1 以外を指定した挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        insertFolder(sqlite, 'folder-1', 'team-notes', {
          acceptSubmissions: 2,
        }),
      /CHECK/,
    );
  });

  test('3 種類の公開範囲すべての挿入に成功。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'f1', 'aaa', { visibility: 'public' });
    insertFolder(sqlite, 'f2', 'bbb', { visibility: 'unlisted' });
    insertFolder(sqlite, 'f3', 'ccc', { visibility: 'protected' });
    const count = sqlite.prepare('SELECT COUNT(*) AS n FROM folders').get();
    assert.equal(count?.n, 3);
  });
});

describe('folders テーブルの階層', () => {
  test('最上位のフォルダの経路が、自分の ID と一致しない挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        sqlite
          .prepare(
            "INSERT INTO folders (id, slug, title, path, depth, effective_visibility) VALUES (?, ?, ?, ?, 0, 'public')",
          )
          .run('a', 'aaa', '題名', '/other/'),
      /CHECK/,
    );
  });

  test('親の無いフォルダの経路が、複数の段を持つ挿入に失敗。', () => {
    const sqlite = createDatabase();
    // 経路の末尾と深さは整合するが、親が無いのに経路が 2 段ある。
    assert.throws(
      () =>
        sqlite
          .prepare(
            "INSERT INTO folders (id, slug, title, path, depth, effective_visibility) VALUES (?, ?, ?, ?, 1, 'public')",
          )
          .run('a', 'aaa', '題名', '/x/a/'),
      /CHECK/,
    );
  });

  test('最上位のフォルダの深さが 0 でない挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        sqlite
          .prepare(
            "INSERT INTO folders (id, slug, title, path, depth, effective_visibility) VALUES (?, ?, ?, ?, 1, 'public')",
          )
          .run('a', 'aaa', '題名', '/a/'),
      /CHECK/,
    );
  });

  test('最上位の保護のフォルダの、パスコードの境界が自分でない挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        sqlite
          .prepare(
            `INSERT INTO folders (id, slug, title, path, depth, visibility, effective_visibility)
             VALUES (?, ?, ?, ?, 0, 'protected', 'protected')`,
          )
          .run('a', 'aaa', '題名', '/a/'),
      /CHECK/,
    );
  });

  test('最上位のフォルダの実効の公開範囲が、自分の公開範囲と違う挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        sqlite
          .prepare(
            `INSERT INTO folders (id, slug, title, path, depth, visibility, effective_visibility)
             VALUES (?, ?, ?, ?, 0, 'public', 'unlisted')`,
          )
          .run('a', 'aaa', '題名', '/a/'),
      /CHECK/,
    );
  });

  test('子フォルダの挿入に成功。実効の公開範囲と、パスコードの境界を親から引き継げる。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner', 'protected');
    insertChildFolder(sqlite, {
      id: 'b',
      parentId: 'a',
      path: '/a/b/',
      depth: 1,
      visibility: 'public',
      effectiveVisibility: 'protected',
      accessRootId: 'a',
    });
    const row = sqlite.prepare('SELECT * FROM folders WHERE id = ?').get('b');
    assert.equal(row?.parent_id, 'a');
    assert.equal(row?.effective_visibility, 'protected');
    assert.equal(row?.access_root_id, 'a');
  });

  test('所有者の無い子フォルダ (匿名のフォルダの階層) の挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 1,
          ownerUserId: null,
        }),
      /CHECK|same owner/,
    );
  });

  test('深さが経路の段数と食い違う子フォルダの挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 2,
        }),
      /CHECK/,
    );
  });

  test('深さが 0 の子フォルダの挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/b/',
          depth: 0,
        }),
      /CHECK/,
    );
  });

  test('深さが上限の 10 段目になる子フォルダの挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'f0', 'owner');
    let path = '/f0/';
    for (let depth = 1; depth < MAX_FOLDER_DEPTH; depth += 1) {
      path += `f${depth}/`;
      insertChildFolder(sqlite, {
        id: `f${depth}`,
        parentId: `f${depth - 1}`,
        path,
        depth,
      });
    }
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'f10',
          parentId: `f${MAX_FOLDER_DEPTH - 1}`,
          path: `${path}f10/`,
          depth: MAX_FOLDER_DEPTH,
        }),
      /CHECK/,
    );
  });

  test('実効の公開範囲が、自分の公開範囲より緩い挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 1,
          visibility: 'unlisted',
          effectiveVisibility: 'public',
        }),
      /CHECK/,
    );
  });

  test('実効の公開範囲が保護なのに、パスコードの境界が無い挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 1,
          effectiveVisibility: 'protected',
        }),
      /CHECK/,
    );
  });

  test('保護でない実効の公開範囲に、パスコードの境界がある挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 1,
          accessRootId: 'a',
        }),
      /CHECK/,
    );
  });

  test('保護の子フォルダのパスコードの境界が、自分でない挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner', 'protected');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 1,
          visibility: 'protected',
          effectiveVisibility: 'protected',
          accessRootId: 'a',
        }),
      /CHECK/,
    );
  });

  test('匿名のフォルダを親にした、所有者のある子フォルダの挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'a', 'aaa');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 1,
        }),
      /same owner/,
    );
  });

  test('別の所有者のフォルダを親にした子フォルダの挿入に失敗。', () => {
    const sqlite = createDatabase();
    sqlite
      .prepare(
        `INSERT INTO folders (id, slug, title, path, depth, effective_visibility, owner_user_id, owner_provider)
         VALUES ('a', 'aaa', '題名', '/a/', 0, 'public', 'other', 'github')`,
      )
      .run();
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 1,
        }),
      /same owner/,
    );
  });

  test('子フォルダの親を、別の所有者のフォルダへ付け替える更新に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    insertOwnedTopLevelFolder(sqlite, 'x', 'other');
    insertChildFolder(sqlite, {
      id: 'b',
      parentId: 'a',
      path: '/a/b/',
      depth: 1,
    });
    assert.throws(
      () =>
        sqlite
          .prepare('UPDATE folders SET parent_id = ? WHERE id = ?')
          .run('x', 'b'),
      /same owner/,
    );
  });

  test('自分自身を親にする挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'b',
          path: '/b/',
          depth: 0,
        }),
      /CHECK|FOREIGN KEY|same owner/,
    );
  });

  test('経路の末尾の段が、自分の ID を含むだけの子フォルダの挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/xb/',
          depth: 1,
        }),
      /CHECK/,
    );
  });

  test('所有者のプロバイダが親と違う子フォルダの挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        sqlite
          .prepare(
            `INSERT INTO folders (id, slug, title, parent_id, path, depth, effective_visibility, owner_user_id, owner_provider)
             VALUES ('b', 'slug-b', '題名', 'a', '/a/b/', 1, 'public', 'owner', 'discord')`,
          )
          .run(),
      /same owner/,
    );
  });

  test('子を持つフォルダの所有者の変更に失敗。子の無いフォルダの所有者の変更に成功。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    insertOwnedTopLevelFolder(sqlite, 'z', 'owner');
    insertChildFolder(sqlite, {
      id: 'b',
      parentId: 'a',
      path: '/a/b/',
      depth: 1,
    });
    assert.throws(
      () =>
        sqlite
          .prepare('UPDATE folders SET owner_user_id = NULL WHERE id = ?')
          .run('a'),
      /cannot change owner/,
    );
    assert.throws(
      () =>
        sqlite
          .prepare("UPDATE folders SET owner_provider = 'discord' WHERE id = ?")
          .run('a'),
      /cannot change owner/,
    );
    sqlite
      .prepare("UPDATE folders SET owner_user_id = 'other' WHERE id = ?")
      .run('z');
  });

  test('実効の公開範囲の列には、既定値が無い。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        sqlite
          .prepare(
            'INSERT INTO folders (id, slug, title, path, depth) VALUES (?, ?, ?, ?, 0)',
          )
          .run('a', 'aaa', '題名', '/a/'),
      /NOT NULL/,
    );
  });

  test('子フォルダの親を、自分自身へ付け替える更新に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    insertChildFolder(sqlite, {
      id: 'b',
      parentId: 'a',
      path: '/a/b/',
      depth: 1,
    });
    assert.throws(
      () =>
        sqlite
          .prepare('UPDATE folders SET parent_id = ? WHERE id = ?')
          .run('b', 'b'),
      /CHECK/,
    );
  });

  test('子フォルダの所有者を、親と違う値へ変える更新に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    insertChildFolder(sqlite, {
      id: 'b',
      parentId: 'a',
      path: '/a/b/',
      depth: 1,
    });
    assert.throws(
      () =>
        sqlite
          .prepare("UPDATE folders SET owner_user_id = 'other' WHERE id = ?")
          .run('b'),
      /same owner/,
    );
  });

  test('保護された最上位のフォルダ (自分を境界にする行) の削除に成功。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'a', 'aaa', { visibility: 'protected' });
    sqlite.prepare('DELETE FROM folders WHERE id = ?').run('a');
    const count = sqlite.prepare('SELECT COUNT(*) AS n FROM folders').get();
    assert.equal(count?.n, 0);
  });

  test('経路が自分の ID で終わらない子フォルダの挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/zzz/',
          depth: 1,
        }),
      /CHECK/,
    );
  });

  test('保護でない子フォルダが、自分をパスコードの境界にする挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 1,
          effectiveVisibility: 'protected',
          accessRootId: 'b',
        }),
      /CHECK/,
    );
  });

  test('存在しないフォルダをパスコードの境界にする挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'a',
          path: '/a/b/',
          depth: 1,
          effectiveVisibility: 'protected',
          accessRootId: 'missing',
        }),
      /FOREIGN KEY/,
    );
  });

  test('パスコードの境界の列は、索引で引ける。', () => {
    const sqlite = createDatabase();
    const plan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT id FROM folders WHERE access_root_id = ?',
      )
      .all('a')
      .map((row) => String(row.detail))
      .join('\n');
    assert.match(plan, /idx_folders_access_root/);
  });

  test('存在しない親の指定に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        insertChildFolder(sqlite, {
          id: 'b',
          parentId: 'missing',
          path: '/missing/b/',
          depth: 1,
        }),
      /FOREIGN KEY|same owner/,
    );
  });

  test('子フォルダが残る親の削除に失敗。子を消した後の削除に成功。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    insertChildFolder(sqlite, {
      id: 'b',
      parentId: 'a',
      path: '/a/b/',
      depth: 1,
    });
    assert.throws(
      () => sqlite.prepare('DELETE FROM folders WHERE id = ?').run('a'),
      /FOREIGN KEY/,
    );
    sqlite.prepare('DELETE FROM folders WHERE id = ?').run('b');
    sqlite.prepare('DELETE FROM folders WHERE id = ?').run('a');
  });

  test('経路の範囲検索が、部分木だけを索引で引く。', () => {
    const sqlite = createDatabase();
    insertOwnedTopLevelFolder(sqlite, 'a', 'owner');
    insertChildFolder(sqlite, {
      id: 'b',
      parentId: 'a',
      path: '/a/b/',
      depth: 1,
    });
    insertChildFolder(sqlite, {
      id: 'c',
      parentId: 'b',
      path: '/a/b/c/',
      depth: 2,
    });
    // 同じ接頭辞を持つ兄弟は、範囲に含まれない。
    insertChildFolder(sqlite, {
      id: 'bb',
      parentId: 'a',
      path: '/a/bb/',
      depth: 1,
    });
    const { lower, upper } = getSubtreePathRange('/a/b/');
    const rows = sqlite
      .prepare(
        'SELECT id FROM folders WHERE path >= ? AND path < ? ORDER BY id',
      )
      .all(lower, upper);
    assert.deepEqual(
      rows.map((row) => row.id),
      ['b', 'c'],
    );
    const plan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT id FROM folders WHERE path >= ? AND path < ?',
      )
      .all(lower, upper)
      .map((row) => String(row.detail))
      .join('\n');
    assert.match(plan, /SEARCH folders USING .*INDEX/);
  });
});

describe('folder_aliases テーブル', () => {
  test('別名の挿入に成功。同じ別名の挿入には失敗。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    insertFolder(sqlite, 'folder-2', 'other');
    const insert = sqlite.prepare(
      'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
    );
    insert.run('old-name', 'folder-1');
    assert.throws(() => insert.run('old-name', 'folder-2'), /UNIQUE|PRIMARY/);
  });

  test('存在しないフォルダへの別名の挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        sqlite
          .prepare(
            'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
          )
          .run('old-name', 'missing'),
      /FOREIGN KEY/,
    );
  });

  test('フォルダの削除で別名も削除される。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    sqlite
      .prepare(
        'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
      )
      .run('old-name', 'folder-1');
    sqlite.prepare('DELETE FROM folders WHERE id = ?').run('folder-1');
    const count = sqlite
      .prepare('SELECT COUNT(*) AS n FROM folder_aliases')
      .get();
    assert.equal(count?.n, 0);
  });

  test('別名が null の挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    assert.throws(
      () =>
        sqlite
          .prepare(
            'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
          )
          .run(null, 'folder-1'),
      /NOT NULL/,
    );
  });

  test('大文字を含む別名の挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    assert.throws(
      () =>
        sqlite
          .prepare(
            'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
          )
          .run('Old-Name', 'folder-1'),
      /CHECK/,
    );
  });

  test('フォルダの slug と同じ別名の挿入に失敗。自身の slug でも失敗。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    insertFolder(sqlite, 'folder-2', 'other');
    const insert = sqlite.prepare(
      'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
    );
    assert.throws(() => insert.run('team-notes', 'folder-2'), /conflicts/);
    assert.throws(() => insert.run('team-notes', 'folder-1'), /conflicts/);
  });

  test('別名を別のフォルダの slug へ変更する更新に失敗。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    sqlite
      .prepare(
        'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
      )
      .run('old-name', 'folder-1');
    assert.throws(
      () =>
        sqlite
          .prepare(
            'UPDATE folder_aliases SET alias_slug = ? WHERE alias_slug = ?',
          )
          .run('team-notes', 'old-name'),
      /conflicts/,
    );
  });

  test('既存の別名と同じ slug のフォルダの挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    sqlite
      .prepare(
        'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
      )
      .run('old-name', 'folder-1');
    assert.throws(
      () => insertFolder(sqlite, 'folder-2', 'old-name'),
      /conflicts/,
    );
  });

  test('フォルダの slug を既存の別名へ改名する更新に失敗。別名でない値への改名に成功。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    insertFolder(sqlite, 'folder-2', 'other');
    sqlite
      .prepare(
        'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
      )
      .run('old-name', 'folder-1');
    const rename = sqlite.prepare('UPDATE folders SET slug = ? WHERE id = ?');
    assert.throws(() => rename.run('old-name', 'folder-2'), /conflicts/);
    rename.run('renamed', 'folder-2');
  });
});

/** 文書にタグを付ける。文書の作成日時を、並べ替え用の列へ写す。 */
function insertTag(sqlite: DatabaseSync, documentId: string, tag: string) {
  const result = sqlite
    .prepare(
      `INSERT INTO document_tags (document_id, tag, doc_created_at)
       SELECT ?, ?, created_at FROM documents WHERE id = ?`,
    )
    .run(documentId, tag, documentId);
  assert.equal(Number(result.changes), 1, '文書が存在しません。');
}

describe('document_tags テーブル', () => {
  test('同じ文書への同じタグの重複に失敗。別の文書には付けられる。', () => {
    const sqlite = createDatabase();
    insertDocument(sqlite, 'doc-1');
    insertDocument(sqlite, 'doc-2');
    insertTag(sqlite, 'doc-1', 'メモ');
    assert.throws(() => insertTag(sqlite, 'doc-1', 'メモ'), /UNIQUE|PRIMARY/);
    insertTag(sqlite, 'doc-2', 'メモ');
  });

  test('存在しない文書へのタグの挿入に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () =>
        sqlite
          .prepare(
            'INSERT INTO document_tags (document_id, tag, doc_created_at) VALUES (?, ?, ?)',
          )
          .run('missing', 'メモ', '2026-01-01T00:00:00.000Z'),
      /FOREIGN KEY|doc_created_at/,
    );
  });

  test('document_id は文書への外部キーで、文書の削除に連動して削除する。', () => {
    const sqlite = createDatabase();
    const keys = sqlite
      .prepare("PRAGMA foreign_key_list('document_tags')")
      .all();
    assert.equal(keys.length, 1);
    assert.equal(keys[0].table, 'documents');
    assert.equal(keys[0].from, 'document_id');
    assert.equal(keys[0].on_delete, 'CASCADE');
  });

  test('doc_created_at は NOT NULL で、写しが無いタグの挿入に失敗。', () => {
    const sqlite = createDatabase();
    const column = sqlite
      .prepare("PRAGMA table_info('document_tags')")
      .all()
      .find((row) => row.name === 'doc_created_at');
    assert.equal(column?.notnull, 1);
    insertDocument(sqlite, 'doc-1');
    assert.throws(
      () =>
        sqlite
          .prepare('INSERT INTO document_tags (document_id, tag) VALUES (?, ?)')
          .run('doc-1', 'メモ'),
      /NOT NULL|doc_created_at/,
    );
  });

  test('タグの doc_created_at を、文書の作成日時と食い違う値へ更新できない。', () => {
    const sqlite = createDatabase();
    insertDocument(sqlite, 'doc-1');
    insertTag(sqlite, 'doc-1', 'メモ');
    assert.throws(
      () =>
        sqlite
          .prepare(
            'UPDATE document_tags SET doc_created_at = ? WHERE document_id = ?',
          )
          .run('1999-01-01T00:00:00.000Z', 'doc-1'),
      /doc_created_at/,
    );
  });

  test('文書の作成日時と食い違う doc_created_at のタグの挿入に失敗。', () => {
    const sqlite = createDatabase();
    insertDocument(sqlite, 'doc-1');
    assert.throws(
      () =>
        sqlite
          .prepare(
            'INSERT INTO document_tags (document_id, tag, doc_created_at) VALUES (?, ?, ?)',
          )
          .run('doc-1', 'メモ', '1999-01-01T00:00:00.000Z'),
      /doc_created_at/,
    );
  });

  test('文書の作成日時の更新に失敗。他の列の更新には成功。', () => {
    const sqlite = createDatabase();
    insertDocument(sqlite, 'doc-1');
    insertTag(sqlite, 'doc-1', 'メモ');
    assert.throws(
      () =>
        sqlite
          .prepare('UPDATE documents SET created_at = ? WHERE id = ?')
          .run('2030-01-01T00:00:00.000Z', 'doc-1'),
      /created_at/,
    );
    sqlite
      .prepare('UPDATE documents SET title = ? WHERE id = ?')
      .run('新しい題名', 'doc-1');
    const same = sqlite
      .prepare('UPDATE documents SET created_at = created_at WHERE id = ?')
      .run('doc-1');
    assert.equal(Number(same.changes), 1);
  });

  test('文書の削除でタグも削除される。', () => {
    const sqlite = createDatabase();
    insertDocument(sqlite, 'doc-1');
    insertTag(sqlite, 'doc-1', 'メモ');
    sqlite.prepare('DELETE FROM documents WHERE id = ?').run('doc-1');
    const count = sqlite
      .prepare('SELECT COUNT(*) AS n FROM document_tags')
      .get();
    assert.equal(count?.n, 0);
  });

  test('タグでの検索はタグのインデックスを使う。', () => {
    const sqlite = createDatabase();
    const plan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT document_id FROM document_tags WHERE tag = ?',
      )
      .all('メモ');
    assert.ok(
      plan.some((row) => String(row.detail).includes('idx_document_tags_tag')),
      JSON.stringify(plan),
    );
  });

  test('タグの文書を新しい順に先頭から読むとき、一時的な並べ替えを使わない。', () => {
    const sqlite = createDatabase();
    const plan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN SELECT document_id FROM document_tags
         WHERE tag = ? ORDER BY doc_created_at DESC, document_id LIMIT 12`,
      )
      .all('メモ')
      .map((row) => String(row.detail));
    assert.ok(
      plan.some((detail) => detail.includes('idx_document_tags_tag')),
      plan.join(' / '),
    );
    assert.ok(
      !plan.some((detail) => detail.includes('TEMP B-TREE')),
      plan.join(' / '),
    );
  });
});

describe('既存の文書への適用', () => {
  test('0007 までの状態の文書は、0008 の適用後もフォルダに属さないまま残る。', () => {
    const sqlite = new DatabaseSync(':memory:');
    const migrations = new URL('../migrations/', import.meta.url);
    const names = readdirSync(migrations).sort();
    for (const name of names.filter((n) => n < '0008')) {
      sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
    }
    sqlite
      .prepare(
        'INSERT INTO documents (id, title, content_r2_key) VALUES (?, ?, ?)',
      )
      .run('doc-1', '既存の文書', 'exp-7d/doc-1.md');
    for (const name of names.filter((n) => n >= '0008')) {
      sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
    }
    const row = sqlite
      .prepare('SELECT title, folder_id FROM documents WHERE id = ?')
      .get('doc-1');
    assert.equal(row?.title, '既存の文書');
    assert.equal(row?.folder_id, null);
  });
});

describe('documents.folder_id', () => {
  test('フォルダを指定しない文書の挿入に成功。所属は null になる。', () => {
    const sqlite = createDatabase();
    sqlite
      .prepare(
        'INSERT INTO documents (id, title, content_r2_key) VALUES (?, ?, ?)',
      )
      .run('doc-1', '題名', 'exp-7d/doc-1.md');
    const row = sqlite
      .prepare('SELECT folder_id FROM documents WHERE id = ?')
      .get('doc-1');
    assert.equal(row?.folder_id, null);
  });

  test('フォルダへ所属させた文書の挿入に成功。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    insertDocument(sqlite, 'doc-1', 'folder-1');
    const row = sqlite
      .prepare('SELECT folder_id FROM documents WHERE id = ?')
      .get('doc-1');
    assert.equal(row?.folder_id, 'folder-1');
  });

  test('存在しないフォルダへの所属に失敗。', () => {
    const sqlite = createDatabase();
    assert.throws(
      () => insertDocument(sqlite, 'doc-1', 'missing'),
      /FOREIGN KEY/,
    );
  });

  test('文書が残るフォルダの削除に失敗。文書を移すと削除に成功。', () => {
    const sqlite = createDatabase();
    insertFolder(sqlite, 'folder-1', 'team-notes');
    insertDocument(sqlite, 'doc-1', 'folder-1');
    assert.throws(
      () => sqlite.prepare('DELETE FROM folders WHERE id = ?').run('folder-1'),
      /FOREIGN KEY/,
    );
    sqlite
      .prepare('UPDATE documents SET folder_id = NULL WHERE id = ?')
      .run('doc-1');
    sqlite.prepare('DELETE FROM folders WHERE id = ?').run('folder-1');
  });

  test('フォルダ内の文書の検索はフォルダのインデックスを使う。', () => {
    const sqlite = createDatabase();
    const plan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT id FROM documents WHERE folder_id = ? ORDER BY created_at DESC',
      )
      .all('folder-1');
    assert.ok(
      plan.some((row) => String(row.detail).includes('idx_documents_folder')),
      JSON.stringify(plan),
    );
    assert.ok(
      plan.every((row) => !String(row.detail).includes('TEMP B-TREE')),
      JSON.stringify(plan),
    );
  });

  test('所有者別のフォルダの検索と、フォルダ別の別名の検索は索引を使う。', () => {
    const sqlite = createDatabase();
    const ownerPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT id FROM folders WHERE owner_provider = ? AND owner_user_id = ?',
      )
      .all('github', 'u1');
    assert.ok(
      ownerPlan.some((row) => String(row.detail).includes('idx_folders_owner')),
      JSON.stringify(ownerPlan),
    );
    const aliasPlan = sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT alias_slug FROM folder_aliases WHERE folder_id = ?',
      )
      .all('folder-1');
    assert.ok(
      aliasPlan.some((row) =>
        String(row.detail).includes('idx_folder_aliases_folder'),
      ),
      JSON.stringify(aliasPlan),
    );
  });
});
