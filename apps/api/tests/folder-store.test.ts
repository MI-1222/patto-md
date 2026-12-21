/**
 * フォルダと別名の永続化の検査。
 *
 * 全マイグレーションを適用した SQLite に対して、作成、検索、更新、別名の操作、削除、一覧を確かめる。
 */

import assert from 'node:assert/strict';
import test, { describe, mock } from 'node:test';
import {
  EDIT_TOKEN_PATTERN,
  type FolderRecord,
  MAX_FOLDER_ALIASES,
  MAX_FOLDERS_PER_OWNER,
  validateFolderSlug,
} from '@patto-md/shared';
import {
  FolderAliasLimitError,
  FolderLimitError,
  FolderNotEmptyError,
  FolderNotFoundError,
  FolderPasscodeRequiredError,
  FolderSlugTakenError,
  FolderStaleError,
} from '../src/lib/folders/errors.ts';
import {
  findFolderById,
  findFolderBySlug,
  listFolderAliases,
  listFolders,
  toFolderResponse,
} from '../src/lib/folders/read.ts';
import {
  addFolderAlias,
  createFolder,
  deleteFolder,
  removeFolderAlias,
  updateFolder,
} from '../src/lib/folders/write.ts';
import { verifyPasscode } from '../src/lib/auth/passcode.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 所有者 A。 */
const OWNER_A = { ownerProvider: 'github', ownerUserId: 'owner-a' } as const;

/** 所有者 B。 */
const OWNER_B = { ownerProvider: 'discord', ownerUserId: 'owner-b' } as const;

/** 公開のフォルダの既定の入力。 */
const BASE_INPUT = {
  title: '資料',
  visibility: 'public',
  acceptSubmissions: false,
} as const;

/** 文書を 1 件追加する。 */
function insertDocument(
  sqlite: ReturnType<typeof createSqliteD1>['sqlite'],
  id: string,
  folderId: string | null,
  options: { status?: string; expiresAt?: string | null } = {},
): void {
  sqlite
    .prepare(
      `INSERT INTO documents (id, title, content_r2_key, status, expires_at, folder_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      `題名 ${id}`,
      `exp-7d/${id}.md`,
      options.status ?? 'published',
      options.expiresAt ?? null,
      folderId,
    );
}

describe('createFolder', () => {
  test('匿名でランダムな slug のフォルダの作成に成功。', async () => {
    const { db } = createSqliteD1();
    const { folder, editToken } = await createFolder(db, BASE_INPUT);
    assert.deepEqual(validateFolderSlug(folder.slug), {
      ok: true,
      slug: folder.slug,
    });
    assert.equal(folder.slug.length, 12);
    assert.match(editToken, EDIT_TOKEN_PATTERN);
    assert.equal(folder.owner_user_id, null);
    assert.equal(folder.owner_provider, null);
    assert.equal(folder.accept_submissions, 0);
    assert.equal(folder.passcode_hash, null);
    assert.notEqual(folder.edit_token_hash, editToken);
    assert.equal(folder.created_at, folder.updated_at);
    assert.ok(Number.isFinite(Date.parse(folder.created_at)));

    const stored = await findFolderById(db, folder.id);
    assert.deepEqual({ ...stored }, folder);
  });

  test('最上位のフォルダとして、経路、深さ、継承の結果を保存する。', async () => {
    const { db } = createSqliteD1();
    const publicFolder = (await createFolder(db, BASE_INPUT)).folder;
    assert.equal(publicFolder.parent_id, null);
    assert.equal(publicFolder.path, `/${publicFolder.id}/`);
    assert.equal(publicFolder.depth, 0);
    assert.equal(publicFolder.effective_visibility, 'public');
    assert.equal(publicFolder.access_root_id, null);

    const protectedFolder = (
      await createFolder(db, {
        ...BASE_INPUT,
        visibility: 'protected',
        passcode: 'abcd1234',
      })
    ).folder;
    assert.equal(protectedFolder.effective_visibility, 'protected');
    assert.equal(protectedFolder.access_root_id, protectedFolder.id);
  });

  test('カスタム slug と所有者を指定したフォルダの作成に成功。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      slug: 'team-notes',
      description: '説明',
      acceptSubmissions: true,
      owner: OWNER_A,
    });
    assert.equal(folder.slug, 'team-notes');
    assert.equal(folder.description, '説明');
    assert.equal(folder.accept_submissions, 1);
    assert.equal(folder.owner_user_id, 'owner-a');
    assert.equal(folder.owner_provider, 'github');
  });

  test('保護のフォルダはパスコードのハッシュを保存する。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    assert.ok(folder.passcode_hash);
    assert.notEqual(folder.passcode_hash, 'abcd1234');
    assert.equal(await verifyPasscode('abcd1234', folder.passcode_hash), true);
    assert.equal(await verifyPasscode('wrong', folder.passcode_hash), false);
  });

  test('保護でパスコードが無い場合の作成に失敗。', async () => {
    const { db, sqlite } = createSqliteD1();
    await assert.rejects(
      createFolder(db, { ...BASE_INPUT, visibility: 'protected' }),
      FolderPasscodeRequiredError,
    );
    const count = sqlite.prepare('SELECT COUNT(*) AS n FROM folders').get();
    assert.equal(count?.n, 0);
  });

  test('保護でない公開範囲では、パスコードを渡してもハッシュを保存しない。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      visibility: 'unlisted',
      passcode: 'abcd1234',
    });
    assert.equal(folder.passcode_hash, null);
  });

  test('使われている slug の指定は、引き直さずに失敗。', async () => {
    const { db } = createSqliteD1();
    await createFolder(db, { ...BASE_INPUT, slug: 'team-notes' });
    await assert.rejects(
      createFolder(db, { ...BASE_INPUT, slug: 'team-notes' }),
      FolderSlugTakenError,
    );
  });

  test('他のフォルダの別名と同じ slug の指定に失敗。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      slug: 'team-notes',
    });
    await addFolderAlias(db, folder, 'old-name');
    await assert.rejects(
      createFolder(db, { ...BASE_INPUT, slug: 'old-name' }),
      FolderSlugTakenError,
    );
  });

  test('ランダムな slug が衝突した場合は、引き直して作成に成功。', async () => {
    const { db } = createSqliteD1();
    // 12 文字の slug を作る乱数 (24 バイトの要求) だけ、呼び出しの順に決めた値にする。
    // 1 回目は a だけ、2 回目も a だけ (衝突)、3 回目は b だけにする。
    const originalGetRandomValues = globalThis.crypto.getRandomValues.bind(
      globalThis.crypto,
    );
    const slugFills = [0, 0, 1];
    let slugCalls = 0;
    mock.method(
      globalThis.crypto,
      'getRandomValues',
      (array: Uint8Array<ArrayBuffer>) => {
        if (array.length === 24) {
          array.fill(slugFills[slugCalls++]);
          return array;
        }
        return originalGetRandomValues(array);
      },
    );
    try {
      const first = await createFolder(db, BASE_INPUT);
      assert.equal(first.folder.slug, 'a'.repeat(12));
      const second = await createFolder(db, BASE_INPUT);
      assert.equal(second.folder.slug, 'b'.repeat(12));
      assert.equal(slugCalls, 3);
    } finally {
      mock.restoreAll();
    }
  });

  test('ランダムな slug が引き直しても衝突し続けた場合の作成に失敗。', async () => {
    const { db } = createSqliteD1();
    await createFolder(db, { ...BASE_INPUT, slug: 'a'.repeat(12) });
    const originalGetRandomValues = globalThis.crypto.getRandomValues.bind(
      globalThis.crypto,
    );
    mock.method(
      globalThis.crypto,
      'getRandomValues',
      (array: Uint8Array<ArrayBuffer>) => {
        if (array.length === 24) {
          array.fill(0);
          return array;
        }
        return originalGetRandomValues(array);
      },
    );
    try {
      await assert.rejects(createFolder(db, BASE_INPUT), FolderSlugTakenError);
    } finally {
      mock.restoreAll();
    }
  });

  test('所有者のフォルダ数が上限に達した場合の作成に失敗。他の所有者と匿名は作成に成功。', async () => {
    const { db, sqlite } = createSqliteD1();
    for (let i = 0; i < MAX_FOLDERS_PER_OWNER; i += 1) {
      await createFolder(db, { ...BASE_INPUT, owner: OWNER_A });
    }
    await assert.rejects(
      createFolder(db, { ...BASE_INPUT, owner: OWNER_A }),
      FolderLimitError,
    );
    await createFolder(db, { ...BASE_INPUT, owner: OWNER_B });
    await createFolder(db, BASE_INPUT);
    const count = sqlite
      .prepare('SELECT COUNT(*) AS n FROM folders WHERE owner_user_id = ?')
      .get('owner-a');
    assert.equal(count?.n, MAX_FOLDERS_PER_OWNER);
  });

  test('プロバイダが違えば、同じ利用者 ID でも別の所有者として数える。', async () => {
    const { db } = createSqliteD1();
    for (let i = 0; i < MAX_FOLDERS_PER_OWNER; i += 1) {
      await createFolder(db, { ...BASE_INPUT, owner: OWNER_A });
    }
    await createFolder(db, {
      ...BASE_INPUT,
      owner: { ownerProvider: 'discord', ownerUserId: 'owner-a' },
    });
  });
});

describe('findFolderBySlug', () => {
  test('正規の slug と別名から、同じフォルダを引く。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      slug: 'team-notes',
    });
    await addFolderAlias(db, folder, 'old-name');

    const canonical = await findFolderBySlug(db, 'team-notes');
    assert.equal(canonical?.folder.id, folder.id);
    assert.equal(canonical?.isAlias, false);

    const alias = await findFolderBySlug(db, 'old-name');
    assert.equal(alias?.folder.id, folder.id);
    assert.equal(alias?.folder.slug, 'team-notes');
    assert.equal(alias?.isAlias, true);
    assert.equal('is_alias' in (alias?.folder ?? {}), false);
  });

  test('存在しない slug は null になる。', async () => {
    const { db } = createSqliteD1();
    await createFolder(db, { ...BASE_INPUT, slug: 'team-notes' });
    assert.equal(await findFolderBySlug(db, 'missing'), null);
  });

  test('別のフォルダの slug と別名を取り違えない。', async () => {
    const { db } = createSqliteD1();
    const a = await createFolder(db, { ...BASE_INPUT, slug: 'folder-a' });
    const b = await createFolder(db, { ...BASE_INPUT, slug: 'folder-b' });
    await addFolderAlias(db, a.folder, 'alias-a');
    await addFolderAlias(db, b.folder, 'alias-b');
    assert.equal(
      (await findFolderBySlug(db, 'alias-a'))?.folder.id,
      a.folder.id,
    );
    assert.equal(
      (await findFolderBySlug(db, 'alias-b'))?.folder.id,
      b.folder.id,
    );
  });
});

describe('updateFolder', () => {
  test('名前、説明、投稿の受付の更新に成功。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    const updated = await updateFolder(db, folder, {
      title: '新しい名前',
      description: '新しい説明',
      acceptSubmissions: true,
    });
    assert.equal(updated.title, '新しい名前');
    assert.equal(updated.description, '新しい説明');
    assert.equal(updated.accept_submissions, 1);
    assert.equal(updated.slug, 'notes');
    assert.deepEqual({ ...(await findFolderById(db, folder.id)) }, updated);
    assert.ok(updated.updated_at >= folder.updated_at);
  });

  test('タグの上限を設定し、省いた更新では保ち、null で既定に戻す。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    assert.equal(folder.tag_limit, null);

    const limited = await updateFolder(db, folder, { tagLimit: 10 });
    assert.equal(limited.tag_limit, 10);
    assert.equal((await findFolderById(db, folder.id))?.tag_limit, 10);

    const renamed = await updateFolder(db, limited, { title: '別の名前' });
    assert.equal(renamed.tag_limit, 10);

    const reset = await updateFolder(db, renamed, { tagLimit: null });
    assert.equal(reset.tag_limit, null);
  });

  test('公開範囲の変更に合わせて、継承の結果も更新する。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    const locked = await updateFolder(db, folder, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    assert.equal(locked.effective_visibility, 'protected');
    assert.equal(locked.access_root_id, folder.id);
    assert.deepEqual({ ...(await findFolderById(db, folder.id)) }, locked);

    const unlisted = await updateFolder(db, locked, { visibility: 'unlisted' });
    assert.equal(unlisted.effective_visibility, 'unlisted');
    assert.equal(unlisted.access_root_id, null);
    assert.deepEqual({ ...(await findFolderById(db, folder.id)) }, unlisted);
  });

  test('説明を null で消し、省いた項目は保つ。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      slug: 'notes',
      description: '説明',
    });
    const cleared = await updateFolder(db, folder, { description: null });
    assert.equal(cleared.description, null);
    assert.equal(cleared.title, '資料');
    const kept = await updateFolder(db, cleared, { title: '別名' });
    assert.equal(kept.description, null);
  });

  test('保護から公開へ変えると、パスコードのハッシュを消す。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const updated = await updateFolder(db, folder, { visibility: 'public' });
    assert.equal(updated.passcode_hash, null);
    assert.equal((await findFolderById(db, folder.id))?.passcode_hash, null);
  });

  test('公開から保護へ変えるには、パスコードが要る。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await assert.rejects(
      updateFolder(db, folder, { visibility: 'protected' }),
      FolderPasscodeRequiredError,
    );
    const updated = await updateFolder(db, folder, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    assert.equal(updated.visibility, 'protected');
    assert.equal(await verifyPasscode('abcd1234', updated.passcode_hash), true);
  });

  test('保護のままパスコードを省くと、設定済みのパスコードを保つ。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const updated = await updateFolder(db, folder, { title: '別の名前' });
    assert.equal(updated.passcode_hash, folder.passcode_hash);
  });

  test('保護のままパスコードを変えると、ハッシュが変わる。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const updated = await updateFolder(db, folder, { passcode: 'newcode99' });
    assert.notEqual(updated.passcode_hash, folder.passcode_hash);
    assert.equal(
      await verifyPasscode('newcode99', updated.passcode_hash),
      true,
    );
    assert.equal(
      await verifyPasscode('abcd1234', updated.passcode_hash),
      false,
    );
  });

  test('保護でない公開範囲にパスコードを指定した更新に失敗。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await assert.rejects(
      updateFolder(db, folder, { passcode: 'abcd1234' }),
      FolderPasscodeRequiredError,
    );
    await assert.rejects(
      updateFolder(db, folder, {
        visibility: 'unlisted',
        passcode: 'abcd1234',
      }),
      FolderPasscodeRequiredError,
    );
  });

  test('slug の変更で、古い slug が別名として残る。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      slug: 'old-slug',
    });
    const updated = await updateFolder(db, folder, { slug: 'new-slug' });
    assert.equal(updated.slug, 'new-slug');
    assert.deepEqual(await listFolderAliases(db, folder.id), ['old-slug']);
    const viaOld = await findFolderBySlug(db, 'old-slug');
    assert.equal(viaOld?.folder.slug, 'new-slug');
    assert.equal(viaOld?.isAlias, true);
  });

  test('自分の別名の slug へ戻すと、その別名は消え、古い slug が別名になる。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'first' });
    const renamed = await updateFolder(db, folder, { slug: 'second' });
    const restored = await updateFolder(db, renamed, { slug: 'first' });
    assert.equal(restored.slug, 'first');
    assert.deepEqual(await listFolderAliases(db, folder.id), ['second']);
  });

  test('他のフォルダの slug への変更に失敗し、何も変えない。', async () => {
    const { db } = createSqliteD1();
    const a = await createFolder(db, { ...BASE_INPUT, slug: 'folder-a' });
    await createFolder(db, { ...BASE_INPUT, slug: 'folder-b' });
    await assert.rejects(
      updateFolder(db, a.folder, { slug: 'folder-b', title: '変わらない' }),
      FolderSlugTakenError,
    );
    const stored = await findFolderById(db, a.folder.id);
    assert.equal(stored?.slug, 'folder-a');
    assert.equal(stored?.title, '資料');
    assert.deepEqual(await listFolderAliases(db, a.folder.id), []);
  });

  test('他のフォルダの別名への変更に失敗し、何も変えない。', async () => {
    const { db } = createSqliteD1();
    const a = await createFolder(db, { ...BASE_INPUT, slug: 'folder-a' });
    const b = await createFolder(db, { ...BASE_INPUT, slug: 'folder-b' });
    await addFolderAlias(db, b.folder, 'taken-alias');
    await assert.rejects(
      updateFolder(db, a.folder, { slug: 'taken-alias' }),
      FolderSlugTakenError,
    );
    assert.equal((await findFolderById(db, a.folder.id))?.slug, 'folder-a');
    assert.deepEqual(await listFolderAliases(db, a.folder.id), []);
  });

  test('別名の数が上限に達していると、slug の変更に失敗し、何も変えない。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    for (let i = 0; i < MAX_FOLDER_ALIASES; i += 1) {
      await addFolderAlias(db, folder, `alias-${i}`);
    }
    await assert.rejects(
      updateFolder(db, folder, { slug: 'renamed', title: '変わらない' }),
      FolderAliasLimitError,
    );
    const stored = await findFolderById(db, folder.id);
    assert.equal(stored?.slug, 'notes');
    assert.equal(stored?.title, '資料');
    assert.equal(
      (await listFolderAliases(db, folder.id)).length,
      MAX_FOLDER_ALIASES,
    );
  });

  test('別名の数が上限でも、自分の別名の slug へ戻す変更に成功。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    for (let i = 0; i < MAX_FOLDER_ALIASES; i += 1) {
      await addFolderAlias(db, folder, `alias-${i}`);
    }
    const restored = await updateFolder(db, folder, { slug: 'alias-0' });
    assert.equal(restored.slug, 'alias-0');
    const aliases = await listFolderAliases(db, folder.id);
    assert.equal(aliases.length, MAX_FOLDER_ALIASES);
    assert.ok(aliases.includes('notes'));
    assert.ok(!aliases.includes('alias-0'));
  });

  test('更新の間に別の要求が slug を変えていた場合の更新に失敗。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await updateFolder(db, folder, { slug: 'moved' });
    await assert.rejects(
      updateFolder(db, folder, { title: '古い状態からの更新' }),
      FolderStaleError,
    );
    await assert.rejects(
      updateFolder(db, folder, { slug: 'another' }),
      FolderStaleError,
    );
  });

  test('更新の間に別の要求が保護を設定していた場合、古い状態からの更新に失敗。保護は外れない。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await updateFolder(db, folder, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await assert.rejects(
      updateFolder(db, folder, { title: '古い状態からの更新' }),
      FolderStaleError,
    );
    const stored = await findFolderById(db, folder.id);
    assert.equal(stored?.visibility, 'protected');
    assert.ok(stored?.passcode_hash);
    assert.equal(stored?.title, '資料');
  });

  test('同じ状態から同じ slug へ 2 回改名した場合、2 回目は重複ではなく競合として失敗。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await updateFolder(db, folder, { slug: 'moved' });
    await assert.rejects(
      updateFolder(db, folder, { slug: 'moved' }),
      FolderStaleError,
    );
    assert.deepEqual(await listFolderAliases(db, folder.id), ['notes']);
  });

  test('古い状態から自分の別名の slug へ改名しようとして失敗した場合、別名は消えない。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await addFolderAlias(db, folder, 'alias-one');
    await updateFolder(db, folder, { title: '先に別の更新が入った' });
    await assert.rejects(
      updateFolder(db, folder, { slug: 'alias-one' }),
      FolderStaleError,
    );
    assert.deepEqual(await listFolderAliases(db, folder.id), ['alias-one']);
    assert.equal((await findFolderById(db, folder.id))?.slug, 'notes');
  });

  test('更新の間に別の要求がフォルダを削除していた場合の更新に失敗。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await deleteFolder(db, folder);
    await assert.rejects(
      updateFolder(db, folder, { title: '削除後の更新' }),
      FolderNotFoundError,
    );
    await assert.rejects(
      updateFolder(db, folder, { slug: 'another' }),
      FolderNotFoundError,
    );
  });
});

describe('addFolderAlias と removeFolderAlias', () => {
  test('別名の追加と削除に成功。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await addFolderAlias(db, folder, 'alias-one');
    await addFolderAlias(db, folder, 'alias-two');
    assert.deepEqual(await listFolderAliases(db, folder.id), [
      'alias-one',
      'alias-two',
    ]);
    assert.equal(await removeFolderAlias(db, folder, 'alias-one'), true);
    assert.deepEqual(await listFolderAliases(db, folder.id), ['alias-two']);
  });

  test('別名の追加の間にフォルダが削除されていた場合の追加に失敗。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await deleteFolder(db, folder);
    await assert.rejects(
      addFolderAlias(db, folder, 'alias-one'),
      FolderNotFoundError,
    );
  });

  test('存在しない別名の削除は false を返す。他のフォルダの別名は削除しない。', async () => {
    const { db } = createSqliteD1();
    const a = await createFolder(db, { ...BASE_INPUT, slug: 'folder-a' });
    const b = await createFolder(db, { ...BASE_INPUT, slug: 'folder-b' });
    await addFolderAlias(db, b.folder, 'alias-b');
    assert.equal(await removeFolderAlias(db, a.folder, 'missing'), false);
    assert.equal(await removeFolderAlias(db, a.folder, 'alias-b'), false);
    assert.deepEqual(await listFolderAliases(db, b.folder.id), ['alias-b']);
  });

  test('フォルダ自身の slug、他のフォルダの slug、他の別名と同じ別名の追加に失敗。', async () => {
    const { db } = createSqliteD1();
    const a = await createFolder(db, { ...BASE_INPUT, slug: 'folder-a' });
    const b = await createFolder(db, { ...BASE_INPUT, slug: 'folder-b' });
    await addFolderAlias(db, b.folder, 'alias-b');
    await assert.rejects(
      addFolderAlias(db, a.folder, 'folder-a'),
      FolderSlugTakenError,
    );
    await assert.rejects(
      addFolderAlias(db, a.folder, 'folder-b'),
      FolderSlugTakenError,
    );
    await assert.rejects(
      addFolderAlias(db, a.folder, 'alias-b'),
      FolderSlugTakenError,
    );
    await assert.rejects(
      addFolderAlias(db, b.folder, 'alias-b'),
      FolderSlugTakenError,
    );
  });

  test('別名の数が上限に達した後の追加に失敗。削除すると、再び追加に成功。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    for (let i = 0; i < MAX_FOLDER_ALIASES; i += 1) {
      await addFolderAlias(db, folder, `alias-${i}`);
    }
    await assert.rejects(
      addFolderAlias(db, folder, 'one-more'),
      FolderAliasLimitError,
    );
    await removeFolderAlias(db, folder, 'alias-0');
    await addFolderAlias(db, folder, 'one-more');
  });

  test('別名の上限は、フォルダごとに数える。', async () => {
    const { db } = createSqliteD1();
    const a = await createFolder(db, { ...BASE_INPUT, slug: 'folder-a' });
    const b = await createFolder(db, { ...BASE_INPUT, slug: 'folder-b' });
    for (let i = 0; i < MAX_FOLDER_ALIASES; i += 1) {
      await addFolderAlias(db, a.folder, `alias-a-${i}`);
    }
    await addFolderAlias(db, b.folder, 'alias-b-0');
  });
});

describe('deleteFolder', () => {
  test('空のフォルダの削除に成功。別名も消える。', async () => {
    const { db, sqlite } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    await addFolderAlias(db, folder, 'old-name');
    await deleteFolder(db, folder);
    assert.equal(await findFolderById(db, folder.id), null);
    assert.equal(await findFolderBySlug(db, 'old-name'), null);
    const count = sqlite
      .prepare('SELECT COUNT(*) AS n FROM folder_aliases')
      .get();
    assert.equal(count?.n, 0);
  });

  test('削除していない文書が残るフォルダの削除に失敗し、何も変えない。', async () => {
    const { db, sqlite } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    insertDocument(sqlite, 'doc-live', folder.id);
    insertDocument(sqlite, 'doc-gone', folder.id, { status: 'deleted' });
    await assert.rejects(deleteFolder(db, folder), FolderNotEmptyError);
    assert.ok(await findFolderById(db, folder.id));
    const gone = sqlite
      .prepare('SELECT folder_id FROM documents WHERE id = ?')
      .get('doc-gone');
    assert.equal(gone?.folder_id, folder.id);
  });

  test('期限切れの文書が残るフォルダの削除に失敗。', async () => {
    const { db, sqlite } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    insertDocument(sqlite, 'doc-old', folder.id, {
      expiresAt: '2020-01-01T00:00:00.000Z',
    });
    await assert.rejects(deleteFolder(db, folder), FolderNotEmptyError);
  });

  test('削除済みの文書だけが残るフォルダは、所属を外して削除に成功。', async () => {
    const { db, sqlite } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    insertDocument(sqlite, 'doc-gone', folder.id, { status: 'deleted' });
    await deleteFolder(db, folder);
    assert.equal(await findFolderById(db, folder.id), null);
    const gone = sqlite
      .prepare('SELECT folder_id FROM documents WHERE id = ?')
      .get('doc-gone');
    assert.equal(gone?.folder_id, null);
  });

  test('他のフォルダの文書には影響しない。', async () => {
    const { db, sqlite } = createSqliteD1();
    const a = await createFolder(db, { ...BASE_INPUT, slug: 'folder-a' });
    const b = await createFolder(db, { ...BASE_INPUT, slug: 'folder-b' });
    insertDocument(sqlite, 'doc-b', b.folder.id);
    await deleteFolder(db, a.folder);
    assert.ok(await findFolderById(db, b.folder.id));
    const doc = sqlite
      .prepare('SELECT folder_id FROM documents WHERE id = ?')
      .get('doc-b');
    assert.equal(doc?.folder_id, b.folder.id);
  });
});

describe('listFolders', () => {
  const NOW = new Date('2026-12-14T00:00:00.000Z');

  test('公開のフォルダだけを、新着順に返す。', async () => {
    const { db, sqlite } = createSqliteD1();
    const first = await createFolder(db, { ...BASE_INPUT, slug: 'first' });
    await createFolder(db, {
      ...BASE_INPUT,
      slug: 'hidden',
      visibility: 'unlisted',
    });
    await createFolder(db, {
      ...BASE_INPUT,
      slug: 'locked',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const last = await createFolder(db, { ...BASE_INPUT, slug: 'last' });
    sqlite
      .prepare('UPDATE folders SET created_at = ? WHERE id = ?')
      .run('2026-12-01T00:00:00.000Z', first.folder.id);
    sqlite
      .prepare('UPDATE folders SET created_at = ? WHERE id = ?')
      .run('2026-12-02T00:00:00.000Z', last.folder.id);
    const { rows, hasNext } = await listFolders(
      db,
      { page: 1, limit: 10 },
      NOW,
    );
    assert.equal(hasNext, false);
    assert.deepEqual(
      rows.map((row) => row.slug),
      ['last', 'first'],
    );
  });

  test('所有者を指定すると、公開範囲によらず所有するフォルダだけを返す。', async () => {
    const { db } = createSqliteD1();
    await createFolder(db, {
      ...BASE_INPUT,
      slug: 'mine-public',
      owner: OWNER_A,
    });
    await createFolder(db, {
      ...BASE_INPUT,
      slug: 'mine-locked',
      visibility: 'protected',
      passcode: 'abcd1234',
      owner: OWNER_A,
    });
    await createFolder(db, { ...BASE_INPUT, slug: 'theirs', owner: OWNER_B });
    await createFolder(db, { ...BASE_INPUT, slug: 'anonymous' });
    const { rows, hasNext } = await listFolders(
      db,
      { owner: OWNER_A, page: 1, limit: 10 },
      NOW,
    );
    assert.equal(hasNext, false);
    assert.deepEqual(rows.map((row) => row.slug).sort(), [
      'mine-locked',
      'mine-public',
    ]);
  });

  test('所有者の指定は、プロバイダも照合する。同じ ID でも別のプロバイダのフォルダは返さない。', async () => {
    const { db } = createSqliteD1();
    await createFolder(db, {
      ...BASE_INPUT,
      slug: 'github-side',
      owner: OWNER_A,
    });
    await createFolder(db, {
      ...BASE_INPUT,
      slug: 'discord-side',
      owner: { ownerProvider: 'discord', ownerUserId: OWNER_A.ownerUserId },
    });
    const { rows } = await listFolders(
      db,
      { owner: OWNER_A, page: 1, limit: 10 },
      NOW,
    );
    assert.deepEqual(
      rows.map((row) => row.slug),
      ['github-side'],
    );
  });

  test('文書の件数は、公開中で期限内のものだけを数える。', async () => {
    const { db, sqlite } = createSqliteD1();
    const { folder } = await createFolder(db, { ...BASE_INPUT, slug: 'notes' });
    insertDocument(sqlite, 'doc-live', folder.id);
    insertDocument(sqlite, 'doc-future', folder.id, {
      // 実行日に依存して期限切れにならないよう、現在からの相対で指定する。
      expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
    });
    insertDocument(sqlite, 'doc-old', folder.id, {
      expiresAt: '2020-01-01T00:00:00.000Z',
    });
    insertDocument(sqlite, 'doc-gone', folder.id, { status: 'deleted' });
    insertDocument(sqlite, 'doc-frozen', folder.id, { status: 'suspended' });
    insertDocument(sqlite, 'doc-other', null);
    const { rows } = await listFolders(db, { page: 1, limit: 10 }, NOW);
    assert.equal(rows[0].document_count, 2);
  });

  test('ページを分けて返し、次のページの有無を示す。', async () => {
    const { db, sqlite } = createSqliteD1();
    for (let i = 0; i < 5; i += 1) {
      const { folder } = await createFolder(db, {
        ...BASE_INPUT,
        slug: `folder-${i}`,
      });
      sqlite
        .prepare('UPDATE folders SET created_at = ? WHERE id = ?')
        .run(`2026-12-0${i + 1}T00:00:00.000Z`, folder.id);
    }
    const page1 = await listFolders(db, { page: 1, limit: 2 }, NOW);
    const page3 = await listFolders(db, { page: 3, limit: 2 }, NOW);
    const page4 = await listFolders(db, { page: 4, limit: 2 }, NOW);
    assert.deepEqual(
      page1.rows.map((row) => row.slug),
      ['folder-4', 'folder-3'],
    );
    assert.deepEqual(
      page3.rows.map((row) => row.slug),
      ['folder-0'],
    );
    assert.equal(page4.rows.length, 0);
    assert.equal(page1.hasNext, true);
    assert.equal(page3.hasNext, false);
    assert.equal(page4.hasNext, false);
  });
});

describe('listFolders: 次のページの判定', () => {
  const NOW = new Date('2026-12-14T00:00:00.000Z');

  test('残りがちょうど 1 ページ分のときは、次のページが無い。', async () => {
    const { db } = createSqliteD1();
    for (let i = 0; i < 4; i += 1) {
      await createFolder(db, { ...BASE_INPUT, slug: `folder-${i}` });
    }
    const first = await listFolders(db, { page: 1, limit: 2 }, NOW);
    const second = await listFolders(db, { page: 2, limit: 2 }, NOW);
    assert.equal(first.rows.length, 2);
    assert.equal(first.hasNext, true);
    assert.equal(second.rows.length, 2);
    assert.equal(second.hasNext, false);
  });

  test('総件数を数える問い合わせを発行しない。', async () => {
    const { db } = createSqliteD1();
    await createFolder(db, { ...BASE_INPUT, slug: 'folder-0' });
    const queries: string[] = [];
    const recordingDb = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'prepare') {
          return (query: string) => {
            queries.push(query);
            return target.prepare(query);
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    await listFolders(recordingDb, { page: 1, limit: 10 }, NOW);
    assert.ok(
      queries.some((query) => query.includes('LIMIT ? OFFSET ?')),
      '一覧の問い合わせが見つかりません。',
    );
    assert.ok(
      !queries.some((query) => query.includes('COUNT(*) AS total')),
      '総件数を数えています。',
    );
  });
});

describe('toFolderResponse', () => {
  test('ハッシュを含めず、投稿の受付と保護を真偽値で返す。', async () => {
    const { db } = createSqliteD1();
    const { folder } = await createFolder(db, {
      ...BASE_INPUT,
      visibility: 'protected',
      passcode: 'abcd1234',
      acceptSubmissions: true,
      owner: OWNER_A,
    });
    const response = toFolderResponse(folder, ['alias-one']);
    assert.equal(response.isProtected, true);
    assert.equal(response.acceptSubmissions, true);
    assert.deepEqual(response.aliases, ['alias-one']);
    assert.equal(response.ownerUserId, 'owner-a');
    const serialized = JSON.stringify(response);
    assert.ok(!serialized.includes('hash'));
    assert.ok(!('passcode_hash' in response));
    assert.ok(!('edit_token_hash' in response));
  });

  test('親、深さ、実効の公開範囲を返し、保護の継承を保護の状態に含める。', () => {
    // 保護の親から継承した、公開の子の行。
    const child: FolderRecord = {
      id: 'child-id',
      slug: 'child',
      title: '子',
      description: null,
      owner_user_id: 'owner-a',
      owner_provider: 'github',
      parent_id: 'parent-id',
      path: '/parent-id/child-id/',
      depth: 1,
      visibility: 'public',
      effective_visibility: 'protected',
      access_root_id: 'parent-id',
      passcode_hash: null,
      tag_limit: null,
      accept_submissions: 0,
      edit_token_hash: null,
      created_at: '2026-12-14T00:00:00.000Z',
      updated_at: '2026-12-14T00:00:00.000Z',
    };
    const response = toFolderResponse(child, []);
    assert.equal(response.parentId, 'parent-id');
    assert.equal(response.depth, 1);
    assert.equal(response.visibility, 'public');
    assert.equal(response.effectiveVisibility, 'protected');
    assert.equal(response.isProtected, true);
  });
});
