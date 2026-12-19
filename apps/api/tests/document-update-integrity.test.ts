/**
 * 文書の更新 (`PUT`) が、認可した時点の版と公開中の状態に限って書き込むことの検査。
 *
 * 認可の後、書き込みの前に別の操作が文書を変更した場合を、R2 の確認の途中で SQLite を直接書き換えて再現する。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe } from 'node:test';
import {
  DOCUMENT_MODIFIED_REASON,
  type DocumentCommitResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

/** 更新のレート制限を避けるために、要求ごとに変える送信元の番号。 */
let clientNumber = 0;

/** 指定の名前を持つ本文と画像のキー。 */
function keysOf(name: string) {
  return {
    content: `exp-7d/uploads/${name}-doc/content.md`,
    image: `exp-7d/uploads/${name}-image/a.png`,
  };
}

/** テストで使う添付の入力を返す。 */
function imageAt(r2Key: string) {
  return {
    id: crypto.randomUUID(),
    fileName: 'a.png',
    fileSize: 1024,
    mimeType: 'image/png',
    r2Key,
  };
}

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、文書の API を呼ぶ手段を返す。
 *
 * `hooks.beforeHead` に関数を設定すると、更新の途中の R2 の確認で呼ばれる。
 * 認可の後、書き込みの前に、別の操作が文書を変更した状況を作れる。
 */
function createApi() {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

  const hooks: { beforeHead?: () => void } = {};

  const db = {
    prepare(query: string) {
      let params: SQLInputValue[] = [];
      const run = () => {
        const result = sqlite.prepare(query).run(...params);
        return { meta: { changes: Number(result.changes) } };
      };
      return {
        bind(...values: SQLInputValue[]) {
          params = values;
          return this;
        },
        runSync: run,
        async first() {
          return sqlite.prepare(query).get(...params) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(query).all(...params) };
        },
        async run() {
          return run();
        },
      };
    },
    async batch(statements: Array<{ runSync: () => unknown }>) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;

  const bucket = {
    head: async (key: string) => {
      const hook = hooks.beforeHead;
      hooks.beforeHead = undefined;
      hook?.();
      return key.endsWith('.md')
        ? { size: 100, httpMetadata: { contentType: 'text/markdown' } }
        : { size: 1024, httpMetadata: { contentType: 'image/png' } };
    },
    get: async () => ({
      body: '# 本文',
      httpMetadata: { contentType: 'text/markdown' },
    }),
    put: async () => ({}),
    delete: async () => {},
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);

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
          'cf-connecting-ip': `203.0.113.${clientNumber}`,
          ...headers,
        },
        body: JSON.stringify(body),
      },
      { DB: db, BUCKET: bucket },
    );
  };

  return { sqlite, send, hooks };
}

/** 文書の行を返す。 */
function readDocument(sqlite: DatabaseSync, id: string) {
  return sqlite.prepare('SELECT * FROM documents WHERE id = ?').get(id)!;
}

/** 添付のキーの一覧を返す。 */
function readAttachmentKeys(sqlite: DatabaseSync, id: string): string[] {
  return sqlite
    .prepare('SELECT r2_key FROM attachments WHERE document_id = ?')
    .all(id)
    .map((row) => String(row.r2_key));
}

/** 文書を登録し、その更新を要求する関数を返す。 */
async function createEditable(
  api: ReturnType<typeof createApi>,
  options: { visibility?: 'protected'; passcode?: string } = {},
) {
  const keys = keysOf('base');
  const res = await api.send('POST', '/api/documents', {
    title: '更新の整合',
    contentR2Key: keys.content,
    attachments: [imageAt(keys.image)],
    expiration: '7days',
    ...options,
  });
  assert.equal(res.status, 201);
  const { id, editToken } = (await res.json()) as DocumentCommitResponse;

  const update = (body: Record<string, unknown> = {}) =>
    api.send(
      'PUT',
      `/api/documents/${id}`,
      {
        title: '更新後',
        contentR2Key: keys.content,
        attachments: [imageAt(keys.image), imageAt(keysOf('added').image)],
        ...body,
      },
      { Authorization: `Bearer ${editToken}` },
    );

  return { id, keys, update };
}

describe('更新の書き込みの条件', () => {
  test('認可の後に別の操作が文書を更新した場合は 409 となり、何も書き込まない。', async () => {
    const api = createApi();
    const { id, keys, update } = await createEditable(api);
    const movedContentKey = 'exp-30d/uploads/moved-doc/content.md';
    api.hooks.beforeHead = () =>
      api.sqlite
        .prepare(
          `UPDATE documents SET content_r2_key = ?, updated_at = '2999-01-01T00:00:00.000Z' WHERE id = ?`,
        )
        .run(movedContentKey, id);

    const res = await update();

    assert.equal(res.status, 409);
    const row = readDocument(api.sqlite, id);
    assert.equal(row.content_r2_key, movedContentKey);
    assert.equal(row.title, '更新の整合');
    assert.deepEqual(readAttachmentKeys(api.sqlite, id), [keys.image]);
  });

  test('認可の後に文書が削除された場合は 404 となり、何も書き込まない。', async () => {
    const api = createApi();
    const { id, keys, update } = await createEditable(api);
    api.hooks.beforeHead = () =>
      api.sqlite
        .prepare(`UPDATE documents SET status = 'deleted' WHERE id = ?`)
        .run(id);

    const res = await update();

    assert.equal(res.status, 404);
    const row = readDocument(api.sqlite, id);
    assert.equal(row.title, '更新の整合');
    assert.equal(row.status, 'deleted');
    assert.deepEqual(readAttachmentKeys(api.sqlite, id), [keys.image]);
  });

  test('認可の後に文書が凍結された場合は 403 となり、何も書き込まない。', async () => {
    const api = createApi();
    const { id, keys, update } = await createEditable(api);
    api.hooks.beforeHead = () =>
      api.sqlite
        .prepare(`UPDATE documents SET status = 'suspended' WHERE id = ?`)
        .run(id);

    const res = await update();

    assert.equal(res.status, 403);
    const row = readDocument(api.sqlite, id);
    assert.equal(row.title, '更新の整合');
    assert.equal(row.status, 'suspended');
    assert.deepEqual(readAttachmentKeys(api.sqlite, id), [keys.image]);
  });

  test('パスコードを省いた protected の指定は、並行したパスコードの変更を書き戻さない。', async () => {
    const api = createApi();
    const { id, update } = await createEditable(api, {
      visibility: 'protected',
      passcode: '12345678',
    });
    api.hooks.beforeHead = () =>
      api.sqlite
        .prepare(
          `UPDATE documents SET passcode_hash = 'concurrent', updated_at = '2999-01-01T00:00:00.000Z' WHERE id = ?`,
        )
        .run(id);

    const res = await update({ visibility: 'protected' });

    assert.equal(res.status, 409);
    assert.equal(readDocument(api.sqlite, id).passcode_hash, 'concurrent');
  });

  test('競合が無ければ更新に成功し、本文と添付が置き換わる。', async () => {
    const api = createApi();
    const { id, update } = await createEditable(api);
    const added = keysOf('added').image;

    const res = await update();

    assert.equal(res.status, 200);
    assert.equal(readDocument(api.sqlite, id).title, '更新後');
    assert.equal(readAttachmentKeys(api.sqlite, id).includes(added), true);
  });
});

describe('編集の元にした版の更新日時 (`expectedUpdatedAt`) の検査', () => {
  /** 応答の `error.details.reason` を返す。 */
  async function readReason(res: Response): Promise<unknown> {
    const json = (await res.json()) as {
      error?: { details?: { reason?: unknown } };
    };
    return json.error?.details?.reason;
  }

  test('保存済みの更新日時と一致する場合は、更新に成功。', async () => {
    const api = createApi();
    const { id, update } = await createEditable(api);
    const current = String(readDocument(api.sqlite, id).updated_at);

    const res = await update({ expectedUpdatedAt: current });

    assert.equal(res.status, 200);
    assert.equal(readDocument(api.sqlite, id).title, '更新後');
  });

  test('保存済みの更新日時と一致しない場合は 409 となり、何も書き込まない。', async () => {
    const api = createApi();
    const { id, keys, update } = await createEditable(api);

    const res = await update({
      expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
    });

    assert.equal(res.status, 409);
    assert.equal(await readReason(res), DOCUMENT_MODIFIED_REASON);
    const row = readDocument(api.sqlite, id);
    assert.equal(row.title, '更新の整合');
    assert.deepEqual(readAttachmentKeys(api.sqlite, id), [keys.image]);
  });

  test('一致しない場合は、本文のキーの検証より前に 409 を返す。', async () => {
    const api = createApi();
    const { update } = await createEditable(api);

    const res = await update({
      contentR2Key: '../不正なキー',
      expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
    });

    assert.equal(res.status, 409);
  });

  test('指定しない更新は、他の更新を検知せず、従来どおり成功。', async () => {
    const api = createApi();
    const { id, update } = await createEditable(api);
    api.sqlite
      .prepare(
        `UPDATE documents SET updated_at = '2999-01-01T00:00:00.000Z' WHERE id = ?`,
      )
      .run(id);

    const res = await update();

    assert.equal(res.status, 200);
  });

  test('認可の後、書き込みの前に別の操作が更新した場合も、判別できる 409 を返す。', async () => {
    const api = createApi();
    const { id, update } = await createEditable(api);
    const current = String(readDocument(api.sqlite, id).updated_at);
    api.hooks.beforeHead = () =>
      api.sqlite
        .prepare(
          `UPDATE documents SET updated_at = '2999-01-01T00:00:00.000Z' WHERE id = ?`,
        )
        .run(id);

    const res = await update({ expectedUpdatedAt: current });

    assert.equal(res.status, 409);
    assert.equal(await readReason(res), DOCUMENT_MODIFIED_REASON);
    assert.equal(readDocument(api.sqlite, id).title, '更新の整合');
  });

  test('指定しない更新の競合は、統合を促す理由を付けない。', async () => {
    const api = createApi();
    const { id, update } = await createEditable(api);
    api.hooks.beforeHead = () =>
      api.sqlite
        .prepare(
          `UPDATE documents SET updated_at = '2999-01-01T00:00:00.000Z' WHERE id = ?`,
        )
        .run(id);

    const res = await update();

    assert.equal(res.status, 409);
    assert.equal(await readReason(res), undefined);
  });

  test('指定した更新でも、他の文書とのキーの重複は、統合を促す理由を付けない 409 を返す。', async () => {
    const api = createApi();
    const { id, update } = await createEditable(api);
    const current = String(readDocument(api.sqlite, id).updated_at);
    const sharedKey = 'exp-7d/uploads/shared-doc/content.md';
    const other = keysOf('other');
    const otherRes = await api.send('POST', '/api/documents', {
      title: '別の文書',
      contentR2Key: other.content,
      attachments: [],
      expiration: '7days',
    });
    assert.equal(otherRes.status, 201);
    const { id: otherId } = (await otherRes.json()) as DocumentCommitResponse;
    api.hooks.beforeHead = () =>
      api.sqlite
        .prepare('UPDATE documents SET content_r2_key = ? WHERE id = ?')
        .run(sharedKey, otherId);

    const res = await update({
      contentR2Key: sharedKey,
      expectedUpdatedAt: current,
    });

    assert.equal(res.status, 409);
    assert.equal(await readReason(res), undefined);
    assert.equal(readDocument(api.sqlite, id).title, '更新の整合');
  });

  test('空の更新日時は、400 で拒否。', async () => {
    const api = createApi();
    const { update } = await createEditable(api);

    const res = await update({ expectedUpdatedAt: '' });

    assert.equal(res.status, 400);
  });
});
