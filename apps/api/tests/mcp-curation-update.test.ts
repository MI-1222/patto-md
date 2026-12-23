/**
 * MCP の `update_document` のフォルダとタグ、更新日時の検査、リビジョンの退避の検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import { createMcpApi, IMAGE } from './helpers/mcp-curation-api.ts';

beforeEach(() => {
  defaultCacheStore.clear();
});

describe('MCP update_document のフォルダとタグ', () => {
  type Api = ReturnType<typeof createMcpApi>;
  const update = (
    api: Api,
    pat: string,
    id: string,
    extra: Record<string, unknown> = {},
  ) => api.call(pat, 'update_document', { id, content: '# 更新後', ...extra });
  const rowOf = (api: Api, id: string) =>
    api.sqlite
      .prepare(
        'SELECT folder_id, content_r2_key, updated_at FROM documents WHERE id = ?',
      )
      .get(id) as {
      folder_id: string | null;
      content_r2_key: string;
      updated_at: string;
    };
  const tagsOf = (api: Api, id: string) =>
    api.sqlite
      .prepare(
        'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
      )
      .all(id)
      .map((row) => String(row.tag));

  test('自分のフォルダへ移動し、タグを置き換える。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedDocument('docupdate001', { tags: ['old', 'keep'] });

    const result = await update(api, pat, 'docupdate001', {
      folderId: 'folder-1',
      tags: ['New', 'keep'],
    });

    assert.strictEqual(result.isError, false);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, 'folder-1');
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['keep', 'new']);
    assert.match(result.text, /フォルダ: フォルダ folder-1 \(ID: folder-1\)/);
    assert.match(result.text, /タグ: new, keep/);
  });

  test('フォルダのタグの種類の上限を超える更新に失敗し、本文もタグも変えない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    api.sqlite
      .prepare('UPDATE folders SET tag_limit = 1 WHERE id = ?')
      .run('folder-1');
    await api.seedDocument('docupdate001', {
      folderId: 'folder-1',
      tags: ['alpha'],
    });
    const before = rowOf(api, 'docupdate001');

    const result = await update(api, pat, 'docupdate001', {
      tags: ['alpha', 'beta'],
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /タグの種類の上限/);
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['alpha']);
    assert.deepStrictEqual(rowOf(api, 'docupdate001'), before);
    // 保存した新しい本文は、巻き戻して残さない。
    assert.strictEqual(api.bucket.putKeys.length, 1);
    assert.strictEqual(api.bucket.store.has(api.bucket.putKeys[0]), false);
  });

  test('上限を下げた後も、今のタグと同じ指定の更新に成功し、外すタグと同時の付け替えにも成功。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedDocument('docupdate001', {
      folderId: 'folder-1',
      tags: ['alpha', 'beta'],
    });
    api.sqlite
      .prepare('UPDATE folders SET tag_limit = 1 WHERE id = ?')
      .run('folder-1');

    const resaved = await update(api, pat, 'docupdate001', {
      tags: ['alpha', 'beta'],
    });
    assert.strictEqual(resaved.isError, false);
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['alpha', 'beta']);

    const reduced = await update(api, pat, 'docupdate001', {
      tags: ['alpha'],
    });
    assert.strictEqual(reduced.isError, false);
    const replaced = await update(api, pat, 'docupdate001', {
      tags: ['gamma'],
    });
    assert.strictEqual(replaced.isError, false);
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['gamma']);
  });

  test('上限に達したフォルダから移しながらの付け替えに成功。移動先の上限を超える移動に失敗。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedFolder('folder-2');
    api.sqlite
      .prepare('UPDATE folders SET tag_limit = 1 WHERE id IN (?, ?)')
      .run('folder-1', 'folder-2');
    await api.seedDocument('docupdate001', {
      folderId: 'folder-1',
      tags: ['alpha'],
    });
    // 移動元に同じ種類のタグを持つ別の文書があるため、移動元の種類は、移す文書の外すタグでは減らない。
    await api.seedDocument('docsibling01', {
      folderId: 'folder-1',
      tags: ['alpha'],
    });
    await api.seedDocument('docresident01', {
      folderId: 'folder-2',
      tags: ['other'],
    });

    const rejected = await update(api, pat, 'docupdate001', {
      folderId: 'folder-2',
    });
    assert.strictEqual(rejected.isError, true);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, 'folder-1');
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['alpha']);

    const moved = await update(api, pat, 'docupdate001', {
      folderId: 'folder-2',
      tags: ['other'],
    });
    assert.strictEqual(moved.isError, false);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, 'folder-2');
  });

  test('どのフォルダにも属さない文書に null を指定しても、変更なしと示す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docupdate001');

    const result = await update(api, pat, 'docupdate001', { folderId: null });

    assert.strictEqual(result.isError, false);
    assert.match(result.text, /フォルダ: なし \(変更なし\)/);
    assert.doesNotMatch(result.text, /外しました/);
  });

  test('応答のフォルダ名の改行は、空白に置き換える。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    api.sqlite
      .prepare('UPDATE folders SET title = ? WHERE id = ?')
      .run('名前\n- 偽の行', 'folder-1');
    await api.seedDocument('docupdate001');

    const result = await update(api, pat, 'docupdate001', {
      folderId: 'folder-1',
    });

    assert.strictEqual(result.isError, false);
    assert.match(result.text, /^- フォルダ: 名前 - 偽の行 \(ID: folder-1\)$/m);
  });

  test('自分のパスコード保護のフォルダへ移動できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1', { visibility: 'protected' });
    await api.seedDocument('docupdate001');

    const result = await update(api, pat, 'docupdate001', {
      folderId: 'folder-1',
    });

    assert.strictEqual(result.isError, false);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, 'folder-1');
  });

  test('移動先の権限を確認できない場合は、何も変えずに失敗を示す。', async () => {
    const api = createMcpApi({ JWT_SECRET: undefined });
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-b', {
      ownerUserId: 'user-b',
      visibility: 'protected',
      acceptSubmissions: true,
    });
    await api.seedDocument('docupdate001', { tags: ['old'] });

    const result = await update(api, pat, 'docupdate001', {
      folderId: 'folder-b',
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /フォルダの移動先の確認に失敗しました。/);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, null);
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['old']);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });

  test('フォルダとタグを省くと、現在の所属とタグを保つ。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedDocument('docupdate001', {
      folderId: 'folder-1',
      tags: ['keep'],
    });

    const result = await update(api, pat, 'docupdate001');

    assert.strictEqual(result.isError, false);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, 'folder-1');
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['keep']);
    assert.doesNotMatch(result.text, /フォルダ:|タグ:/);
  });

  test('folderId に null を指定するとフォルダから外し、空のタグですべて外す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedDocument('docupdate001', {
      folderId: 'folder-1',
      tags: ['a', 'b'],
    });

    const result = await update(api, pat, 'docupdate001', {
      folderId: null,
      tags: [],
    });

    assert.strictEqual(result.isError, false);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, null);
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), []);
    assert.match(result.text, /フォルダ: なし/);
    assert.match(result.text, /タグ: なし/);
  });

  test('投稿を受け付けていない他人のフォルダの文書も、同じフォルダを指定して更新できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-b', { ownerUserId: 'user-b' });
    await api.seedDocument('docupdate001', { folderId: 'folder-b' });

    const result = await update(api, pat, 'docupdate001', {
      folderId: 'folder-b',
    });

    assert.strictEqual(result.isError, false);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, 'folder-b');
    assert.match(result.text, /ID folder-b \(変更なし\)/);
  });

  test('投稿を受け付けている他人のフォルダへ移動できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-b', {
      ownerUserId: 'user-b',
      acceptSubmissions: true,
    });
    await api.seedDocument('docupdate001');

    const result = await update(api, pat, 'docupdate001', {
      folderId: 'folder-b',
    });

    assert.strictEqual(result.isError, false);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, 'folder-b');
  });

  describe('拒否する要求は、本文も所属もタグも変えず、何も保存しない', () => {
    const expectUntouched = (api: Api, originalKey: string) => {
      const row = rowOf(api, 'docupdate001');
      assert.strictEqual(row.folder_id, null);
      assert.strictEqual(row.content_r2_key, originalKey);
      assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['old']);
      assert.deepStrictEqual(api.bucket.putKeys, []);
    };
    const originalKey = 'exp-7d/uploads/docupdate001/content.md';

    test('投稿を受け付けていない他人のフォルダへの移動。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-b', { ownerUserId: 'user-b' });
      await api.seedDocument('docupdate001', { tags: ['old'] });

      const result = await update(api, pat, 'docupdate001', {
        folderId: 'folder-b',
        tags: ['new'],
        images: [IMAGE],
        content: '![図](./a.png)',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /投稿を受け付けていません/);
      expectUntouched(api, originalKey);
    });

    test('他人のパスコード保護のフォルダへの移動。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-b', {
        ownerUserId: 'user-b',
        visibility: 'protected',
        acceptSubmissions: true,
      });
      await api.seedDocument('docupdate001', { tags: ['old'] });

      const result = await update(api, pat, 'docupdate001', {
        folderId: 'folder-b',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /MCP からはパスコードを照合できない/);
      expectUntouched(api, originalKey);
    });

    test('存在しないフォルダへの移動。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedDocument('docupdate001', { tags: ['old'] });

      const result = await update(api, pat, 'docupdate001', {
        folderId: 'no-such-folder',
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /フォルダが見つかりません/);
      expectUntouched(api, originalKey);
    });

    test('不正なタグ。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedDocument('docupdate001', { tags: ['old'] });

      const result = await update(api, pat, 'docupdate001', {
        tags: ['a b'],
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /タグには、空白、カンマ/);
      expectUntouched(api, originalKey);
    });

    test('フォルダの所有者でも、他の利用者の文書は更新できない。', async () => {
      const api = createMcpApi();
      const pat = await api.issuePat('github:user-a');
      await api.seedFolder('folder-1');
      await api.seedDocument('docupdate001', {
        owner: 'user-b',
        folderId: 'folder-1',
        tags: ['old'],
      });

      const result = await update(api, pat, 'docupdate001', {
        folderId: null,
        tags: [],
      });

      assert.strictEqual(result.isError, true);
      assert.match(result.text, /更新権限がありません/);
      assert.strictEqual(rowOf(api, 'docupdate001').folder_id, 'folder-1');
      assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['old']);
    });
  });

  test('確認の後に移動先のフォルダが削除された場合は、何も変えず、保存したものを消す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedDocument('docupdate001', { tags: ['old'] });
    api.hooks.beforeBatch = () => {
      api.sqlite.prepare('DELETE FROM folders WHERE id = ?').run('folder-1');
    };

    const result = await update(api, pat, 'docupdate001', {
      folderId: 'folder-1',
      tags: ['new'],
      images: [IMAGE],
      content: '![図](./a.png)',
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /フォルダが見つかりません/);
    const row = rowOf(api, 'docupdate001');
    assert.strictEqual(row.folder_id, null);
    assert.strictEqual(
      row.content_r2_key,
      'exp-7d/uploads/docupdate001/content.md',
    );
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['old']);
    // 本文と画像を保存した後に、すべて消している。
    assert.strictEqual(api.bucket.putKeys.length, 2);
    assert.strictEqual(api.bucket.store.size, 0);
  });

  test('読み取りの後に文書が更新された場合は、競合として中止し、タグも変えない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    await api.seedDocument('docupdate001', { tags: ['old'] });
    api.hooks.beforeBatch = () => {
      api.sqlite
        .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
        .run('2099-01-01T00:00:00.000Z', 'docupdate001');
    };

    const result = await update(api, pat, 'docupdate001', {
      folderId: 'folder-1',
      tags: ['new'],
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /競合したため、更新を中止しました/);
    assert.strictEqual(rowOf(api, 'docupdate001').folder_id, null);
    assert.deepStrictEqual(tagsOf(api, 'docupdate001'), ['old']);
    assert.strictEqual(api.bucket.store.size, 0);
  });
});

describe('MCP update_document の更新日時の検査', () => {
  type Api = ReturnType<typeof createMcpApi>;
  const update = (api: Api, pat: string, extra: Record<string, unknown>) =>
    api.call(pat, 'update_document', {
      id: 'docupdate001',
      content: '# 更新後',
      ...extra,
    });
  const rowOf = (api: Api) =>
    api.sqlite
      .prepare('SELECT content_r2_key, updated_at FROM documents WHERE id = ?')
      .get('docupdate001') as { content_r2_key: string; updated_at: string };
  const seedWithBody = async (api: Api) => {
    await api.seedDocument('docupdate001');
    api.bucket.store.set('exp-7d/uploads/docupdate001/content.md', '# 旧本文');
  };
  const updatedAtLine = (text: string) =>
    /^- 更新日時: (.+)$/m.exec(text)?.[1] ?? '';

  test('get_document で取得した更新日時を指定すると、更新に成功し、新しい更新日時を返す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seedWithBody(api);
    const fetched = await api.call(pat, 'get_document', {
      id: 'docupdate001',
    });
    const expectedUpdatedAt = updatedAtLine(fetched.text);
    assert.notStrictEqual(expectedUpdatedAt, '');

    const result = await update(api, pat, { expectedUpdatedAt });

    assert.strictEqual(result.isError, false);
    const nextUpdatedAt = updatedAtLine(result.text);
    assert.match(nextUpdatedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.strictEqual(rowOf(api).updated_at, nextUpdatedAt);

    // 応答の更新日時を使って、続けて更新できる。
    const again = await update(api, pat, {
      expectedUpdatedAt: nextUpdatedAt,
    });
    assert.strictEqual(again.isError, false);
  });

  test('取得の後に更新されていた場合は、何も変えず、保存もせずに断る。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seedWithBody(api);
    const fetched = await api.call(pat, 'get_document', {
      id: 'docupdate001',
    });
    const stale = updatedAtLine(fetched.text);
    api.sqlite
      .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
      .run('2030-01-01T00:00:00.000Z', 'docupdate001');
    const before = rowOf(api);

    const result = await update(api, pat, {
      expectedUpdatedAt: stale,
      images: [IMAGE],
      content: '![図](./a.png)',
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /取得の後に更新されています/);
    assert.doesNotMatch(result.text, /2030-01-01/);
    assert.deepStrictEqual(rowOf(api), before);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });

  test('保存済みより新しい更新日時も、一致しないため断る。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seedWithBody(api);
    const before = rowOf(api);

    const result = await update(api, pat, {
      expectedUpdatedAt: '2099-01-01T00:00:00.000Z',
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /取得の後に更新されています/);
    assert.deepStrictEqual(rowOf(api), before);
  });

  test('所有者でない利用者の古い更新日時は、更新権限が無いと断り、更新日時を知らせない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-b');
    await seedWithBody(api);
    api.sqlite
      .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
      .run('2030-01-01T00:00:00.000Z', 'docupdate001');

    const result = await update(api, pat, {
      expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /更新権限がありません/);
    assert.doesNotMatch(result.text, /2030-01-01/);
  });

  test('更新日時を指定しない更新は、これまでどおり成功する。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docupdate001');

    const result = await update(api, pat, {});

    assert.strictEqual(result.isError, false);
  });

  test('公開の応答の更新日時を、続く更新の expectedUpdatedAt に使える。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    const published = await api.call(pat, 'publish_document', {
      title: '新規',
      content: '# 新規',
    });
    assert.strictEqual(published.isError, false);
    const id = /^- ドキュメントID: (.+)$/m.exec(published.text)?.[1] ?? '';

    const result = await api.call(pat, 'update_document', {
      id,
      content: '# 更新後',
      expectedUpdatedAt: updatedAtLine(published.text),
    });

    assert.strictEqual(result.isError, false);
  });

  test('空の更新日時は、入力の検証で断る。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docupdate001');

    const result = await update(api, pat, { expectedUpdatedAt: '' });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /更新日時が空です/);
  });
});

describe('MCP update_document のリビジョンの退避', () => {
  type Api = ReturnType<typeof createMcpApi>;
  const update = (api: Api, pat: string, content: string) =>
    api.call(pat, 'update_document', { id: 'docrevis0001', content });
  const revisionsOf = (api: Api) =>
    api.sqlite
      .prepare(
        `SELECT * FROM document_revisions WHERE document_id = ?
         ORDER BY revision_number`,
      )
      .all('docrevis0001') as unknown as Array<{
      revision_number: number;
      title: string;
      content_r2_key: string;
      created_by_user_id: string | null;
      created_by_provider: string | null;
      created_via: string;
    }>;
  const seed = async (api: Api, revisionsEnabled = true) => {
    await api.seedDocument('docrevis0001', {
      title: '旧題名',
      revisionsEnabled,
    });
    api.bucket.store.set('exp-7d/uploads/docrevis0001/content.md', '# 旧本文');
  };

  test('更新に成功すると、置き換えた版が MCP 経由のリビジョンとして残る。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seed(api);

    const result = await update(api, pat, '# 新本文');

    assert.strictEqual(result.isError, false, result.text);
    const [revision] = revisionsOf(api);
    assert.strictEqual(revisionsOf(api).length, 1);
    assert.strictEqual(revision.revision_number, 1);
    assert.strictEqual(revision.title, '旧題名');
    assert.strictEqual(revision.created_via, 'mcp');
    assert.strictEqual(revision.created_by_user_id, 'user-a');
    assert.strictEqual(revision.created_by_provider, 'github');
    assert.match(
      revision.content_r2_key,
      /^exp-7d\/revisions\/docrevis0001\/1-[0-9a-f-]{36}\.md$/,
    );
    assert.strictEqual(
      api.bucket.store.get(revision.content_r2_key),
      '# 旧本文',
    );
  });

  test('更新を重ねると、番号が増え、各版の本文が残る。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seed(api);

    assert.strictEqual((await update(api, pat, '# 二')).isError, false);
    assert.strictEqual((await update(api, pat, '# 三')).isError, false);

    const revisions = revisionsOf(api);
    assert.deepStrictEqual(
      revisions.map((revision) => revision.revision_number),
      [1, 2],
    );
    assert.deepStrictEqual(
      revisions.map((revision) =>
        api.bucket.store.get(revision.content_r2_key),
      ),
      ['# 旧本文', '# 二'],
    );
  });

  test('確認の後に別の操作が文書を更新した場合は、リビジョンも退避した本文も残らない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seed(api);
    api.hooks.beforeBatch = () => {
      api.sqlite
        .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
        .run('2099-01-01T00:00:00.000Z', 'docrevis0001');
    };

    const result = await update(api, pat, '# 新本文');

    assert.strictEqual(result.isError, true);
    assert.strictEqual(revisionsOf(api).length, 0);
    assert.deepStrictEqual(
      [...api.bucket.store.keys()].filter((key) => key.includes('/revisions/')),
      [],
    );
  });

  test('履歴の保存が無効な文書は、更新に成功しても、リビジョンを作らない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await seed(api, false);

    const result = await update(api, pat, '# 新本文');

    assert.strictEqual(result.isError, false, result.text);
    assert.strictEqual(revisionsOf(api).length, 0);
    assert.deepStrictEqual(
      [...api.bucket.store.keys()].filter((key) => key.includes('/revisions/')),
      [],
    );
  });
});
