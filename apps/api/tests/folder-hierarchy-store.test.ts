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
  FolderConfirmRequiredError,
  FolderCycleError,
  FolderDepthError,
  FolderHasChildrenError,
  FolderLimitError,
  FolderNotFoundError,
  FolderParentInvalidError,
  FolderStaleError,
} from '../src/lib/folders/errors.ts';
import {
  type FolderOwner,
  findFolderById,
  listAncestorFolders,
  listChildFolders,
  listFolderAliases,
} from '../src/lib/folders/read.ts';
import {
  addFolderAlias,
  createFolder,
  deleteFolder,
  moveFolder,
  updateFolder,
} from '../src/lib/folders/write.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 所有者 A。 */
const OWNER_A = { ownerProvider: 'github', ownerUserId: 'owner-a' } as const;

/** 所有者 B。 */
const OWNER_B = { ownerProvider: 'github', ownerUserId: 'owner-b' } as const;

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

/**
 * 読み取りと書き込みの間に、別の要求が割り込んだ状況を再現する。
 * `batch` の直前に、1 度だけ `interrupt` を実行する DB を返す。
 */
function withInterruptBeforeBatch(
  db: D1Database,
  interrupt: () => Promise<void>,
): D1Database {
  let interrupted = false;
  return new Proxy(db, {
    get(target, property) {
      if (property === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          if (!interrupted) {
            interrupted = true;
            await interrupt();
          }
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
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

  test('経路が変わっていた場合は、自分の別名への改名に失敗しても、別名を消さない。', async () => {
    const { db } = createSqliteD1();
    const { a } = await chain(db);
    await addFolderAlias(db, a, 'old-alias');
    await db
      .prepare('UPDATE folders SET path = ? WHERE id = ?')
      .bind(`/other/${a.id}/`, a.id)
      .run();
    await assert.rejects(
      () => updateFolder(db, a, { slug: 'old-alias' }),
      FolderStaleError,
    );
    assert.deepEqual(await listFolderAliases(db, a.id), ['old-alias']);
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

describe('フォルダの移動', () => {
  test('別の親の下へ移すと、部分木の経路と深さが付け替わる。', async () => {
    const { db } = createSqliteD1();
    const r1 = await make(db, 'r1');
    const r2 = await make(db, 'r2');
    const a = await make(db, 'a', { parent: r1 });
    const b = await make(db, 'b', { parent: a });
    const moved = await moveFolder(db, a, { parent: r2, confirm: false });
    assert.equal(moved.parent_id, r2.id);
    assert.equal(moved.path, `${r2.path}${a.id}/`);
    assert.equal(moved.depth, 1);
    const child = await reload(db, b);
    assert.equal(child.path, `${r2.path}${a.id}/${b.id}/`);
    assert.equal(child.depth, 2);
    assert.deepEqual({ ...(await reload(db, a)) }, moved);
  });

  test('最上位へ移すと、経路と深さが最上位の値になる。', async () => {
    const { db } = createSqliteD1();
    const r1 = await make(db, 'r1');
    const a = await make(db, 'a', { parent: r1 });
    const b = await make(db, 'b', { parent: a });
    const moved = await moveFolder(db, a, { parent: null, confirm: false });
    assert.equal(moved.parent_id, null);
    assert.equal(moved.path, `/${a.id}/`);
    assert.equal(moved.depth, 0);
    assert.equal((await reload(db, b)).path, `/${a.id}/${b.id}/`);
  });

  test('保護の親の下へ移すと、部分木が保護を継承する。', async () => {
    const { db } = createSqliteD1();
    const locked = await make(db, '保護', { visibility: 'protected' });
    const a = await make(db, 'a');
    const b = await make(db, 'b', { parent: a });
    const moved = await moveFolder(db, a, {
      parent: locked,
      confirm: false,
    });
    assert.equal(moved.effective_visibility, 'protected');
    assert.equal(moved.access_root_id, locked.id);
    assert.equal((await reload(db, b)).access_root_id, locked.id);
  });

  test('自分の子孫の下へは移せない。', async () => {
    const { db } = createSqliteD1();
    const a = await make(db, 'a');
    const b = await make(db, 'b', { parent: a });
    const c = await make(db, 'c', { parent: b });
    await assert.rejects(
      () => moveFolder(db, a, { parent: c, confirm: true }),
      FolderCycleError,
    );
    await assert.rejects(
      () => moveFolder(db, a, { parent: a, confirm: true }),
      FolderCycleError,
    );
    assert.equal((await reload(db, a)).path, a.path);
  });

  test('移した後に、部分木が深さの上限を超えるなら失敗。', async () => {
    const { db } = createSqliteD1();
    let deepest = await make(db, 'd0');
    for (let depth = 1; depth < MAX_FOLDER_DEPTH - 1; depth += 1) {
      deepest = await make(db, `d${depth}`, { parent: deepest });
    }
    const a = await make(db, 'a');
    await make(db, 'a1', { parent: a });
    await assert.rejects(
      () => moveFolder(db, a, { parent: deepest, confirm: true }),
      FolderDepthError,
    );
    assert.equal((await reload(db, a)).parent_id, null);
  });

  test('実効の公開範囲が緩む移動は、確認が無ければ失敗し、確認があれば成功。', async () => {
    const { db } = createSqliteD1();
    const locked = await make(db, '保護', { visibility: 'protected' });
    const a = await make(db, 'a', { parent: locked });
    const b = await make(db, 'b', { parent: a });
    await assert.rejects(
      () => moveFolder(db, a, { parent: null, confirm: false }),
      (error) =>
        error instanceof FolderConfirmRequiredError &&
        error.loosenedCount === 2,
    );
    assert.equal((await reload(db, a)).parent_id, locked.id);

    const moved = await moveFolder(db, a, { parent: null, confirm: true });
    assert.equal(moved.effective_visibility, 'public');
    assert.equal(moved.access_root_id, null);
    assert.equal((await reload(db, b)).effective_visibility, 'public');
  });

  test('別々の保護のフォルダの間の移動は、公開範囲が保護のままでも、確認が無ければ失敗し、確認があれば成功。', async () => {
    const { db } = createSqliteD1();
    const p1 = await make(db, 'p1', { visibility: 'protected' });
    const p2 = await make(db, 'p2', { visibility: 'protected' });
    const a = await make(db, 'a', { parent: p1 });
    const b = await make(db, 'b', { parent: a });
    assert.equal(a.access_root_id, p1.id);

    await assert.rejects(
      () => moveFolder(db, a, { parent: p2, confirm: false }),
      (error) =>
        error instanceof FolderConfirmRequiredError &&
        error.loosenedCount === 2,
    );
    assert.equal((await reload(db, a)).parent_id, p1.id);

    const moved = await moveFolder(db, a, { parent: p2, confirm: true });
    assert.equal(moved.effective_visibility, 'protected');
    assert.equal(moved.access_root_id, p2.id);
    assert.equal((await reload(db, b)).access_root_id, p2.id);
  });

  test('自分のパスコードを持つ保護のフォルダは、別の保護の下へ移しても、境界が変わらないため確認が要らない。', async () => {
    const { db } = createSqliteD1();
    const p1 = await make(db, 'p1', { visibility: 'protected' });
    const p2 = await make(db, 'p2', { visibility: 'protected' });
    const own = await make(db, 'own', { parent: p1, visibility: 'protected' });
    const moved = await moveFolder(db, own, { parent: p2, confirm: false });
    assert.equal(moved.access_root_id, own.id);
  });

  test('保護でないフォルダを挟んで継承していた境界が変わる移動も、確認が要る。部分木の中に自分の境界を持つフォルダは数えない。', async () => {
    const { db } = createSqliteD1();
    const p1 = await make(db, 'p1', { visibility: 'protected' });
    const p2 = await make(db, 'p2', { visibility: 'protected' });
    const x = await make(db, 'x', { parent: p1 });
    const y = await make(db, 'y', { parent: p2 });
    const a = await make(db, 'a', { parent: x });
    const inner = await make(db, 'inner', {
      parent: a,
      visibility: 'protected',
    });
    const innerChild = await make(db, 'inner-child', { parent: inner });

    await assert.rejects(
      () => moveFolder(db, a, { parent: y, confirm: false }),
      (error) =>
        error instanceof FolderConfirmRequiredError &&
        // a だけが対象。inner と、その子孫は、自分の境界のまま。
        error.loosenedCount === 1,
    );

    await moveFolder(db, a, { parent: y, confirm: true });
    assert.equal((await reload(db, a)).access_root_id, p2.id);
    assert.equal((await reload(db, inner)).access_root_id, inner.id);
    assert.equal((await reload(db, innerChild)).access_root_id, inner.id);
  });

  test('保護のフォルダの中で、より内側の保護のフォルダの下へ移すと、境界が変わるため確認が要る。', async () => {
    const { db } = createSqliteD1();
    const p1 = await make(db, 'p1', { visibility: 'protected' });
    const q = await make(db, 'q', { parent: p1, visibility: 'protected' });
    const a = await make(db, 'a', { parent: p1 });

    await assert.rejects(
      () => moveFolder(db, a, { parent: q, confirm: false }),
      (error) =>
        error instanceof FolderConfirmRequiredError &&
        error.loosenedCount === 1,
    );
  });

  test('保護でない親から、保護の下へ移す (厳しくなる) 移動は、確認が要らない。', async () => {
    const { db } = createSqliteD1();
    const open = await make(db, 'open');
    const locked = await make(db, 'locked', { visibility: 'protected' });
    const a = await make(db, 'a', { parent: open });
    const moved = await moveFolder(db, a, { parent: locked, confirm: false });
    assert.equal(moved.access_root_id, locked.id);
  });

  test('緩まない移動は、確認が無くても成功。', async () => {
    const { db } = createSqliteD1();
    const r1 = await make(db, 'r1');
    const r2 = await make(db, 'r2', { visibility: 'unlisted' });
    const a = await make(db, 'a', { parent: r1 });
    const moved = await moveFolder(db, a, { parent: r2, confirm: false });
    assert.equal(moved.effective_visibility, 'unlisted');
  });

  test('別の所有者のフォルダの下へは移せない。', async () => {
    const { db } = createSqliteD1();
    const other = await make(db, '他人', { owner: OWNER_B });
    const a = await make(db, 'a');
    await assert.rejects(
      () => moveFolder(db, a, { parent: other, confirm: true }),
      FolderParentInvalidError,
    );
  });

  test('匿名のフォルダは、移動できない。', async () => {
    const { db } = createSqliteD1();
    const anonymous = await make(db, '匿名', { owner: null });
    const parent = await make(db, '親');
    await assert.rejects(
      () => moveFolder(db, anonymous, { parent, confirm: true }),
      FolderParentInvalidError,
    );
  });

  test('読み取りの後に別の要求が親を変えていた場合は、失敗。', async () => {
    const { db } = createSqliteD1();
    const r1 = await make(db, 'r1');
    const r2 = await make(db, 'r2');
    const a = await make(db, 'a', { parent: r1 });
    await moveFolder(db, a, { parent: r2, confirm: false });
    // 古い行 (親が r1) を元にした、別の移動。
    await assert.rejects(
      () => moveFolder(db, a, { parent: null, confirm: true }),
      FolderStaleError,
    );
  });

  test('移動の直前に、新しい親の公開範囲が変わっていた場合は、失敗。', async () => {
    const { db } = createSqliteD1();
    const r1 = await make(db, 'r1');
    const r2 = await make(db, 'r2');
    const a = await make(db, 'a', { parent: r1 });
    await updateFolder(db, r2, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await assert.rejects(
      () => moveFolder(db, a, { parent: r2, confirm: true }),
      FolderStaleError,
    );
    assert.equal((await reload(db, a)).parent_id, r1.id);
  });

  test('読み取りの後に祖先が保護された場合は、確認が無いまま公開範囲を緩めずに失敗。', async () => {
    const { db } = createSqliteD1();
    const root = await make(db, '根');
    const a = await make(db, 'a', { parent: root });
    const b = await make(db, 'b', { parent: a });
    const racing = withInterruptBeforeBatch(db, async () => {
      await updateFolder(db, root, {
        visibility: 'protected',
        passcode: 'abcd1234',
      });
    });
    await assert.rejects(
      () => moveFolder(racing, a, { parent: null, confirm: false }),
      FolderStaleError,
    );
    assert.equal((await reload(db, a)).parent_id, root.id);
    assert.equal((await reload(db, b)).effective_visibility, 'protected');
  });

  test('読み取りの後に移動するフォルダが更新された場合は、書き換えずに失敗。', async () => {
    const { db } = createSqliteD1();
    const r1 = await make(db, 'r1');
    const a = await make(db, 'a');
    const b = await make(db, 'b', { parent: a });
    const racing = withInterruptBeforeBatch(db, async () => {
      await updateFolder(db, a, { title: '先に変更' });
    });
    await assert.rejects(
      () => moveFolder(racing, a, { parent: r1, confirm: true }),
      FolderStaleError,
    );
    assert.equal((await reload(db, a)).parent_id, null);
    assert.equal((await reload(db, b)).path, b.path);
  });

  test('読み取りの後に新しい親が移動された場合は、書き換えずに失敗。', async () => {
    const { db } = createSqliteD1();
    const r1 = await make(db, 'r1');
    const r2 = await make(db, 'r2');
    const a = await make(db, 'a');
    const racing = withInterruptBeforeBatch(db, async () => {
      await moveFolder(db, r2, { parent: r1, confirm: true });
    });
    await assert.rejects(
      () => moveFolder(racing, a, { parent: r2, confirm: true }),
      FolderStaleError,
    );
    assert.equal((await reload(db, a)).parent_id, null);
  });

  test('読み取りの後に新しい親の公開範囲だけが変わった場合は、書き換えずに失敗。', async () => {
    const { db } = createSqliteD1();
    const r2 = await make(db, 'r2');
    const a = await make(db, 'a');
    const racing = withInterruptBeforeBatch(db, async () => {
      await updateFolder(db, r2, { visibility: 'unlisted' });
    });
    await assert.rejects(
      () => moveFolder(racing, a, { parent: r2, confirm: true }),
      FolderStaleError,
    );
    assert.equal((await reload(db, a)).parent_id, null);
  });

  test('読み取りの後に新しい親が削除された場合は、書き換えずに失敗。', async () => {
    const { db } = createSqliteD1();
    const r2 = await make(db, 'r2');
    const a = await make(db, 'a');
    const racing = withInterruptBeforeBatch(db, async () => {
      await deleteFolder(db, r2);
    });
    await assert.rejects(
      () => moveFolder(racing, a, { parent: r2, confirm: true }),
      FolderStaleError,
    );
    assert.equal((await reload(db, a)).parent_id, null);
  });

  test('深さの上限ちょうどまでなら、移動に成功。', async () => {
    const { db } = createSqliteD1();
    let deepest = await make(db, 'd0');
    for (let depth = 1; depth < MAX_FOLDER_DEPTH - 2; depth += 1) {
      deepest = await make(db, `d${depth}`, { parent: deepest });
    }
    const a = await make(db, 'a');
    const a1 = await make(db, 'a1', { parent: a });
    const moved = await moveFolder(db, a, { parent: deepest, confirm: true });
    assert.equal(moved.depth, MAX_FOLDER_DEPTH - 2);
    assert.equal((await reload(db, a1)).depth, MAX_FOLDER_DEPTH - 1);
  });

  test('読み取りの後に部分木が深くなった場合は、書き換えずに深さの上限で失敗。', async () => {
    const { db } = createSqliteD1();
    let deepest = await make(db, 'd0');
    for (let depth = 1; depth < MAX_FOLDER_DEPTH - 2; depth += 1) {
      deepest = await make(db, `d${depth}`, { parent: deepest });
    }
    const a = await make(db, 'a');
    const a1 = await make(db, 'a1', { parent: a });
    const racing = withInterruptBeforeBatch(db, async () => {
      await make(db, 'a2', { parent: a1 });
    });
    await assert.rejects(
      () => moveFolder(racing, a, { parent: deepest, confirm: true }),
      FolderDepthError,
    );
    assert.equal((await reload(db, a)).parent_id, null);
  });

  test('移動は、更新日時を進める。', async () => {
    const { db } = createSqliteD1();
    const r1 = await make(db, 'r1');
    const a = await make(db, 'a');
    const moved = await moveFolder(db, a, { parent: r1, confirm: false });
    assert.ok(moved.updated_at > a.updated_at);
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

describe('フォルダの削除の競合', () => {
  test('別の要求が先に削除していた場合は、フォルダが無い理由で失敗。', async () => {
    const { db } = createSqliteD1();
    const folder = await make(db, '消える');
    await deleteFolder(db, folder);
    await assert.rejects(() => deleteFolder(db, folder), FolderNotFoundError);
  });
});

describe('祖先と子フォルダの取得', () => {
  test('祖先を、最上位から親の順に返す。', async () => {
    const { db } = createSqliteD1();
    const root = await make(db, '根');
    const a = await make(db, 'a', { parent: root });
    const b = await make(db, 'b', { parent: a });
    const ancestors = await listAncestorFolders(db, b);
    assert.deepEqual(
      ancestors.map((row) => row.id),
      [root.id, a.id],
    );
    assert.deepEqual(await listAncestorFolders(db, root), []);
  });

  test('子フォルダを、名前の順に、文書と子の数とともに返す。', async () => {
    const { db, sqlite } = createSqliteD1();
    const parent = await make(db, '親');
    const second = await make(db, 'b 子', { parent });
    const first = await make(db, 'a 子', { parent });
    await make(db, '孫', { parent: first });
    sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, folder_id) VALUES ('doc1', 't', 'k1', ?)`,
      )
      .run(first.id);
    const children = await listChildFolders(db, parent, new Date(), {
      isAdmin: true,
      includeBoundary: false,
    });
    assert.deepEqual(
      children.map((row) => row.id),
      [first.id, second.id],
    );
    assert.equal(children[0].document_count, 1);
    assert.equal(children[0].child_count, 1);
    assert.equal(children[1].document_count, 0);
    assert.equal(children[1].child_count, 0);
  });

  test('管理者以外には、公開の子と、同じ境界の保護の子だけを返す。', async () => {
    const { db } = createSqliteD1();
    const open = await make(db, '公開の親');
    const publicChild = await make(db, '公開の子', { parent: open });
    await make(db, '限定公開の子', { parent: open }).then((child) =>
      updateFolder(db, child, { visibility: 'unlisted' }),
    );
    await make(db, '保護の子', {
      parent: open,
      visibility: 'protected',
    });
    const asViewer = await listChildFolders(db, open, new Date(), {
      isAdmin: false,
      includeBoundary: true,
    });
    assert.deepEqual(
      asViewer.map((row) => row.id),
      [publicChild.id],
    );
    const asAdmin = await listChildFolders(db, open, new Date(), {
      isAdmin: true,
      includeBoundary: false,
    });
    assert.equal(asAdmin.length, 3);
  });

  test('保護の親を開いた閲覧者には、親と同じ境界の子を返し、別のパスコードの子は返さない。', async () => {
    const { db } = createSqliteD1();
    const locked = await make(db, '保護の親', { visibility: 'protected' });
    const inherited = await make(db, '継承する子', { parent: locked });
    await make(db, '別のパスコードの子', {
      parent: locked,
      visibility: 'protected',
    });
    const viewer = await listChildFolders(db, locked, new Date(), {
      isAdmin: false,
      includeBoundary: true,
    });
    assert.deepEqual(
      viewer.map((row) => row.id),
      [inherited.id],
    );
  });

  test('パスコードを通していない閲覧者には、同じ境界の保護の子も返さない。', async () => {
    const { db } = createSqliteD1();
    const locked = await make(db, '保護の親', { visibility: 'protected' });
    await make(db, '継承する子', { parent: locked });
    const rows = await listChildFolders(db, locked, new Date(), {
      isAdmin: false,
      includeBoundary: false,
    });
    assert.deepEqual(rows, []);
  });

  test('管理者以外の子の数は、見せてよい孫だけを数える。', async () => {
    const { db } = createSqliteD1();
    const parent = await make(db, '親');
    const child = await make(db, '子', { parent });
    await make(db, '公開の孫', { parent: child });
    await make(db, '保護の孫', { parent: child, visibility: 'protected' });
    const [viewerRow] = await listChildFolders(db, parent, new Date(), {
      isAdmin: false,
      includeBoundary: true,
    });
    const [adminRow] = await listChildFolders(db, parent, new Date(), {
      isAdmin: true,
      includeBoundary: false,
    });
    assert.equal(viewerRow.child_count, 1);
    assert.equal(adminRow.child_count, 2);
  });
});
