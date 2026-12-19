/**
 * 同時編集の部屋への、権限の変更や削除の通知の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { DocumentCommitResponse } from '@patto-md/shared';
import { Hono } from 'hono';
import { COLLAB_REVOKE_PATH_PREFIX } from '../src/collab/durable-object.ts';
import {
  revokeCollabSessions,
  revokeFolderCollabSessions,
} from '../src/lib/collab-revoke.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createRoomRecorder } from './helpers/collab-room-recorder.ts';
import { insertTopLevelFolder } from './helpers/folder-rows.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

const FUTURE = '2099-01-01T00:00:00.000Z';

/** レート制限のキーを要求ごとに分けるための連番。ファイル全体で共有する。 */
let clientNumber = 0;

describe('1 つの文書の通知', () => {
  test('貸出が無い文書には、部屋へ通知しない。', async () => {
    const { calls, namespace } = createRoomRecorder();

    await revokeCollabSessions(
      { COLLAB_ROOM: namespace },
      { id: 'doc1', collab_until: null },
      'gone',
    );
    await revokeCollabSessions(
      { COLLAB_ROOM: namespace },
      { id: 'doc1' },
      'gone',
    );

    assert.deepEqual(calls, []);
  });

  test('貸出がある文書の部屋へ、理由を添えて通知。', async () => {
    const { calls, namespace } = createRoomRecorder();

    await revokeCollabSessions(
      { COLLAB_ROOM: namespace },
      { id: 'doc1', collab_until: FUTURE },
      'access',
    );

    assert.deepEqual(calls, [
      {
        documentId: 'doc1',
        path: `${COLLAB_REVOKE_PATH_PREFIX}access`,
        method: 'POST',
      },
    ]);
  });

  test('通知に失敗しても、例外を投げない。', async () => {
    const { namespace } = createRoomRecorder({ fail: true });

    await assert.doesNotReject(
      revokeCollabSessions(
        { COLLAB_ROOM: namespace },
        { id: 'doc1', collab_until: FUTURE },
        'gone',
      ),
    );
  });
});

describe('フォルダ配下の文書の通知', () => {
  test('フォルダの配下で貸出がある公開中の文書にだけ、通知。', async () => {
    const { db, sqlite } = createSqliteD1();
    insertTopLevelFolder(sqlite, {
      id: 'folderA',
      slug: 'folder-a',
      title: 'A',
    });
    insertTopLevelFolder(sqlite, {
      id: 'folderB',
      slug: 'folder-b',
      title: 'B',
    });
    const insert = sqlite.prepare(
      `INSERT INTO documents (id, title, content_r2_key, status, created_at,
        updated_at, content_size, folder_id, collab_until)
       VALUES (?, 't', ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z',
        10, ?, ?)`,
    );
    insert.run('inA', 'k/a', 'published', 'folderA', FUTURE);
    insert.run('inAIdle', 'k/b', 'published', 'folderA', null);
    insert.run('inB', 'k/c', 'published', 'folderB', FUTURE);
    insert.run('outside', 'k/d', 'published', null, FUTURE);
    insert.run('deleted', 'k/e', 'deleted', 'folderA', FUTURE);
    const { calls, namespace } = createRoomRecorder();

    await revokeFolderCollabSessions(
      { COLLAB_ROOM: namespace, DB: db },
      '/folderA/',
      'access',
    );

    assert.deepEqual(
      calls.map((call) => call.documentId),
      ['inA'],
    );
  });
});

describe('文書の操作による通知', () => {
  /** 文書を 1 件登録した、API を呼ぶ手段を作る。 */
  async function createApi() {
    const { db, sqlite } = createSqliteD1();
    const recorder = createRoomRecorder();
    const bucket = {
      head: async () => ({
        size: 100,
        httpMetadata: { contentType: 'text/markdown' },
      }),
      get: async () => ({ size: 5, text: async () => '# 本文' }),
      put: async () => ({}),
      delete: async () => {},
    };
    const app = new Hono<AppEnv>();
    app.route('/api/documents', documentsRouter);
    const env = {
      DB: db,
      BUCKET: bucket,
      JWT_SECRET: 'test-jwt-secret',
      COLLAB_ROOM: recorder.namespace,
    };
    const send = (
      method: string,
      path: string,
      body: unknown,
      headers: Record<string, string> = {},
    ) => {
      clientNumber++;
      return app.request(
        path,
        {
          method,
          headers: {
            'Content-Type': 'application/json',
            'cf-connecting-ip': `198.51.100.${clientNumber}`,
            ...headers,
          },
          body: method === 'DELETE' ? undefined : JSON.stringify(body),
        },
        env,
      );
    };
    const created = await send('POST', '/api/documents', {
      title: '共同編集の文書',
      contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
      expiration: '7days',
      visibility: 'public',
    });
    assert.equal(created.status, 201);
    const { id, editToken, modifyToken } =
      (await created.json()) as DocumentCommitResponse;
    return {
      ...recorder,
      sqlite,
      id,
      send,
      lease: (until: string | null) =>
        sqlite
          .prepare('UPDATE documents SET collab_until = ? WHERE id = ?')
          .run(until, id),
      auth: (token: string) => ({ Authorization: `Bearer ${token}` }),
      editToken,
      modifyToken,
    };
  }

  test('削除すると、貸出がある文書の部屋へ gone を通知。', async () => {
    const api = await createApi();
    api.lease(FUTURE);

    const res = await api.send(
      'DELETE',
      `/api/documents/${api.id}`,
      undefined,
      api.auth(api.editToken),
    );

    assert.equal(res.status, 200);
    assert.deepEqual(
      api.calls.map((call) => [call.documentId, call.path]),
      [[api.id, `${COLLAB_REVOKE_PATH_PREFIX}gone`]],
    );
  });

  test('貸出が無い文書の削除では、部屋へ通知しない。', async () => {
    const api = await createApi();

    const res = await api.send(
      'DELETE',
      `/api/documents/${api.id}`,
      undefined,
      api.auth(api.editToken),
    );

    assert.equal(res.status, 200);
    assert.equal(api.calls.length, 0);
  });

  test('フォルダの移動では access を通知し、タグだけの変更では通知しない。', async () => {
    const api = await createApi();
    api.lease(FUTURE);

    const tagged = await api.send(
      'PATCH',
      `/api/documents/${api.id}/organize`,
      { tags: ['メモ'] },
      api.auth(api.editToken),
    );
    assert.equal(tagged.status, 200);
    assert.equal(api.calls.length, 0);

    // 現在と同じフォルダの指定は、移動にならない。
    const same = await api.send(
      'PATCH',
      `/api/documents/${api.id}/organize`,
      { folderId: null },
      api.auth(api.editToken),
    );
    assert.equal(same.status, 200);
    assert.equal(api.calls.length, 0);

    insertTopLevelFolder(api.sqlite, {
      id: 'moveTarget01',
      slug: 'move-target',
      title: '移動先',
    });
    api.sqlite
      .prepare('UPDATE documents SET folder_id = ? WHERE id = ?')
      .run('moveTarget01', api.id);
    const moved = await api.send(
      'PATCH',
      `/api/documents/${api.id}/organize`,
      { folderId: null },
      api.auth(api.editToken),
    );
    assert.equal(moved.status, 200);
    assert.deepEqual(
      api.calls.map((call) => call.path),
      [`${COLLAB_REVOKE_PATH_PREFIX}access`],
    );
  });

  test('貸出の期限が切れたまま接続が残る文書の再公開 (renew) は、changed を通知。', async () => {
    const api = await createApi();
    api.lease('2020-01-01T00:00:00.000Z');

    const res = await api.send(
      'POST',
      `/api/documents/${api.id}/renew`,
      { expiration: '30days' },
      api.auth(api.editToken),
    );

    assert.equal(res.status, 200);
    assert.deepEqual(
      api.calls.map((call) => call.path),
      [`${COLLAB_REVOKE_PATH_PREFIX}changed`],
    );
  });

  test('貸出の期限が切れたまま接続が残る文書の PUT は、changed を通知。', async () => {
    const api = await createApi();
    api.lease('2020-01-01T00:00:00.000Z');

    const res = await api.send(
      'PUT',
      `/api/documents/${api.id}`,
      {
        title: '更新後',
        contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
      },
      api.auth(api.modifyToken),
    );

    assert.equal(res.status, 200);
    assert.deepEqual(
      api.calls.map((call) => call.path),
      [`${COLLAB_REVOKE_PATH_PREFIX}changed`],
    );
  });
});
