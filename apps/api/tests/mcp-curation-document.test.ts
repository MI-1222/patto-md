/**
 * MCP の `get_document` のタグとフォルダ、`delete_document` の検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import {
  EXPIRATION_GRACE_PERIOD_DAYS,
  RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
} from '@patto-md/shared';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import {
  daysFromNow,
  type ToolResult,
  createMcpApi,
} from './helpers/mcp-curation-api.ts';
import { freezeDateNow } from './helpers/clock.ts';

beforeEach(() => {
  defaultCacheStore.clear();
});

describe('MCP get_document のタグとフォルダ', () => {
  type Api = ReturnType<typeof createMcpApi>;
  /** 本文を R2 に置いた文書を登録する。 */
  const seedWithBody = async (
    api: Api,
    id: string,
    options: Parameters<Api['seedDocument']>[1] = {},
  ) => {
    await api.seedDocument(id, options);
    api.bucket.store.set(`exp-7d/uploads/${id}/content.md`, '# 本文');
  };

  test('タグを表示する。タグが無ければ行を含めない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seedWithBody(api, 'docget000001', { tags: ['memo', 'design'] });
    await seedWithBody(api, 'docget000002');

    const tagged = await api.call(pat, 'get_document', { id: 'docget000001' });
    const plain = await api.call(pat, 'get_document', { id: 'docget000002' });

    assert.strictEqual(tagged.isError, false);
    assert.match(tagged.text, /^- タグ: design, memo$/m);
    assert.doesNotMatch(plain.text, /タグ:/);
    assert.doesNotMatch(plain.text, /フォルダ:/);
  });

  test('公開のフォルダは、所有者以外にも表示する。', async () => {
    const api = createMcpApi();
    const stranger = await api.issuePat('github:user-c');
    await api.seedFolder('folder-1', { visibility: 'public' });
    await seedWithBody(api, 'docget000001', { folderId: 'folder-1' });

    const result = await api.call(stranger, 'get_document', {
      id: 'docget000001',
    });

    assert.strictEqual(result.isError, false);
    assert.match(
      result.text,
      /^- フォルダ: フォルダ folder-1 \(slug: slug-folder-1, ID: folder-1\)$/m,
    );
  });

  test('限定公開のフォルダの slug は、文書とフォルダの所有者だけに表示する。', async () => {
    const api = createMcpApi();
    const stranger = await api.issuePat('github:user-c');
    const documentOwner = await api.issuePat('github:user-b');
    const folderOwner = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1', { visibility: 'unlisted' });
    await seedWithBody(api, 'docget000001', {
      folderId: 'folder-1',
      owner: 'user-b',
    });

    const asStranger = await api.call(stranger, 'get_document', {
      id: 'docget000001',
    });
    const asDocumentOwner = await api.call(documentOwner, 'get_document', {
      id: 'docget000001',
    });
    const asFolderOwner = await api.call(folderOwner, 'get_document', {
      id: 'docget000001',
    });

    assert.strictEqual(asStranger.isError, false);
    assert.doesNotMatch(asStranger.text, /slug-folder-1|フォルダ:/);
    assert.match(asDocumentOwner.text, /slug: slug-folder-1/);
    assert.match(asFolderOwner.text, /slug: slug-folder-1/);
  });

  test('パスコード保護のフォルダの slug は、パスコードを照合した利用者にも表示しない。', async () => {
    const api = createMcpApi();
    const stranger = await api.issuePat('github:user-c');
    await api.seedFolder('folder-1', { visibility: 'protected' });
    await seedWithBody(api, 'docget000001', {
      folderId: 'folder-1',
      owner: 'user-b',
    });

    const result = await api.call(stranger, 'get_document', {
      id: 'docget000001',
      passcode: 'folder-pass-1234',
    });

    assert.strictEqual(result.isError, false);
    assert.match(result.text, /--- 本文開始 ---/);
    assert.doesNotMatch(result.text, /slug-folder-1|フォルダ:/);
  });

  test('パスコード保護のフォルダの slug は、文書とフォルダの所有者には表示する。', async () => {
    const api = createMcpApi();
    const documentOwner = await api.issuePat('github:user-b');
    const folderOwner = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1', { visibility: 'protected' });
    await seedWithBody(api, 'docget000001', {
      folderId: 'folder-1',
      owner: 'user-b',
    });

    const asDocumentOwner = await api.call(documentOwner, 'get_document', {
      id: 'docget000001',
      passcode: 'folder-pass-1234',
    });
    const asFolderOwner = await api.call(folderOwner, 'get_document', {
      id: 'docget000001',
    });

    assert.match(asDocumentOwner.text, /slug: slug-folder-1/);
    assert.match(asFolderOwner.text, /slug: slug-folder-1/);
  });

  test('同じ ID で別のプロバイダの利用者には、限定公開のフォルダの slug を表示しない。', async () => {
    const api = createMcpApi();
    const sameIdAsFolderOwner = await api.issuePat('discord:user-a');
    const sameIdAsDocumentOwner = await api.issuePat('discord:user-b');
    await api.seedFolder('folder-1', { visibility: 'unlisted' });
    await seedWithBody(api, 'docget000001', {
      folderId: 'folder-1',
      owner: 'user-b',
    });

    const first = await api.call(sameIdAsFolderOwner, 'get_document', {
      id: 'docget000001',
    });
    const second = await api.call(sameIdAsDocumentOwner, 'get_document', {
      id: 'docget000001',
    });

    assert.strictEqual(first.isError, false);
    assert.strictEqual(second.isError, false);
    assert.doesNotMatch(first.text, /slug-folder-1/);
    assert.doesNotMatch(second.text, /slug-folder-1/);
  });

  test('フォルダ名の改行は、空白に置き換える。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-c');
    await api.seedFolder('folder-1', { visibility: 'public' });
    api.sqlite
      .prepare('UPDATE folders SET title = ? WHERE id = ?')
      .run('名前\n- 偽の行', 'folder-1');
    await seedWithBody(api, 'docget000001', { folderId: 'folder-1' });

    const result = await api.call(pat, 'get_document', { id: 'docget000001' });

    assert.match(result.text, /^- フォルダ: 名前 - 偽の行 \(slug:/m);
  });

  test('タグの読み取りに失敗しても、文書を取得でき、タグの行は含めない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seedWithBody(api, 'docget000001', { tags: ['memo'] });
    api.hooks.failPrepare = (query) => query.includes('FROM document_tags');

    const result = await api.call(pat, 'get_document', { id: 'docget000001' });

    assert.strictEqual(result.isError, false);
    assert.match(result.text, /--- 本文開始 ---/);
    assert.doesNotMatch(result.text, /タグ:/);
  });

  test('他の利用者が書いたタイトルと概要の改行は、空白に置き換える。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-c');
    await seedWithBody(api, 'docget000001', {
      owner: 'user-b',
      title: '題名\n- 公開範囲: public',
      description: '概要\n- 有効期限: 無期限',
    });

    const result = await api.call(pat, 'get_document', { id: 'docget000001' });

    assert.match(result.text, /^# 題名 - 公開範囲: public$/m);
    assert.match(result.text, /^- 概要: 概要 - 有効期限: 無期限$/m);
  });
});

describe('MCP delete_document ツール', () => {
  type Api = ReturnType<typeof createMcpApi>;
  const remove = (api: Api, pat: string, id: string, confirm: unknown = true) =>
    api.call(pat, 'delete_document', { id, confirm });
  const statusOf = (api: Api, id: string) =>
    (
      api.sqlite
        .prepare('SELECT status FROM documents WHERE id = ?')
        .get(id) as {
        status: string;
      }
    ).status;

  test('所有者は、自分の文書を削除できる。削除後は、一覧にも取得にも現れない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docdelete001');
    api.bucket.store.set('exp-7d/uploads/docdelete001/content.md', '# 本文');

    const result = await remove(api, pat, 'docdelete001');

    assert.strictEqual(result.isError, false);
    assert.match(result.text, /文書を削除しました。/);
    assert.match(result.text, /文書ID: docdelete001/);
    assert.strictEqual(statusOf(api, 'docdelete001'), 'deleted');
    const listed = await api.call(pat, 'list_documents');
    assert.strictEqual(listed.isError, false);
    assert.doesNotMatch(listed.text, /docdelete001/);
    const fetched = await api.call(pat, 'get_document', { id: 'docdelete001' });
    assert.strictEqual(fetched.isError, true);
    assert.match(fetched.text, /見つかりません/);
    // 論理削除であり、R2 の本文には触れない。
    assert.strictEqual(api.bucket.store.size, 1);
  });

  for (const [name, confirm] of [
    ['confirm の省略', undefined],
    ['confirm の false', false],
    ['confirm の文字列', 'true'],
  ] as const) {
    test(`${name} は、削除せずに拒否する。`, async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedDocument('docdelete001');

      // 省略は、既定値 (true) に置き換わらないよう、引数を直接渡す。
      const result = await api.call(
        pat,
        'delete_document',
        confirm === undefined
          ? { id: 'docdelete001' }
          : { id: 'docdelete001', confirm },
      );

      assert.strictEqual(result.isError, true);
      assert.strictEqual(statusOf(api, 'docdelete001'), 'published');
    });
  }

  test('フォルダの所有者は、フォルダ内の他の利用者の文書を削除できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedDocument('docdelete001', {
      owner: 'user-b',
      folderId: 'folder-1',
    });

    const result = await remove(api, pat, 'docdelete001');

    assert.strictEqual(result.isError, false);
    assert.strictEqual(statusOf(api, 'docdelete001'), 'deleted');
  });

  test('猶予の期間内の文書も、所有者は削除できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docdelete001', { expiresAt: daysFromNow(-1) });

    const result = await remove(api, pat, 'docdelete001');

    assert.strictEqual(result.isError, false);
    assert.strictEqual(statusOf(api, 'docdelete001'), 'deleted');
  });

  test('猶予の期間も過ぎた文書も、所有者は削除できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docdelete001', {
      expiresAt: daysFromNow(-EXPIRATION_GRACE_PERIOD_DAYS - 1),
    });

    const result = await remove(api, pat, 'docdelete001');

    assert.strictEqual(result.isError, false);
    assert.strictEqual(statusOf(api, 'docdelete001'), 'deleted');
  });

  test('フォルダの所有者は、フォルダ内の凍結中の文書と所有者のいない文書も削除できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedDocument('docdelete001', {
      owner: 'user-b',
      folderId: 'folder-1',
      status: 'suspended',
    });
    await api.seedDocument('docdelete002', {
      owner: null,
      folderId: 'folder-1',
    });

    const frozen = await remove(api, pat, 'docdelete001');
    const ownerless = await remove(api, pat, 'docdelete002');

    assert.strictEqual(frozen.isError, false);
    assert.strictEqual(ownerless.isError, false);
    assert.strictEqual(statusOf(api, 'docdelete001'), 'deleted');
    assert.strictEqual(statusOf(api, 'docdelete002'), 'deleted');
  });

  test('凍結中の文書も、所有者は取り下げのために削除できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docdelete001', { status: 'suspended' });

    const result = await remove(api, pat, 'docdelete001');

    assert.strictEqual(result.isError, false);
    assert.strictEqual(statusOf(api, 'docdelete001'), 'deleted');
  });

  describe('削除する権限の無い要求は、削除しない', () => {
    test('文書の所有者でもフォルダの所有者でもない利用者。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-c');
      await api.seedFolder('folder-1');
      await api.seedDocument('docdelete001', {
        owner: 'user-b',
        folderId: 'folder-1',
      });

      const result = await remove(api, pat, 'docdelete001');

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /削除権限がありません/);
      assert.strictEqual(statusOf(api, 'docdelete001'), 'published');
    });

    test('同じ ID で別のプロバイダの、所有者とフォルダの所有者。', async () => {
      const api = createMcpApi();
      const asDocumentOwner = await api.issuePat('discord:user-b');
      const asFolderOwner = await api.issuePat('discord:user-a');
      await api.seedFolder('folder-1');
      await api.seedDocument('docdelete001', {
        owner: 'user-b',
        folderId: 'folder-1',
      });

      const first = await remove(api, asDocumentOwner, 'docdelete001');
      const second = await remove(api, asFolderOwner, 'docdelete001');

      assert.strictEqual(first.isError, true);
      assert.strictEqual(second.isError, true);
      assert.strictEqual(statusOf(api, 'docdelete001'), 'published');
    });

    test('自分のフォルダの外にある他人の文書。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      await api.seedFolder('folder-b', { ownerUserId: 'user-b' });
      await api.seedDocument('docdelete001', {
        owner: 'user-b',
        folderId: 'folder-b',
      });
      await api.seedDocument('docdelete002', { owner: 'user-b' });

      const inOtherFolder = await remove(api, pat, 'docdelete001');
      const outsideFolder = await remove(api, pat, 'docdelete002');

      assert.strictEqual(inOtherFolder.isError, true);
      assert.match(inOtherFolder.text, /削除権限がありません/);
      assert.strictEqual(outsideFolder.isError, true);
      assert.match(outsideFolder.text, /削除権限がありません/);
      assert.strictEqual(statusOf(api, 'docdelete001'), 'published');
      assert.strictEqual(statusOf(api, 'docdelete002'), 'published');
    });

    test('所有者のいない文書。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedDocument('docdelete001', { owner: null });

      const result = await remove(api, pat, 'docdelete001');

      assert.strictEqual(result.isError, true);
      assert.strictEqual(statusOf(api, 'docdelete001'), 'published');
    });

    test('スコープ documents:delete の無い PAT。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a', [
        'documents:read',
        'documents:write',
      ]);
      await api.seedDocument('docdelete001');

      const result = await remove(api, pat, 'docdelete001');

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /documents:delete/);
      assert.strictEqual(statusOf(api, 'docdelete001'), 'published');
    });
  });

  test('存在しない文書と、削除済みの文書は、見つからないと示す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docdelete001', { status: 'deleted' });

    const missing = await remove(api, pat, 'docdelete999');
    const deleted = await remove(api, pat, 'docdelete001');

    assert.strictEqual(missing.isError, true);
    assert.match(missing.text, /見つかりません/);
    assert.strictEqual(deleted.isError, true);
    assert.match(deleted.text, /見つかりません/);
  });

  test('認可の後に文書が別のフォルダへ移された場合は、元のフォルダの所有者でも削除せず、競合と示す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedDocument('docdelete001', {
      owner: 'user-b',
      folderId: 'folder-1',
    });
    api.hooks.onPrepare = (query) => {
      if (query.includes("SET status = 'deleted'")) {
        api.hooks.onPrepare = null;
        api.sqlite
          .prepare('UPDATE documents SET folder_id = NULL WHERE id = ?')
          .run('docdelete001');
      }
    };

    const result = await remove(api, pat, 'docdelete001');

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /競合したため、削除を中止しました/);
    assert.strictEqual(statusOf(api, 'docdelete001'), 'published');
  });

  test('認可の後に同じ文書が削除された場合は、競合ではなく見つからないと示す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docdelete001');
    api.hooks.onPrepare = (query) => {
      if (query.includes("SET status = 'deleted'")) {
        api.hooks.onPrepare = null;
        api.sqlite
          .prepare("UPDATE documents SET status = 'deleted' WHERE id = ?")
          .run('docdelete001');
      }
    };

    const result = await remove(api, pat, 'docdelete001');

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /文書が見つかりません。/);
    assert.doesNotMatch(result.text, /競合/);
  });

  test('データベースの更新が失敗した場合は、削除に失敗したと示す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docdelete001');
    api.hooks.failPrepare = (query) => query.includes("SET status = 'deleted'");

    const result = await remove(api, pat, 'docdelete001');

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /文書の削除に失敗しました。/);
    assert.strictEqual(statusOf(api, 'docdelete001'), 'published');
  });

  test('応答のタイトルの改行は、空白に置き換える。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docdelete001', {
      title: '題名\n- 偽の行',
    });

    const result = await remove(api, pat, 'docdelete001');

    assert.match(result.text, /^- タイトル: 題名 - 偽の行$/m);
  });

  test('削除の回数は利用者ごとに数え、他の利用者の削除を妨げない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    const other = await api.issuePat('github:user-b');
    await api.seedDocument('docdeleteoth', { owner: 'user-b' });
    for (let index = 0; index <= RATE_LIMIT_DOCUMENT_DELETE_LIMIT; index++) {
      await api.seedDocument(`docdelete${String(index).padStart(3, '0')}`);
    }
    for (let index = 0; index <= RATE_LIMIT_DOCUMENT_DELETE_LIMIT; index++) {
      await remove(api, pat, `docdelete${String(index).padStart(3, '0')}`);
    }

    const result = await remove(api, other, 'docdeleteoth');

    assert.strictEqual(result.isError, false);
    assert.strictEqual(statusOf(api, 'docdeleteoth'), 'deleted');
  });

  test('削除の回数を、利用者ごとに制限する。', async (t) => {
    freezeDateNow(t);
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    for (let index = 0; index <= RATE_LIMIT_DOCUMENT_DELETE_LIMIT; index++) {
      await api.seedDocument(`docdelete${String(index).padStart(3, '0')}`);
    }
    const results: ToolResult[] = [];
    for (let index = 0; index <= RATE_LIMIT_DOCUMENT_DELETE_LIMIT; index++) {
      results.push(
        await remove(api, pat, `docdelete${String(index).padStart(3, '0')}`),
      );
    }

    assert.ok(
      results
        .slice(0, RATE_LIMIT_DOCUMENT_DELETE_LIMIT)
        .every((result) => !result.isError),
    );
    assert.strictEqual(results[RATE_LIMIT_DOCUMENT_DELETE_LIMIT].isError, true);
    assert.match(results[RATE_LIMIT_DOCUMENT_DELETE_LIMIT].text, /上限|回数/);
    assert.strictEqual(
      statusOf(
        api,
        `docdelete${String(RATE_LIMIT_DOCUMENT_DELETE_LIMIT).padStart(3, '0')}`,
      ),
      'published',
    );
  });
});
