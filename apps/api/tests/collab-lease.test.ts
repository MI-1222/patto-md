/**
 * 同時編集中の貸出 (`collab_until`) による、本文の更新の拒否の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { DocumentCommitResponse } from '@patto-md/shared';
import { Hono } from 'hono';
import {
  COLLAB_ACTIVE_MESSAGE,
  COLLAB_LEASE_MS,
  isCollabLeaseActive,
  releaseCollabLease,
  renewCollabLease,
} from '../src/collab/collab-lease.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

/** Bearer トークンの認証ヘッダーを返す。 */
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** 文書を 1 件登録した、API を呼ぶ手段を作る。 */
async function createApi() {
  const { db, sqlite } = createSqliteD1();
  const hooks = { onHead: () => {} };
  const bucket = {
    head: async () => {
      hooks.onHead();
      return { size: 100, httpMetadata: { contentType: 'text/markdown' } };
    },
    get: async () => ({
      body: '# 本文',
      httpMetadata: { contentType: 'text/markdown' },
      text: async () => '# 本文',
    }),
    put: async () => ({}),
    delete: async () => {},
  };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET: 'test-jwt-secret' };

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
          'cf-connecting-ip': `192.0.2.${clientNumber}`,
          ...headers,
        },
        body: JSON.stringify(body),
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

  /** 同時編集の貸出を、指定した期限で記録する。 */
  const lease = (until: string | null) =>
    sqlite
      .prepare('UPDATE documents SET collab_until = ? WHERE id = ?')
      .run(until, id);
  const future = () => new Date(Date.now() + 60_000).toISOString();
  const past = () => new Date(Date.now() - 60_000).toISOString();

  const update = (token: string, fields: Record<string, unknown> = {}) =>
    send(
      'PUT',
      `/api/documents/${id}`,
      {
        title: '更新後',
        contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
        ...fields,
      },
      bearer(token),
    );
  const row = () =>
    sqlite
      .prepare('SELECT title, content_r2_key FROM documents WHERE id = ?')
      .get(id) as { title: string; content_r2_key: string };

  return {
    sqlite,
    db,
    hooks,
    id,
    editToken,
    modifyToken,
    lease,
    future,
    past,
    update,
    row,
    send,
  };
}

describe('貸出の判定', () => {
  test('期限より前だけを、有効と判定。', () => {
    const now = new Date('2026-12-19T00:00:00.000Z');

    assert.equal(isCollabLeaseActive(null, now), false);
    assert.equal(isCollabLeaseActive(undefined, now), false);
    assert.equal(isCollabLeaseActive('2026-12-18T23:59:59.000Z', now), false);
    assert.equal(isCollabLeaseActive('2026-12-19T00:00:00.000Z', now), false);
    assert.equal(isCollabLeaseActive('2026-12-19T00:00:01.000Z', now), true);
  });

  test('貸出の記録と解除に成功。公開中でない文書は、記録しない。', async () => {
    const { db, sqlite, id } = await createApi();
    const now = new Date('2026-12-19T00:00:00.000Z');

    const until = await renewCollabLease(db, id, now);
    const read = () =>
      (
        sqlite
          .prepare('SELECT collab_until FROM documents WHERE id = ?')
          .get(id) as { collab_until: string | null }
      ).collab_until;
    assert.equal(
      until,
      new Date(now.getTime() + COLLAB_LEASE_MS).toISOString(),
    );
    assert.equal(read(), until);

    await releaseCollabLease(db, id);
    assert.equal(read(), null);

    sqlite.prepare("UPDATE documents SET status = 'deleted'").run();
    await renewCollabLease(db, id, now);
    assert.equal(read(), null);
  });
});

describe('同時編集中の本文の更新', () => {
  test('PUT は 409 で拒否し、文書を変更しない。', async () => {
    const api = await createApi();
    api.lease(api.future());
    const before = api.row();

    for (const token of [api.editToken, api.modifyToken]) {
      const res = await api.update(token);

      assert.equal(res.status, 409);
      assert.equal(
        ((await res.json()) as { error: { message: string } }).error.message,
        COLLAB_ACTIVE_MESSAGE,
      );
    }
    assert.deepEqual(api.row(), before);
  });

  test('貸出が無い、または期限が過ぎていれば、PUT に成功。', async () => {
    const api = await createApi();

    assert.equal((await api.update(api.editToken)).status, 200);
    api.lease(api.past());
    assert.equal((await api.update(api.editToken)).status, 200);
  });

  test('確認の後に貸出が始まった場合も、PUT は文書を変更せず 409 で拒否。', async () => {
    const api = await createApi();
    api.hooks.onHead = () => api.lease(api.future());
    const before = api.row();

    const res = await api.update(api.editToken);

    assert.equal(res.status, 409);
    assert.equal(
      ((await res.json()) as { error: { message: string } }).error.message,
      COLLAB_ACTIVE_MESSAGE,
    );
    assert.deepEqual(api.row(), before);
  });

  test('再公開 (renew) は 409 で拒否し、文書を変更しない。', async () => {
    const api = await createApi();
    api.lease(api.future());
    const before = api.row();

    const res = await api.send(
      'POST',
      `/api/documents/${api.id}/renew`,
      { expiration: '30days' },
      bearer(api.editToken),
    );

    assert.equal(res.status, 409);
    assert.deepEqual(api.row(), before);
  });

  test('本文のキーを変えない整理 (タグの付け替え) は、拒否しない。', async () => {
    const api = await createApi();
    api.lease(api.future());

    const res = await api.send(
      'PATCH',
      `/api/documents/${api.id}/organize`,
      { tags: ['メモ'] },
      bearer(api.editToken),
    );

    assert.equal(res.status, 200);
  });
});
