/**
 * 階層フォルダの永続化の検査。
 *
 * 全マイグレーションを適用した SQLite に対して、階層の作成、更新、移動、削除、取得を確かめる。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  type FolderRecord,
  MAX_FOLDER_DEPTH,
  MAX_FOLDERS_PER_OWNER,
  planSubtreePlacement,
} from '@patto-md/shared';
import {
  createFolder,
  type FolderOwner,
  deleteFolder,
  findFolderById,
  FolderDepthError,
  FolderHasChildrenError,
  FolderLimitError,
  FolderNotFoundError,
  FolderParentInvalidError,
  FolderStaleError,
  updateFolder,
} from '../src/lib/folder-store.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 所有者 A。 */
const OWNER_A = { ownerProvider: 'github', ownerUserId: 'owner-a' } as const;

/** フォルダを作る。親を指定すると子になる。 */
async function make(
  db: D1Database,
  title: string,
  options: {
    parent?: FolderRecord;
    visibility?: 'public' | 'unlisted' | 'protected';
    owner?: FolderOwner | null;
  } = {},
): Promise<FolderRecord> {
  const visibility = options.visibility ?? 'public';
  const owner =
    options.owner === undefined
      ? options.parent
        ? null
        : OWNER_A
      : options.owner;
  const { folder } = await createFolder(db, {
    title,
    visibility,
    passcode: visibility === 'protected' ? 'abcd1234' : undefined,
    acceptSubmissions: false,
    owner,
    parent: options.parent,
  });
  return folder;
}

/** 最新の行を読む。 */
async function reload(db: D1Database, folder: FolderRecord) {
  const row = await findFolderById(db, folder.id);
  assert.ok(row, 'フォルダが見つかりません。');
  return row;
}

describe('子フォルダの作成', () => {
  test('子フォルダの作成に成功。経路、深さ、所有者は親から決まる。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '親');
    const child = await make(db, '子', { parent });
    assert.equal(child.parent_id, parent.id);
    assert.equal(child.path, `${parent.path}${child.id}/`);
    assert.equal(child.depth, 1);
    assert.equal(child.owner_user_id, OWNER_A.ownerUserId);
    assert.equal(child.owner_provider, OWNER_A.ownerProvider);
    assert.equal(child.effective_visibility, 'public');
    assert.equal(child.access_root_id, null);
    assert.deepEqual({ ...(await findFolderById(db, child.id)) }, child);
  });

  test('保護の親の下の公開の子は、実効が保護になり、親がパスコードの境界になる。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '親', { visibility: 'protected' });
    const child = await make(db, '子', { parent });
    assert.equal(child.visibility, 'public');
    assert.equal(child.effective_visibility, 'protected');
    assert.equal(child.access_root_id, parent.id);
    assert.equal(child.passcode_hash, null);
  });

  test('保護の親の下の保護の子は、自分がパスコードの境界になる。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '親', { visibility: 'protected' });
    const child = await make(db, '子', { parent, visibility: 'protected' });
    assert.equal(child.access_root_id, child.id);
    assert.ok(child.passcode_hash);
  });

  test('深さの上限の段まで作れて、超える段の作成に失敗。', async () => {
    const { db } = createSqliteD1();
    let folder = await make(db, 'f0');
    for (let depth = 1; depth < MAX_FOLDER_DEPTH; depth += 1) {
      folder = await make(db, `f${depth}`, { parent: folder });
      assert.equal(folder.depth, depth);
    }
    await assert.rejects(
      () => make(db, '深すぎる', { parent: folder }),
      FolderDepthError,
    );
  });

  test('匿名のフォルダを親にした作成に失敗。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '匿名', { owner: null });
    await assert.rejects(
      () => make(db, '子', { parent }),
      FolderParentInvalidError,
    );
  });

  test('孫は、祖先のパスコードの境界を引き継ぐ。間に保護の子がいれば、その子が境界になる。', async () => {
    const { db } = createSqliteD1();
    const root = await make(db, '根', { visibility: 'protected' });
    const child = await make(db, '子', { parent: root });
    const grandchild = await make(db, '孫', { parent: child });
    assert.equal(grandchild.depth, 2);
    assert.equal(grandchild.effective_visibility, 'protected');
    assert.equal(grandchild.access_root_id, root.id);

    const lockedChild = await make(db, '保護の子', {
      parent: root,
      visibility: 'protected',
    });
    const other = await make(db, '別の孫', { parent: lockedChild });
    assert.equal(other.access_root_id, lockedChild.id);
  });

  test('作成の間に親が削除された場合は、フォルダが見つからないとして失敗。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '親');
    await db.prepare('DELETE FROM folders WHERE id = ?').bind(parent.id).run();
    await assert.rejects(() => make(db, '子', { parent }), FolderNotFoundError);
  });

  test('子の作成は、所有者のフォルダ数の上限に数えられる。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '親');
    for (let index = 1; index < MAX_FOLDERS_PER_OWNER; index += 1) {
      await make(db, `子 ${index}`, { parent });
    }
    await assert.rejects(() => make(db, '超過', { parent }), FolderLimitError);
  });

  test('作成の直前に親が変更された場合は、古い親の値で作らずに失敗。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '親');
    // 親が保護へ変わった後に、古い親の値で子を作ろうとする。
    await updateFolder(db, parent, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await assert.rejects(() => make(db, '子', { parent }), FolderStaleError);
    const { results } = await db
      .prepare('SELECT id FROM folders WHERE parent_id = ?')
      .bind(parent.id)
      .all();
    assert.equal(results.length, 0);
  });
});

describe('公開範囲の変更と部分木', () => {
  /** 根の下に a、a の下に b、b の下に c を作る。 */
  async function chain(db: D1Database) {
    const root = await make(db, '根');
    const a = await make(db, 'a', { parent: root });
    const b = await make(db, 'b', { parent: a });
    const c = await make(db, 'c', { parent: b });
    return { root, a, b, c };
  }

  test('根を保護にすると、子孫の実効が保護になり、根がパスコードの境界になる。', async () => {
    const { db } = createSqliteD1();
    const { root, a, b, c } = await chain(db);
    const updated = await updateFolder(db, root, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    assert.equal(updated.effective_visibility, 'protected');
    for (const folder of [a, b, c]) {
      const row = await reload(db, folder);
      assert.equal(row.effective_visibility, 'protected');
      assert.equal(row.access_root_id, root.id);
      assert.equal(row.visibility, 'public');
    }
  });

  test('保護の根を公開に戻すと、子孫の継承がすべて外れる。', async () => {
    const { db } = createSqliteD1();
    const { root, a, b, c } = await chain(db);
    const locked = await updateFolder(db, root, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await updateFolder(db, locked, { visibility: 'public' });
    for (const folder of [a, b, c]) {
      const row = await reload(db, folder);
      assert.equal(row.effective_visibility, 'public');
      assert.equal(row.access_root_id, null);
    }
  });

  test('途中の子が自分で保護されていれば、その子の部分木は子が境界のまま。', async () => {
    const { db } = createSqliteD1();
    const { root, a, b, c } = await chain(db);
    const lockedB = await updateFolder(db, b, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    assert.equal(lockedB.access_root_id, b.id);
    assert.equal((await reload(db, c)).access_root_id, b.id);

    await updateFolder(db, root, {
      visibility: 'protected',
      passcode: 'wxyz5678',
    });
    assert.equal((await reload(db, a)).access_root_id, root.id);
    assert.equal((await reload(db, b)).access_root_id, b.id);
    assert.equal((await reload(db, c)).access_root_id, b.id);
  });

  test('限定公開の根の下では、公開の子孫が限定公開として扱われる。', async () => {
    const { db } = createSqliteD1();
    const { root, a, c } = await chain(db);
    await updateFolder(db, root, { visibility: 'unlisted' });
    assert.equal((await reload(db, a)).effective_visibility, 'unlisted');
    assert.equal((await reload(db, c)).effective_visibility, 'unlisted');
    assert.equal((await reload(db, c)).access_root_id, null);
  });

  test('子フォルダの公開範囲を変えると、その子の部分木だけが変わる。', async () => {
    const { db } = createSqliteD1();
    const { root, a, b, c } = await chain(db);
    const updated = await updateFolder(db, a, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    assert.equal(updated.access_root_id, a.id);
    assert.equal(updated.parent_id, root.id);
    assert.equal(updated.path, a.path);
    assert.equal((await reload(db, root)).effective_visibility, 'public');
    assert.equal((await reload(db, b)).access_root_id, a.id);
    assert.equal((await reload(db, c)).effective_visibility, 'protected');
  });

  test('保護の親の下の子は、公開に変えても実効が保護のまま。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '親', { visibility: 'protected' });
    const child = await make(db, '子', {
      parent,
      visibility: 'protected',
    });
    const updated = await updateFolder(db, child, { visibility: 'public' });
    assert.equal(updated.visibility, 'public');
    assert.equal(updated.effective_visibility, 'protected');
    assert.equal(updated.access_root_id, parent.id);
    assert.equal(updated.passcode_hash, null);
  });

  test('slug の変更と公開範囲の変更を同時に行っても、子孫の書き換えに成功。', async () => {
    const { db } = createSqliteD1();
    const { root, a, c } = await chain(db);
    const updated = await updateFolder(db, root, {
      slug: 'renamed-root',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    assert.equal(updated.slug, 'renamed-root');
    assert.equal(updated.access_root_id, root.id);
    assert.equal((await reload(db, a)).access_root_id, root.id);
    assert.equal((await reload(db, c)).effective_visibility, 'protected');
  });

  test('別の要求が先に変更していた場合は、子孫を書き換えずに失敗。', async () => {
    const { db } = createSqliteD1();
    const { root, a } = await chain(db);
    await updateFolder(db, root, { title: '先に変更' });
    await assert.rejects(
      () =>
        updateFolder(db, root, {
          visibility: 'protected',
          passcode: 'abcd1234',
        }),
      FolderStaleError,
    );
    assert.equal((await reload(db, a)).effective_visibility, 'public');
  });

  test('読み取り後に経路が変わっていた場合は、子孫を書き換えずに失敗。', async () => {
    const { db } = createSqliteD1();
    const { a } = await chain(db);
    // 祖先の移動で経路だけが変わった状況を、行の直接更新で再現する。
    await db
      .prepare('UPDATE folders SET path = ? WHERE id = ?')
      .bind(`/other/${a.id}/`, a.id)
      .run();
    await assert.rejects(
      () => updateFolder(db, a, { visibility: 'unlisted' }),
      FolderStaleError,
    );
    assert.equal((await reload(db, a)).visibility, 'public');
  });

  test('公開範囲を変えない更新は、子孫の配置を書き換えない。', async () => {
    const { db } = createSqliteD1();
    const { root, a } = await chain(db);
    const before = { ...(await reload(db, a)) };
    await updateFolder(db, root, { title: '名前だけ' });
    assert.deepEqual({ ...(await reload(db, a)) }, before);
  });

  test('枝分かれした部分木の書き換えが、純粋関数の計算と一致する。', async () => {
    const { db } = createSqliteD1();
    const root = await make(db, '根');
    const a = await make(db, 'a', { parent: root });
    const b = await make(db, 'b', { parent: root, visibility: 'protected' });
    const a1 = await make(db, 'a1', { parent: a });
    const a2 = await make(db, 'a2', { parent: a, visibility: 'unlisted' });
    const b1 = await make(db, 'b1', { parent: b });
    const a21 = await make(db, 'a21', { parent: a2 });
    const all = [root, a, b, a1, a2, b1, a21];

    await updateFolder(db, root, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });

    const rows = await Promise.all(all.map((folder) => reload(db, folder)));
    const planned = planSubtreePlacement({
      rootId: root.id,
      newParent: null,
      folders: rows.map((row) => ({
        id: row.id,
        parentId: row.parent_id,
        visibility: row.visibility,
      })),
    });
    assert.ok(planned.ok);
    for (const placement of planned.placements) {
      const row = rows.find((candidate) => candidate.id === placement.id);
      assert.ok(row);
      assert.equal(row.path, placement.path);
      assert.equal(row.depth, placement.depth);
      assert.equal(row.effective_visibility, placement.effectiveVisibility);
      assert.equal(row.access_root_id, placement.accessRootId);
    }
    assert.equal((await reload(db, b1)).access_root_id, b.id);
    assert.equal((await reload(db, a21)).access_root_id, root.id);
  });

  test('子フォルダが、読んだ後に祖先が保護された状態で名前を変えた場合は、最新の継承の結果を返す。', async () => {
    const { db } = createSqliteD1();
    const { root, a } = await chain(db);
    await updateFolder(db, root, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    // a は、祖先が保護される前の古い行。
    const updated = await updateFolder(db, a, { title: '新しい名前' });
    assert.equal(updated.title, '新しい名前');
    assert.equal(updated.effective_visibility, 'protected');
    assert.equal(updated.access_root_id, root.id);
  });

  test('公開範囲を変えない更新は、子孫を書き換える文を発行しない。変える更新は、1 つの batch に書き換えの文を含める。', async () => {
    const { db } = createSqliteD1();
    const { root } = await chain(db);
    const sizes: number[] = [];
    const recording = {
      prepare: db.prepare.bind(db),
      batch: (statements: D1PreparedStatement[]) => {
        sizes.push(statements.length);
        return db.batch(statements);
      },
    } as unknown as D1Database;
    const renamed = await updateFolder(recording, root, { title: '名前だけ' });
    assert.deepEqual(sizes, [1]);
    await updateFolder(recording, renamed, { visibility: 'unlisted' });
    assert.deepEqual(sizes, [1, 2]);
  });

  test('名前だけの更新では、子フォルダの配置を変えない。', async () => {
    const { db } = createSqliteD1();
    const { a } = await chain(db);
    const updated = await updateFolder(db, a, { title: '新しい名前' });
    assert.equal(updated.title, '新しい名前');
    assert.equal(updated.path, a.path);
    assert.equal(updated.depth, 1);
  });
});

describe('フォルダの削除', () => {
  test('削除済みの文書と子フォルダを持つ親の削除に失敗。文書の所属は外れない。', async () => {
    const { db, sqlite } = createSqliteD1();
    const parent = await make(db, '親');
    await make(db, '子', { parent });
    sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, folder_id)
         VALUES ('doc1', 't', 'k1', 'deleted', ?)`,
      )
      .run(parent.id);
    await assert.rejects(
      () => deleteFolder(db, parent),
      FolderHasChildrenError,
    );
    const document = sqlite
      .prepare('SELECT folder_id FROM documents WHERE id = ?')
      .get('doc1');
    assert.equal(document?.folder_id, parent.id);
  });

  test('子フォルダが残る親の削除に失敗。子を消した後の削除に成功。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '親');
    const child = await make(db, '子', { parent });
    await assert.rejects(
      () => deleteFolder(db, parent),
      FolderHasChildrenError,
    );
    await deleteFolder(db, child);
    await deleteFolder(db, parent);
    assert.equal(await findFolderById(db, parent.id), null);
  });
});
