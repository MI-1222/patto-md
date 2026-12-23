/**
 * MCP の操作に伴う同時編集の部屋への通知と、編集を保護フォルダに限る設定の検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import { createRoomRecorder } from './helpers/collab-room-recorder.ts';
import { createMcpApi } from './helpers/mcp-curation-api.ts';

beforeEach(() => {
  defaultCacheStore.clear();
});

describe('MCP の同時編集の部屋への通知', () => {
  const setup = async (collabUntil: string | null) => {
    const room = createRoomRecorder();
    const api = createMcpApi({ COLLAB_ROOM: room.namespace });
    const pat = await api.issuePat('github:user-a');
    await api.seedDocument('docroom00001');
    api.bucket.store.set('exp-7d/uploads/docroom00001/content.md', '# 本文');
    api.sqlite
      .prepare('UPDATE documents SET collab_until = ? WHERE id = ?')
      .run(collabUntil, 'docroom00001');
    return { api, pat, room };
  };

  test('貸出がある文書の削除では、部屋へ gone を通知。', async () => {
    const { api, pat, room } = await setup('2099-01-01T00:00:00.000Z');

    const result = await api.call(pat, 'delete_document', {
      id: 'docroom00001',
      confirm: true,
    });

    assert.strictEqual(result.isError, false, result.text);
    assert.deepStrictEqual(
      room.calls.map((call) => [call.documentId, call.path]),
      [['docroom00001', '/internal/revoke/gone']],
    );
  });

  test('貸出が無い文書の削除では、部屋へ通知しない。', async () => {
    const { api, pat, room } = await setup(null);

    await api.call(pat, 'delete_document', {
      id: 'docroom00001',
      confirm: true,
    });

    assert.deepStrictEqual(room.calls, []);
  });

  test('貸出の期限が切れたまま接続が残る文書の更新では、部屋へ changed を通知。', async () => {
    const { api, pat, room } = await setup('2020-01-01T00:00:00.000Z');

    const result = await api.call(pat, 'update_document', {
      id: 'docroom00001',
      content: '# 更新後',
    });

    assert.strictEqual(result.isError, false);
    assert.deepStrictEqual(
      room.calls.map((call) => call.path),
      ['/internal/revoke/changed'],
    );
  });
});

describe('MCP の編集を保護フォルダに限る設定', () => {
  type Api = ReturnType<typeof createMcpApi>;
  /** 保護フォルダ `team` と、その外のフォルダを用意した環境を作る。 */
  const createRestrictedApi = async (
    envOverrides: Record<string, unknown> = { EDIT_PROTECTED_FOLDERS: 'team' },
  ) => {
    const api = createMcpApi(envOverrides);
    const pat = await api.issuePat('github:user-a');
    await api.seedFolder('folder-team', { slug: 'team' });
    await api.seedFolder('folder-other', { slug: 'other' });
    return { api, pat };
  };
  const publish = (api: Api, pat: string, extra: Record<string, unknown>) =>
    api.call(pat, 'publish_document', {
      title: '登録する文書',
      content: '# 本文',
      expiration: '7days',
      ...extra,
    });
  const documentCount = (api: Api) =>
    (
      api.sqlite.prepare('SELECT COUNT(*) AS n FROM documents').get() as {
        n: number;
      }
    ).n;
  const statusOf = (api: Api, id: string) =>
    (
      api.sqlite
        .prepare('SELECT status FROM documents WHERE id = ?')
        .get(id) as { status: string }
    ).status;

  test('保護フォルダへの公開に成功。', async () => {
    const { api, pat } = await createRestrictedApi();

    const result = await publish(api, pat, { folderId: 'folder-team' });

    assert.strictEqual(result.isError, false);
  });

  test('保護フォルダの外への公開と、フォルダを指定しない公開は拒否し、本文を保存しない。', async () => {
    const { api, pat } = await createRestrictedApi();

    for (const extra of [{ folderId: 'folder-other' }, {}]) {
      const result = await publish(api, pat, extra);

      assert.strictEqual(result.isError, true);
      assert.match(
        result.text,
        /指定されたフォルダの中の文書だけを編集できます/,
      );
    }
    assert.strictEqual(documentCount(api), 0);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });

  test('保護フォルダの外の文書の更新は拒否。', async () => {
    const { api, pat } = await createRestrictedApi();
    await api.seedDocument('docoutside01', { folderId: 'folder-other' });

    const result = await api.call(pat, 'update_document', {
      id: 'docoutside01',
      content: '# 更新後',
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /指定されたフォルダの中の文書だけを編集できます/);
  });

  test('保護フォルダの外へ文書を移す更新は拒否。', async () => {
    const { api, pat } = await createRestrictedApi();
    await api.seedDocument('docinside001', { folderId: 'folder-team' });

    const result = await api.call(pat, 'update_document', {
      id: 'docinside001',
      content: '# 更新後',
      folderId: 'folder-other',
    });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /指定されたフォルダの中の文書だけを編集できます/);
  });

  test('保護フォルダの外の文書の削除は拒否し、中の文書の削除に成功。', async () => {
    const { api, pat } = await createRestrictedApi();
    await api.seedDocument('docoutside02', { folderId: 'folder-other' });
    await api.seedDocument('docinside002', { folderId: 'folder-team' });

    const rejected = await api.call(pat, 'delete_document', {
      id: 'docoutside02',
      confirm: true,
    });
    const deleted = await api.call(pat, 'delete_document', {
      id: 'docinside002',
      confirm: true,
    });

    assert.strictEqual(rejected.isError, true);
    assert.match(
      rejected.text,
      /指定されたフォルダの中の文書だけを編集できます/,
    );
    assert.strictEqual(statusOf(api, 'docoutside02'), 'published');
    assert.strictEqual(deleted.isError, false);
    assert.strictEqual(statusOf(api, 'docinside002'), 'deleted');
  });

  test('設定が無ければ、フォルダを指定しない公開に成功。', async () => {
    const { api, pat } = await createRestrictedApi({});

    assert.strictEqual((await publish(api, pat, {})).isError, false);
  });

  test('設定の値が不正な場合は、許可に倒さず拒否し、本文を保存しない。', async () => {
    const { api, pat } = await createRestrictedApi({
      EDIT_PROTECTED_FOLDERS: 'a b',
    });

    const result = await publish(api, pat, { folderId: 'folder-team' });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /サーバーの設定が不正です/);
    assert.deepStrictEqual(api.bucket.putKeys, []);
  });
});
