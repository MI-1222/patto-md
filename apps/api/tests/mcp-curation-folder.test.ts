/**
 * MCP のフォルダの操作 (`manage_folder`、階層フォルダ、`remove_folder_tag`) の検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import {
  EDIT_TOKEN_PREFIX,
  MAX_FOLDER_DEPTH,
  MAX_FOLDERS_PER_OWNER,
  RATE_LIMIT_FOLDER_CREATE_LIMIT,
  RATE_LIMIT_FOLDER_UPDATE_LIMIT,
} from '@patto-md/shared';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import {
  type ToolResult,
  createMcpApi,
  blockOf,
} from './helpers/mcp-curation-api.ts';
import { freezeDateNow } from './helpers/clock.ts';

beforeEach(() => {
  defaultCacheStore.clear();
});

describe('MCP manage_folder ツール', () => {
  type Api = ReturnType<typeof createMcpApi>;
  const manage = (api: Api, pat: string, args: Record<string, unknown>) =>
    api.call(pat, 'manage_folder', args);
  const folderRows = (api: Api) =>
    api.sqlite
      .prepare('SELECT * FROM folders ORDER BY created_at, id')
      .all() as Array<Record<string, unknown>>;
  const idOf = (text: string) => /^- ID: (.+)$/m.exec(text)?.[1] ?? '';

  describe('作成', () => {
    test('名前だけで、自分が所有する限定公開のフォルダを作る。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');

      const result = await manage(api, pat, {
        action: 'create',
        title: '設計メモ',
      });

      assert.strictEqual(result.isError, false);
      const [row] = folderRows(api);
      assert.strictEqual(folderRows(api).length, 1);
      assert.strictEqual(row?.title, '設計メモ');
      assert.strictEqual(row?.visibility, 'unlisted');
      assert.strictEqual(row?.accept_submissions, 0);
      assert.strictEqual(row?.owner_user_id, 'user-a');
      assert.strictEqual(row?.owner_provider, 'github');
      assert.strictEqual(row?.passcode_hash, null);
      assert.strictEqual(idOf(result.text), row?.id);
      assert.match(result.text, /公開範囲: unlisted/);
      assert.match(result.text, /投稿の受け付け: 受け付けていない/);
      assert.match(result.text, new RegExp(`/f/${String(row?.slug)}`));
    });

    test('応答に、管理用トークンとそのハッシュを含めない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');

      const result = await manage(api, pat, {
        action: 'create',
        title: '設計メモ',
      });

      const [row] = folderRows(api);
      assert.ok(!result.text.includes(String(row?.edit_token_hash)));
      assert.ok(!result.text.includes(EDIT_TOKEN_PREFIX));
    });

    test('説明と公開範囲 (public) を指定できる。作成したフォルダは list_folders に載る。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');

      const created = await manage(api, pat, {
        action: 'create',
        title: '公開メモ',
        description: '説明文',
        visibility: 'public',
      });
      const listed = await api.call(pat, 'list_folders');

      assert.strictEqual(created.isError, false);
      assert.match(created.text, /公開範囲: public/);
      assert.match(created.text, /説明: 説明文/);
      assert.match(listed.text, new RegExp(`- ID: ${idOf(created.text)}`));
    });

    test('応答のフォルダ名と説明の改行は、空白に置き換える。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');

      const result = await manage(api, pat, {
        action: 'create',
        title: '名前\n- ID: 偽',
        description: '説明\n- ID: 偽',
      });

      assert.strictEqual(result.isError, false);
      assert.strictEqual((result.text.match(/^- ID: /gm) ?? []).length, 1);
    });

    test('パスコード保護の公開範囲は、MCP から作れない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');

      const result = await manage(api, pat, {
        action: 'create',
        title: '保護',
        visibility: 'protected',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /public と unlisted/);
      assert.strictEqual(folderRows(api).length, 0);
    });

    test('空や空白だけの説明は、省略を促して断り、フォルダを作らない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');

      for (const description of ['', '   ']) {
        const result = await manage(api, pat, {
          action: 'create',
          title: '設計メモ',
          description,
        });
        assert.strictEqual(result.isError, true);
        assert.match(result.text, /省略/);
      }
      assert.strictEqual(folderRows(api).length, 0);
    });

    test('名前が無い場合は、フォルダを作らない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');

      const result = await manage(api, pat, { action: 'create' });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /名前の指定が必要/);
      assert.strictEqual(folderRows(api).length, 0);
    });

    test('documents:write を持たない PAT は、フォルダを作れない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a', ['documents:read']);

      const result = await manage(api, pat, {
        action: 'create',
        title: '設計メモ',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /documents:write/);
      assert.strictEqual(folderRows(api).length, 0);
    });

    test('OAuth のアカウントに紐づかない PAT でのタグの削除に失敗。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('anonymous-user');

      const result = await api.call(pat, 'remove_folder_tag', {
        folderId: 'folder-1',
        tag: 'mcp',
        confirm: true,
      });

      assert.strictEqual(result.isError, true);
      assert.match(
        result.text,
        /GitHub か Discord のアカウントに紐づく認証トークン/,
      );
    });

    test('OAuth のアカウントに紐づかない PAT は、所有者のいないフォルダを作れない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('anonymous-user');

      const result = await manage(api, pat, {
        action: 'create',
        title: '設計メモ',
      });

      assert.strictEqual(result.isError, true);
      assert.match(
        result.text,
        /GitHub か Discord のアカウントに紐づく認証トークン/,
      );
      assert.strictEqual(folderRows(api).length, 0);
    });

    test('所有するフォルダが上限に達している場合は、作らずに断る。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      for (let index = 0; index < MAX_FOLDERS_PER_OWNER; index++) {
        await api.seedFolder(`folder-${index}`);
      }

      const result = await manage(api, pat, {
        action: 'create',
        title: '上限の外',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, new RegExp(`${MAX_FOLDERS_PER_OWNER} 件`));
      assert.match(result.text, /人間に整理を依頼/);
      assert.strictEqual(folderRows(api).length, MAX_FOLDERS_PER_OWNER);
    });
  });

  describe('回数制限と上限の境界', () => {
    test('作成の回数を、利用者ごとに制限する。', async (t) => {
      freezeDateNow(t);
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      const results: ToolResult[] = [];
      for (let index = 0; index <= RATE_LIMIT_FOLDER_CREATE_LIMIT; index++) {
        results.push(
          await manage(api, pat, { action: 'create', title: `作成${index}` }),
        );
      }

      assert.ok(
        results
          .slice(0, RATE_LIMIT_FOLDER_CREATE_LIMIT)
          .every((result) => !result.isError),
      );
      assert.strictEqual(
        results[RATE_LIMIT_FOLDER_CREATE_LIMIT]?.isError,
        true,
      );
      assert.strictEqual(
        folderRows(api).length,
        RATE_LIMIT_FOLDER_CREATE_LIMIT,
      );
    });

    test('作成を使い切っても、変更の枠は別に残る。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      for (let index = 0; index < RATE_LIMIT_FOLDER_CREATE_LIMIT; index++) {
        await manage(api, pat, { action: 'create', title: `作成${index}` });
      }

      const results: ToolResult[] = [];
      for (let index = 0; index < RATE_LIMIT_FOLDER_UPDATE_LIMIT; index++) {
        results.push(
          await manage(api, pat, {
            action: 'update',
            folderId: 'folder-1',
            title: `名前${index}`,
          }),
        );
      }

      assert.ok(results.every((result) => !result.isError));
    });

    test('変更を使い切っても、作成の枠は別に残る。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      for (let index = 0; index < RATE_LIMIT_FOLDER_UPDATE_LIMIT; index++) {
        await manage(api, pat, {
          action: 'update',
          folderId: 'folder-1',
          title: `名前${index}`,
        });
      }

      const created = await manage(api, pat, {
        action: 'create',
        title: '作成',
      });

      assert.strictEqual(created.isError, false);
    });

    test('他の利用者が回数を使い切っても、自分の作成と変更は妨げられない。', async (t) => {
      freezeDateNow(t);
      const api = createMcpApi();
      const exhausted = await api.issuePat('github:user-b');
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      await api.seedFolder('folder-2', { ownerUserId: 'user-b' });
      for (let index = 0; index <= RATE_LIMIT_FOLDER_CREATE_LIMIT; index++) {
        await manage(api, exhausted, {
          action: 'create',
          title: `作成${index}`,
        });
      }
      const exhaustedResults: ToolResult[] = [];
      for (let index = 0; index <= RATE_LIMIT_FOLDER_UPDATE_LIMIT; index++) {
        exhaustedResults.push(
          await manage(api, exhausted, {
            action: 'update',
            folderId: 'folder-2',
            title: `名前${index}`,
          }),
        );
      }
      assert.strictEqual(exhaustedResults.at(-1)?.isError, true);

      const created = await manage(api, pat, {
        action: 'create',
        title: '自分の作成',
      });
      const updated = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        title: '自分の変更',
      });

      assert.strictEqual(created.isError, false);
      assert.strictEqual(updated.isError, false);
    });

    test('変更の回数を、利用者ごとに制限し、制限の後は変えない。', async (t) => {
      freezeDateNow(t);
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      const results: ToolResult[] = [];
      for (let index = 0; index <= RATE_LIMIT_FOLDER_UPDATE_LIMIT; index++) {
        results.push(
          await manage(api, pat, {
            action: 'update',
            folderId: 'folder-1',
            title: `名前${index}`,
          }),
        );
      }

      assert.ok(
        results
          .slice(0, RATE_LIMIT_FOLDER_UPDATE_LIMIT)
          .every((result) => !result.isError),
      );
      assert.strictEqual(
        results[RATE_LIMIT_FOLDER_UPDATE_LIMIT]?.isError,
        true,
      );
      assert.strictEqual(
        folderRows(api)[0]?.title,
        `名前${RATE_LIMIT_FOLDER_UPDATE_LIMIT - 1}`,
      );
    });

    test('上限の 1 件手前までは作成できる。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      for (let index = 0; index < MAX_FOLDERS_PER_OWNER - 1; index++) {
        await api.seedFolder(`folder-${index}`);
      }

      const result = await manage(api, pat, {
        action: 'create',
        title: '最後の 1 件',
      });

      assert.strictEqual(result.isError, false);
      assert.strictEqual(folderRows(api).length, MAX_FOLDERS_PER_OWNER);
    });
  });

  describe('変更', () => {
    test('名前と説明だけを変え、公開範囲、投稿の受け付け、slug は変えない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1', {
        visibility: 'protected',
        acceptSubmissions: true,
      });
      const before = folderRows(api)[0];

      const result = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        title: '新しい名前',
        description: '新しい説明',
      });

      assert.strictEqual(result.isError, false);
      const after = folderRows(api)[0];
      assert.strictEqual(after?.title, '新しい名前');
      assert.strictEqual(after?.description, '新しい説明');
      assert.strictEqual(after?.visibility, 'protected');
      assert.strictEqual(after?.accept_submissions, 1);
      assert.strictEqual(after?.slug, before?.slug);
      assert.strictEqual(after?.passcode_hash, before?.passcode_hash);
      assert.match(result.text, /名前: 新しい名前/);
      assert.doesNotMatch(result.text, /公開中の文書/);
    });

    test('名前だけの変更は説明を保ち、説明に null を指定すると消える。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      api.sqlite
        .prepare("UPDATE folders SET description = '元の説明' WHERE id = ?")
        .run('folder-1');

      await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        title: '名前だけ',
      });
      assert.strictEqual(folderRows(api)[0]?.description, '元の説明');

      const cleared = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        description: null,
      });

      assert.strictEqual(cleared.isError, false);
      assert.strictEqual(folderRows(api)[0]?.description, null);
      assert.strictEqual(folderRows(api)[0]?.title, '名前だけ');
    });

    test('他の利用者のフォルダと存在しないフォルダは、同じ文面で断り、変えない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-b', { ownerUserId: 'user-b' });
      const before = folderRows(api);

      const other = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-b',
        title: '乗っ取り',
      });
      const missing = await manage(api, pat, {
        action: 'update',
        folderId: 'no-such-folder',
        title: '乗っ取り',
      });

      assert.strictEqual(other.isError, true);
      assert.strictEqual(other.text, missing.text);
      assert.match(other.text, /フォルダが見つかりません/);
      assert.deepStrictEqual(folderRows(api), before);
    });

    test('同じ ID で別のプロバイダの利用者は、変更できない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('discord:user-a');
      await api.seedFolder('folder-1');
      const before = folderRows(api);

      const result = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        title: '乗っ取り',
      });

      assert.strictEqual(result.isError, true);
      assert.deepStrictEqual(folderRows(api), before);
    });

    test('documents:write を持たない PAT は、変更できない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a', ['documents:read']);
      await api.seedFolder('folder-1');
      const before = folderRows(api);

      const result = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        title: '変更',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /documents:write/);
      assert.deepStrictEqual(folderRows(api), before);
    });

    test('空の説明は断り、説明を消さない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      api.sqlite
        .prepare("UPDATE folders SET description = '元の説明' WHERE id = ?")
        .run('folder-1');

      const result = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        title: '名前',
        description: '',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /null を指定してください/);
      assert.strictEqual(folderRows(api)[0]?.description, '元の説明');
      assert.notStrictEqual(folderRows(api)[0]?.title, '名前');
    });

    test('読み取りの後にフォルダが削除された場合は、見つからないと断る。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      api.hooks.onPrepare = (query) => {
        if (/^\s*UPDATE folders/.test(query)) {
          api.sqlite.prepare('DELETE FROM folders').run();
          api.hooks.onPrepare = null;
        }
      };

      const result = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        title: '変更',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /フォルダが見つかりません/);
    });

    test('公開範囲の変更は断り、変えない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1', { visibility: 'protected' });
      const before = folderRows(api);

      const result = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        visibility: 'public',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /公開範囲は、MCP から変更できません/);
      assert.deepStrictEqual(folderRows(api), before);
    });

    test('読み取りの後に別の操作が変えていた場合は、上書きせず、やり直しを促す。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      api.hooks.onPrepare = (query) => {
        if (/^\s*UPDATE folders/.test(query)) {
          api.sqlite
            .prepare(
              "UPDATE folders SET updated_at = '2099-01-01T00:00:00.000Z'",
            )
            .run();
          api.hooks.onPrepare = null;
        }
      };

      const result = await manage(api, pat, {
        action: 'update',
        folderId: 'folder-1',
        title: '競合',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /別の操作で変更されました/);
      assert.notStrictEqual(folderRows(api)[0]?.title, '競合');
    });
  });
});

describe('MCP の階層フォルダ', () => {
  type Api = ReturnType<typeof createMcpApi>;
  const manage = (api: Api, pat: string, args: Record<string, unknown>) =>
    api.call(pat, 'manage_folder', args);
  const idOf = (text: string) => /^- ID: (.+)$/m.exec(text)?.[1] ?? '';

  /** 親の下に子フォルダを作り、その ID を返す。 */
  async function createChild(
    api: Api,
    pat: string,
    parentId: string,
    title: string,
    visibility: 'public' | 'unlisted' = 'public',
  ) {
    const result = await manage(api, pat, {
      action: 'create',
      title,
      parentId,
      visibility,
    });
    assert.strictEqual(result.isError, false, result.text);
    return idOf(result.text);
  }

  test('自分が所有するフォルダの下に、子フォルダを作れる。応答に親と深さを含める。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    const result = await manage(api, pat, {
      action: 'create',
      title: '子',
      parentId: 'folder-1',
    });
    assert.strictEqual(result.isError, false, result.text);
    assert.match(result.text, /親フォルダID: folder-1/);
    assert.match(result.text, /階層の深さ: 1/);
    const row = api.sqlite
      .prepare('SELECT parent_id, owner_user_id FROM folders WHERE id = ?')
      .get(idOf(result.text));
    assert.strictEqual(row?.parent_id, 'folder-1');
    assert.strictEqual(row?.owner_user_id, 'user-a');
  });

  test('保護の親の下の子は、実効の公開範囲が保護で、応答にそれを示す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1', { visibility: 'protected' });
    const result = await manage(api, pat, {
      action: 'create',
      title: '子',
      parentId: 'folder-1',
      visibility: 'public',
    });
    assert.match(
      result.text,
      /公開範囲: public \(親の設定を含めた実効: protected\)/,
    );
  });

  test('他の利用者のフォルダと存在しないフォルダは、同じエラーで親にできない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-b', { ownerUserId: 'user-b' });
    for (const parentId of ['folder-b', 'missing-folder']) {
      const result = await manage(api, pat, {
        action: 'create',
        title: '子',
        parentId,
      });
      assert.strictEqual(result.isError, true, parentId);
      assert.match(result.text, /親のフォルダが見つかりません/);
    }
    const count = api.sqlite.prepare('SELECT COUNT(*) AS n FROM folders').get();
    assert.strictEqual(count?.n, 1);
  });

  test('変更では、親を指定できない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedFolder('folder-2');
    const result = await manage(api, pat, {
      action: 'update',
      folderId: 'folder-1',
      title: '名前',
      parentId: 'folder-2',
    });
    assert.strictEqual(result.isError, true);
    assert.match(result.text, /親のフォルダは、MCP から変更できません/);
  });

  test('深さの上限を超える子フォルダは作れない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    // 作成の回数制限に掛からないよう、上限の 1 つ手前の深さまで、行を直接挿入する。
    await api.seedFolder('folder-0');
    let path = '/folder-0/';
    let parentId = 'folder-0';
    for (let depth = 1; depth < MAX_FOLDER_DEPTH; depth += 1) {
      const id = `folder-${depth}`;
      path = `${path}${id}/`;
      api.sqlite
        .prepare(
          `INSERT INTO folders
             (id, slug, title, parent_id, path, depth, visibility, effective_visibility,
              owner_user_id, owner_provider)
           VALUES (?, ?, ?, ?, ?, ?, 'public', 'public', 'user-a', 'github')`,
        )
        .run(id, `slug-${id}`, id, parentId, path, depth);
      parentId = id;
    }
    const result = await manage(api, pat, {
      action: 'create',
      title: '深すぎる',
      parentId,
    });
    assert.strictEqual(result.isError, true);
    assert.match(result.text, /階層は/);
  });

  test('list_documents と list_tags は、descendants で子孫のフォルダの文書だけを対象にする。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedFolder('folder-sibling');
    await api.seedFolder('folder-other', { ownerUserId: 'user-b' });
    const childId = await createChild(api, pat, 'folder-1', '子', 'unlisted');
    const grandId = await createChild(api, pat, childId, '孫', 'unlisted');
    await api.seedDocument('doc-parent-01', {
      folderId: 'folder-1',
      tags: ['a'],
    });
    await api.seedDocument('doc-child-001', {
      folderId: childId,
      owner: 'user-b',
      tags: ['a', 'b'],
    });
    await api.seedDocument('doc-grand-001', {
      folderId: grandId,
      tags: ['c'],
    });
    await api.seedDocument('doc-sibling-1', {
      folderId: 'folder-sibling',
      tags: ['z'],
    });
    await api.seedDocument('doc-other-001', {
      folderId: 'folder-other',
      owner: 'user-b',
      tags: ['y'],
    });
    await api.seedDocument('doc-outside-1', { tags: ['x'] });

    const direct = await api.call(pat, 'list_documents', {
      folder: 'slug-folder-1',
    });
    assert.match(direct.text, /このページ 1件/);
    const withChildren = await api.call(pat, 'list_documents', {
      folder: 'slug-folder-1',
      descendants: true,
    });
    assert.match(withChildren.text, /このページ 3件/);
    for (const id of ['doc-parent-01', 'doc-child-001', 'doc-grand-001']) {
      assert.match(withChildren.text, new RegExp(id));
    }
    for (const id of ['doc-sibling-1', 'doc-other-001', 'doc-outside-1']) {
      assert.doesNotMatch(withChildren.text, new RegExp(id));
    }

    const tagsDirect = await api.call(pat, 'list_tags', {
      folder: 'slug-folder-1',
    });
    assert.doesNotMatch(tagsDirect.text, /- b \(/);
    const tagsAll = await api.call(pat, 'list_tags', {
      folder: 'slug-folder-1',
      descendants: true,
    });
    assert.match(tagsAll.text, /- a \(2\)/);
    assert.match(tagsAll.text, /- b \(1\)/);
    assert.match(tagsAll.text, /- c \(1\)/);
    for (const tag of ['x', 'y', 'z']) {
      assert.doesNotMatch(tagsAll.text, new RegExp(`- ${tag} \\(`));
    }
  });

  test('利用者 ID が同じでも、プロバイダが違う利用者のフォルダは、親にできない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    api.sqlite
      .prepare(
        `INSERT INTO folders
           (id, slug, title, parent_id, path, depth, visibility, effective_visibility,
            owner_user_id, owner_provider)
         VALUES ('folder-discord', 'slug-folder-discord', 'discord', NULL,
           '/folder-discord/', 0, 'public', 'public', 'user-a', 'discord')`,
      )
      .run();
    const result = await manage(api, pat, {
      action: 'create',
      title: '子',
      parentId: 'folder-discord',
    });
    assert.strictEqual(result.isError, true);
    assert.match(result.text, /親のフォルダが見つかりません/);
  });

  test('list_folders は、子フォルダの親と深さを示す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    const childId = await createChild(api, pat, 'folder-1', '子');
    const result = await api.call(pat, 'list_folders');
    assert.match(blockOf(result.text, childId), /親フォルダID: folder-1/);
    assert.match(blockOf(result.text, childId), /階層の深さ: 1/);
    assert.match(blockOf(result.text, 'folder-1'), /階層の深さ: 0/);
    assert.doesNotMatch(blockOf(result.text, 'folder-1'), /親フォルダID/);
  });
});

describe('MCP remove_folder_tag ツール', () => {
  type Api = ReturnType<typeof createMcpApi>;
  const removeTag = (api: Api, pat: string, args: Record<string, unknown>) =>
    api.call(pat, 'remove_folder_tag', args);
  const tagsOf = (api: Api, id: string) =>
    api.sqlite
      .prepare(
        'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
      )
      .all(id)
      .map((row) => String(row.tag));
  /** 親フォルダ、子フォルダ、別の所有者のフォルダのそれぞれに、同じタグを持つ文書を置く。 */
  const seed = async (api: Api) => {
    await api.seedFolder('parent-1');
    await api.seedFolder('child-1');
    api.sqlite
      .prepare(
        `UPDATE folders SET parent_id = 'parent-1', path = '/parent-1/child-1/', depth = 1
         WHERE id = 'child-1'`,
      )
      .run();
    await api.seedFolder('grand-1');
    api.sqlite
      .prepare(
        `UPDATE folders SET parent_id = 'child-1', path = '/parent-1/child-1/grand-1/', depth = 2
         WHERE id = 'grand-1'`,
      )
      .run();
    await api.seedFolder('other-1', { ownerUserId: 'user-b' });
    await api.seedDocument('doc-grand-001', {
      folderId: 'grand-1',
      tags: ['draft'],
    });
    await api.seedDocument('doc-parent-01', {
      folderId: 'parent-1',
      tags: ['draft', 'keep'],
    });
    await api.seedDocument('doc-child-001', {
      folderId: 'child-1',
      tags: ['draft'],
      owner: 'user-c',
    });
    await api.seedDocument('doc-other-001', {
      folderId: 'other-1',
      tags: ['draft'],
    });
    await api.seedDocument('doc-free-0001', { tags: ['draft'] });
  };

  test('フォルダと子孫のフォルダの文書から、他の利用者の投稿も含めてタグを外す。他の範囲とタグは変えない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seed(api);

    const result = await removeTag(api, pat, {
      folderId: 'parent-1',
      tag: 'Draft',
      confirm: true,
    });

    assert.strictEqual(result.isError, false);
    assert.match(result.text, /外した文書の件数: 3/);
    assert.deepStrictEqual(tagsOf(api, 'doc-grand-001'), []);
    assert.deepStrictEqual(tagsOf(api, 'doc-parent-01'), ['keep']);
    assert.deepStrictEqual(tagsOf(api, 'doc-child-001'), []);
    assert.deepStrictEqual(tagsOf(api, 'doc-other-001'), ['draft']);
    assert.deepStrictEqual(tagsOf(api, 'doc-free-0001'), ['draft']);
  });

  test('confirm が true でない呼び出しは、何も外さずに失敗。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seed(api);

    for (const confirm of [false, undefined, 'true']) {
      const result = await removeTag(api, pat, {
        folderId: 'parent-1',
        tag: 'draft',
        confirm,
      });
      assert.strictEqual(result.isError, true);
    }
    assert.deepStrictEqual(tagsOf(api, 'doc-parent-01'), ['draft', 'keep']);
  });

  test('他の利用者のフォルダと存在しないフォルダは、同じ失敗になり、何も外さない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seed(api);

    const other = await removeTag(api, pat, {
      folderId: 'other-1',
      tag: 'draft',
      confirm: true,
    });
    const missing = await removeTag(api, pat, {
      folderId: 'missing-1',
      tag: 'draft',
      confirm: true,
    });

    assert.strictEqual(other.isError, true);
    assert.strictEqual(other.text, missing.text);
    assert.deepStrictEqual(tagsOf(api, 'doc-other-001'), ['draft']);
  });

  test('書き込みのスコープが無い PAT は失敗。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a', ['documents:read']);
    await seed(api);

    const result = await removeTag(api, pat, {
      folderId: 'parent-1',
      tag: 'draft',
      confirm: true,
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /documents:write/);
    assert.deepStrictEqual(tagsOf(api, 'doc-parent-01'), ['draft', 'keep']);
  });

  test('削除済みの文書のタグは外さず、件数にも数えない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seed(api);
    api.sqlite
      .prepare("UPDATE documents SET status = 'deleted' WHERE id = ?")
      .run('doc-child-001');

    const result = await removeTag(api, pat, {
      folderId: 'parent-1',
      tag: 'draft',
      confirm: true,
    });

    assert.match(result.text, /外した文書の件数: 2/);
    assert.deepStrictEqual(tagsOf(api, 'doc-child-001'), ['draft']);
  });
});
