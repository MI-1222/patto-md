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
} from '@patto-md/shared';
import {
  createFolder,
  type FolderOwner,
  findFolderById,
  FolderDepthError,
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
