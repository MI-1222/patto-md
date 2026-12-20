/**
 * 編集を保護フォルダの中に限る判定の検査。
 *
 * 全マイグレーションを適用した SQLite に対して、階層、別名、前方一致の誤りを確かめる。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { FolderRecord } from '@patto-md/shared';
import {
  isEditAllowedInFolder,
  isFolderWithinProtectedFolders,
  isReservedProtectedFolderSlug,
} from '../src/lib/policy/edit-scope.ts';
import { InvalidSiteConfigError } from '../src/lib/policy/site-config.ts';
import {
  addFolderAlias,
  createFolder,
  updateFolder,
} from '../src/lib/folders/write.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** フォルダの所有者。 */
const OWNER = { ownerProvider: 'github', ownerUserId: 'owner' } as const;

/** フォルダを作る。親を指定すると子になる。 */
async function make(
  db: D1Database,
  slug: string,
  parent?: FolderRecord,
): Promise<FolderRecord> {
  const { folder } = await createFolder(db, {
    title: slug,
    slug,
    visibility: 'public',
    acceptSubmissions: false,
    owner: parent ? null : OWNER,
    parent,
  });
  return folder;
}

describe('isFolderWithinProtectedFolders', () => {
  test('保護フォルダ自身と、その子孫は範囲の中。', async () => {
    const { db } = createSqliteD1();
    const team = await make(db, 'team');
    const child = await make(db, 'team-child', team);
    const grandchild = await make(db, 'team-grandchild', child);

    for (const folder of [team, child, grandchild]) {
      assert.equal(
        await isFolderWithinProtectedFolders(db, folder.id, ['team']),
        true,
        `フォルダ「${folder.slug}」が範囲の外。`,
      );
    }
  });

  test('保護フォルダの外のフォルダと、親のフォルダは範囲の外。', async () => {
    const { db } = createSqliteD1();
    const root = await make(db, 'root-folder');
    const team = await make(db, 'team', root);
    const other = await make(db, 'other');

    assert.equal(
      await isFolderWithinProtectedFolders(db, other.id, ['team']),
      false,
    );
    assert.equal(
      await isFolderWithinProtectedFolders(db, root.id, ['team']),
      false,
    );
    assert.equal(
      await isFolderWithinProtectedFolders(db, team.id, ['team']),
      true,
    );
  });

  test('slug が前方一致するだけの別のフォルダは範囲の外。', async () => {
    const { db } = createSqliteD1();
    await make(db, 'team');
    const lookalike = await make(db, 'team-two');

    assert.equal(
      await isFolderWithinProtectedFolders(db, lookalike.id, ['team']),
      false,
    );
  });

  test('複数の保護フォルダのいずれかの中なら範囲の中。', async () => {
    const { db } = createSqliteD1();
    const notes = await make(db, 'notes');
    await make(db, 'team');

    assert.equal(
      await isFolderWithinProtectedFolders(db, notes.id, ['team', 'notes']),
      true,
    );
  });

  test('保護フォルダの slug を変えても、古い slug の別名で範囲の中のまま。', async () => {
    const { db } = createSqliteD1();
    const team = await make(db, 'team');
    const child = await make(db, 'team-child', team);

    await updateFolder(db, team, { slug: 'renamed-team' });

    assert.equal(
      await isFolderWithinProtectedFolders(db, child.id, ['team']),
      true,
    );
  });

  test('別名として追加した名前でも、保護フォルダを引ける。', async () => {
    const { db } = createSqliteD1();
    const team = await make(db, 'team');
    await addFolderAlias(db, team, 'team-alias');

    assert.equal(
      await isFolderWithinProtectedFolders(db, team.id, ['team-alias']),
      true,
    );
  });

  test('指定した slug のフォルダが存在しない場合は、どのフォルダも範囲の外。', async () => {
    const { db } = createSqliteD1();
    const other = await make(db, 'other');

    assert.equal(
      await isFolderWithinProtectedFolders(db, other.id, ['missing']),
      false,
    );
  });
});

describe('isEditAllowedInFolder', () => {
  test('制限していない場合は、フォルダが無くても許可し、D1 を読まない。', async () => {
    const db = {
      prepare() {
        throw new Error('D1 を読んだ。');
      },
    } as unknown as D1Database;

    assert.equal(await isEditAllowedInFolder({ DB: db }, null), true);
    assert.equal(await isEditAllowedInFolder({ DB: db }, 'any'), true);
  });

  test('制限している場合は、フォルダを持たない文書を拒否。', async () => {
    const { db } = createSqliteD1();
    await make(db, 'team');
    const env = { DB: db, EDIT_PROTECTED_FOLDERS: 'team' };

    assert.equal(await isEditAllowedInFolder(env, null), false);
    assert.equal(await isEditAllowedInFolder(env, undefined), false);
  });

  test('制限している場合は、保護フォルダの中だけ許可。', async () => {
    const { db } = createSqliteD1();
    const team = await make(db, 'team');
    const other = await make(db, 'other');
    const env = { DB: db, EDIT_PROTECTED_FOLDERS: 'team' };

    assert.equal(await isEditAllowedInFolder(env, team.id), true);
    assert.equal(await isEditAllowedInFolder(env, other.id), false);
  });

  test('設定の値が不正な場合は、許可に倒さず例外。', async () => {
    const { db } = createSqliteD1();

    await assert.rejects(
      isEditAllowedInFolder({ DB: db, EDIT_PROTECTED_FOLDERS: 'a b' }, 'x'),
      InvalidSiteConfigError,
    );
  });
});

describe('isReservedProtectedFolderSlug', () => {
  test('指定された slug を、大文字小文字を無視して判定。', () => {
    const env = { EDIT_PROTECTED_FOLDERS: 'team,notes' };

    assert.equal(isReservedProtectedFolderSlug(env, 'Team'), true);
    assert.equal(isReservedProtectedFolderSlug(env, 'other'), false);
  });

  test('制限していない場合は、どの slug も対象外。', () => {
    assert.equal(isReservedProtectedFolderSlug({}, 'team'), false);
  });
});
