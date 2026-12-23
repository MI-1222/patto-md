/**
 * MCP の `publish_document` のフォルダとタグの検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { MAX_TAGS_PER_DOCUMENT } from '@patto-md/shared';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import { createMcpApi, IMAGE } from './helpers/mcp-curation-api.ts';

beforeEach(() => {
  defaultCacheStore.clear();
});

describe('MCP publish_document のフォルダとタグ', () => {
  /** 文書の件数。 */
  const countDocuments = (api: ReturnType<typeof createMcpApi>) =>
    (
      api.sqlite.prepare('SELECT COUNT(*) AS n FROM documents').get() as {
        n: number;
      }
    ).n;
  /** 登録された文書の行。 */
  const publishedRow = (api: ReturnType<typeof createMcpApi>) =>
    api.sqlite
      .prepare('SELECT id, folder_id, owner_user_id FROM documents')
      .get() as { id: string; folder_id: string | null; owner_user_id: string };
  const tagsOf = (api: ReturnType<typeof createMcpApi>, id: string) =>
    api.sqlite
      .prepare(
        'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
      )
      .all(id)
      .map((row) => String(row.tag));
  const publish = (
    api: ReturnType<typeof createMcpApi>,
    pat: string,
    extra: Record<string, unknown> = {},
  ) =>
    api.call(pat, 'publish_document', {
      title: '登録する文書',
      content: '# 本文',
      expiration: '7days',
      ...extra,
    });

  test('自分のフォルダに、タグ付きで登録できる。タグは正規化して重複を除く。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');

    const result = await publish(api, pat, {
      folderId: 'folder-1',
      tags: ['Memo', 'memo', '設計'],
    });

    assert.strictEqual(result.isError, false);
    const row = publishedRow(api);
    assert.strictEqual(row.folder_id, 'folder-1');
    assert.deepStrictEqual(tagsOf(api, row.id), ['memo', '設計']);
    assert.match(result.text, /フォルダ: フォルダ folder-1 \(ID: folder-1\)/);
    assert.match(result.text, /タグ: memo, 設計/);
  });

  test('フォルダのタグの種類の上限を超える登録に失敗し、文書も本文も残さない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    api.sqlite
      .prepare('UPDATE folders SET tag_limit = 1 WHERE id = ?')
      .run('folder-1');
    await api.seedDocument('docresident01', {
      folderId: 'folder-1',
      tags: ['alpha'],
    });

    const result = await publish(api, pat, {
      folderId: 'folder-1',
      tags: ['alpha', 'beta'],
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /タグの種類の上限/);
    assert.strictEqual(countDocuments(api), 1);
    assert.strictEqual(api.bucket.store.size, 0);
  });

  test('フォルダを省くと、フォルダに所属せずに登録する。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');

    const result = await publish(api, pat, { tags: ['memo'] });

    assert.strictEqual(result.isError, false);
    const row = publishedRow(api);
    assert.strictEqual(row.folder_id, null);
    assert.deepStrictEqual(tagsOf(api, row.id), ['memo']);
    assert.doesNotMatch(result.text, /フォルダ:/);
  });

  test('他の利用者の、投稿を受け付けているフォルダに登録できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-b', {
      ownerUserId: 'user-b',
      acceptSubmissions: true,
    });

    const result = await publish(api, pat, { folderId: 'folder-b' });

    assert.strictEqual(result.isError, false);
    const row = publishedRow(api);
    assert.strictEqual(row.folder_id, 'folder-b');
    assert.strictEqual(row.owner_user_id, 'user-a');
  });

  test('他の利用者の、投稿を受け付けていないフォルダには、何も保存せずに拒否する。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-b', { ownerUserId: 'user-b' });

    const result = await publish(api, pat, { folderId: 'folder-b' });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /投稿を受け付けていません/);
    assert.strictEqual(countDocuments(api), 0);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });

  test('他の利用者のパスコード保護のフォルダには、パスコードを照合できない旨を示して拒否する。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-b', {
      ownerUserId: 'user-b',
      visibility: 'protected',
      acceptSubmissions: true,
    });

    const result = await publish(api, pat, { folderId: 'folder-b' });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /パスコードの照合が必要です/);
    assert.match(result.text, /MCP からはパスコードを照合できない/);
    assert.strictEqual(countDocuments(api), 0);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });

  test('自分のパスコード保護のフォルダには、登録できる。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1', { visibility: 'protected' });

    const result = await publish(api, pat, { folderId: 'folder-1' });

    assert.strictEqual(result.isError, false);
    assert.strictEqual(publishedRow(api).folder_id, 'folder-1');
  });

  test('存在しないフォルダには、何も保存せずに拒否する。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');

    const result = await publish(api, pat, { folderId: 'no-such-folder' });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /フォルダが見つかりません/);
    assert.strictEqual(countDocuments(api), 0);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });

  test('確認の後にフォルダが削除された場合は、フォルダが見つからないと示し、保存した本文を消す。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    api.hooks.beforeBatch = () => {
      api.sqlite.prepare('DELETE FROM folders WHERE id = ?').run('folder-1');
    };

    const result = await publish(api, pat, {
      folderId: 'folder-1',
      content: '![図](./a.png)',
      images: [IMAGE],
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /フォルダが見つかりません/);
    assert.strictEqual(countDocuments(api), 0);
    // 本文と画像を保存した後に、すべて消している。
    assert.strictEqual(api.bucket.putKeys.length, 2);
    assert.strictEqual(api.bucket.store.size, 0);
  });

  test('拒否する要求は、画像も保存しない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-b', { ownerUserId: 'user-b' });

    const result = await publish(api, pat, {
      folderId: 'folder-b',
      content: '![図](./a.png)',
      images: [IMAGE],
    });

    assert.strictEqual(result.isError, true);
    assert.strictEqual(countDocuments(api), 0);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });

  test('フォルダの投稿権限を確認できない場合は、何も保存せずに失敗を示す。', async () => {
    const api = createMcpApi({ JWT_SECRET: undefined });
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-b', {
      ownerUserId: 'user-b',
      visibility: 'protected',
      acceptSubmissions: true,
    });

    const result = await publish(api, pat, { folderId: 'folder-b' });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /フォルダの投稿権限の確認に失敗しました。/);
    assert.strictEqual(countDocuments(api), 0);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });

  test('応答のフォルダ名の改行は、空白に置き換える。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-1');
    api.sqlite
      .prepare('UPDATE folders SET title = ? WHERE id = ?')
      .run('名前\n- 偽の行', 'folder-1');

    const result = await publish(api, pat, { folderId: 'folder-1' });

    assert.strictEqual(result.isError, false);
    assert.match(result.text, /^- フォルダ: 名前 - 偽の行 \(ID: folder-1\)$/m);
  });

  test('タグは、上限の件数まで付けられ、空の配列も受け付ける。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');
    const limit = Array.from(
      { length: MAX_TAGS_PER_DOCUMENT },
      (_, index) => `tag${index}`,
    );

    const atLimit = await publish(api, pat, { tags: limit });
    const empty = await publish(api, pat, { tags: [] });

    assert.strictEqual(atLimit.isError, false);
    assert.strictEqual(empty.isError, false);
    assert.strictEqual(countDocuments(api), 2);
  });

  test('不正なタグと上限を超える件数は、理由を示し、何も保存せずに拒否する。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a');

    const invalid = await publish(api, pat, { tags: ['a b'] });
    const tooMany = await publish(api, pat, {
      tags: Array.from(
        { length: MAX_TAGS_PER_DOCUMENT + 1 },
        (_, index) => `tag${index}`,
      ),
    });

    assert.strictEqual(invalid.isError, true);
    assert.match(invalid.text, /タグには、空白、カンマ/);
    assert.strictEqual(tooMany.isError, true);
    assert.match(
      tooMany.text,
      new RegExp(`タグは ${MAX_TAGS_PER_DOCUMENT} 件までです`),
    );
    assert.strictEqual(countDocuments(api), 0);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });

  test('フォルダの指定で、スコープ documents:write の検査は省かれない。', async () => {
    const api = createMcpApi();
    const pat = await api.issuePat('github:user-a', ['documents:read']);
    await api.seedFolder('folder-1');

    const result = await publish(api, pat, { folderId: 'folder-1' });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /documents:write/);
    assert.strictEqual(countDocuments(api), 0);
  });
});
