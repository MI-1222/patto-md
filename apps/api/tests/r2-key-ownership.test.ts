/**
 * 他の文書が参照する R2 キーの登録と更新を拒否する検査。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe } from 'node:test';
import type { DocumentCommitResponse } from '@patto-md/shared';
import { Hono } from 'hono';
import {
  createDocument,
  findReferencedR2Keys,
  R2KeyInUseError,
} from '../src/lib/documents/document-store.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

/** 登録と更新のレート制限を避けるために、要求ごとに変える送信元の番号。 */
let clientNumber = 0;

/** テストで使う添付の入力を返す。ID は要求ごとに変える。 */
function imageAt(r2Key: string) {
  return {
    id: crypto.randomUUID(),
    fileName: 'a.png',
    fileSize: 1024,
    mimeType: 'image/png',
    r2Key,
  };
}

/** 指定の名前を持つ本文と画像のキー。 */
function keysOf(name: string) {
  return {
    content: `exp-7d/uploads/${name}-doc/content.md`,
    image: `exp-7d/uploads/${name}-image/a.png`,
  };
}

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、文書の API を呼ぶ手段を返す。
 *
 * 各クエリは D1 の通信を模して遅らせる。即座に実行すると同時の要求が重ならず、
 * 確認と書き込みを分けた実装を検出できない。
 * R2 は、キーの拡張子に応じた本文か画像が、すべてのキーに存在するものとして扱う。
 */
function createApi() {
  const delay = () => new Promise((resolve) => setTimeout(resolve, 5));
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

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
          await delay();
          return sqlite.prepare(query).get(...params) ?? null;
        },
        async all() {
          await delay();
          return { results: sqlite.prepare(query).all(...params) };
        },
        async run() {
          await delay();
          return run();
        },
      };
    },
    async batch(statements: Array<{ runSync: () => unknown }>) {
      await delay();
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
    head: async (key: string) =>
      key.endsWith('.md')
        ? { size: 100, httpMetadata: { contentType: 'text/markdown' } }
        : { size: 1024, httpMetadata: { contentType: 'image/png' } },
    get: async () => ({
      body: '# 本文',
      httpMetadata: { contentType: 'text/markdown' },
    }),
    put: async () => ({}),
    delete: async () => {},
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket };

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

  /** 文書を登録する。 */
  const commit = (contentR2Key: string, imageKeys: string[] = []) =>
    send('POST', '/api/documents', {
      title: 'キーの所有テスト',
      contentR2Key,
      attachments: imageKeys.map(imageAt),
      expiration: '7days',
    });

  /** 保存済みの行の件数。 */
  const count = (table: 'documents' | 'attachments'): number =>
    Number(
      sqlite.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()?.total,
    );

  return { commit, send, count, sqlite, db };
}

describe('登録時の R2 キーの所有', () => {
  test('他の文書が参照するキーの登録は 409 となり、何も保存されない。', async () => {
    const { commit, count } = createApi();
    const victim = keysOf('victim');
    assert.equal((await commit(victim.content, [victim.image])).status, 201);

    const res = await commit(keysOf('attacker').content, [victim.image]);

    assert.equal(res.status, 409);
    assert.equal(count('documents'), 1);
    assert.equal(count('attachments'), 1);
  });

  // API では型の照合が先に拒否するため、永続化処理を直接呼ぶ。
  test('本文と添付の列をまたぐ流用も拒否。', async () => {
    const { commit, count, db } = createApi();
    const victim = keysOf('victim');
    assert.equal((await commit(victim.content, [victim.image])).status, 201);

    await assert.rejects(
      createDocument(db, {
        title: '添付のキーを本文に指定',
        contentR2Key: victim.image,
        expiration: '7days',
      }),
      R2KeyInUseError,
    );
    await assert.rejects(
      createDocument(db, {
        title: '本文のキーを添付に指定',
        contentR2Key: keysOf('other').content,
        expiration: '7days',
        attachments: [imageAt(victim.content)],
      }),
      R2KeyInUseError,
    );

    assert.equal(count('documents'), 1);
    assert.equal(count('attachments'), 1);
  });

  test('他の文書の OGP 画像のキーを、添付に指定する登録は 409。', async () => {
    const { commit, count, sqlite } = createApi();
    const victim = keysOf('victim');
    assert.equal((await commit(victim.content)).status, 201);
    const ogpKey = 'exp-7d/uploads/victim-ogp/og.png';
    sqlite.prepare('UPDATE documents SET ogp_image_key = ?').run(ogpKey);

    const asAttachment = await commit(keysOf('attacker').content, [ogpKey]);

    assert.equal(asAttachment.status, 409);
    assert.equal(count('documents'), 1);
    assert.equal(count('attachments'), 0);
  });

  test('削除前の参照の確認は、OGP 画像のキーも参照として数える。', async () => {
    const { commit, sqlite, db } = createApi();
    const doc = keysOf('doc');
    assert.equal((await commit(doc.content)).status, 201);
    const ogpKey = 'exp-7d/uploads/doc-ogp/og.png';
    sqlite.prepare('UPDATE documents SET ogp_image_key = ?').run(ogpKey);

    const referenced = await findReferencedR2Keys(db, [
      ogpKey,
      'exp-7d/uploads/unused/a.png',
    ]);

    assert.deepEqual([...referenced], [ogpKey]);
  });

  for (const [state, assignment] of [
    ['削除済み', "status = 'deleted'"],
    ['期限切れ', "expires_at = '2000-01-01T00:00:00.000Z'"],
  ]) {
    test(`${state}の文書が参照するキーも 409。`, async () => {
      const { commit, sqlite } = createApi();
      const victim = keysOf('victim');
      assert.equal((await commit(victim.content)).status, 201);
      sqlite.exec(`UPDATE documents SET ${assignment}`);

      assert.equal((await commit(victim.content)).status, 409);
    });
  }

  test('同じキーの同時の登録は、片方だけが成功。', async () => {
    const { commit, count } = createApi();
    const keys = keysOf('race');

    const responses = await Promise.all([
      commit(keys.content, [keys.image]),
      commit(keys.content, [keys.image]),
    ]);

    assert.deepEqual(responses.map((res) => res.status).sort(), [201, 409]);
    assert.equal(count('documents'), 1);
    assert.equal(count('attachments'), 1);
  });
});

/** 登録済みの文書を作り、その更新を要求する関数を返す。 */
async function commitEditable(
  api: ReturnType<typeof createApi>,
  keys: ReturnType<typeof keysOf>,
) {
  const res = await api.commit(keys.content, [keys.image]);
  assert.equal(res.status, 201);
  const { id, editToken } = (await res.json()) as DocumentCommitResponse;

  return (contentR2Key: string, imageKeys: string[]) =>
    api.send(
      'PUT',
      `/api/documents/${id}`,
      {
        title: '更新後',
        contentR2Key,
        attachments: imageKeys.map(imageAt),
      },
      { Authorization: `Bearer ${editToken}` },
    );
}

/** 全文書と全添付の内容。 */
function snapshot({ sqlite }: ReturnType<typeof createApi>) {
  return {
    documents: sqlite.prepare('SELECT * FROM documents ORDER BY id').all(),
    attachments: sqlite
      .prepare('SELECT id, document_id, r2_key FROM attachments ORDER BY id')
      .all(),
  };
}

describe('更新時の R2 キーの所有', () => {
  test('他の文書が参照するキーへの更新は 409 となり、何も変わらない。', async () => {
    const api = createApi();
    const victim = keysOf('victim');
    assert.equal(
      (await api.commit(victim.content, [victim.image])).status,
      201,
    );
    const update = await commitEditable(api, keysOf('attacker'));
    const before = snapshot(api);

    const res = await update(keysOf('attacker').content, [victim.image]);

    assert.equal(res.status, 409);
    assert.deepEqual(snapshot(api), before);
  });

  // 本文は型の照合を通るため、参照の条件だけが拒否する。
  test('他の文書の本文のキーへの更新も 409。', async () => {
    const api = createApi();
    const victim = keysOf('victim');
    assert.equal((await api.commit(victim.content)).status, 201);
    const own = keysOf('attacker');
    const update = await commitEditable(api, own);
    const before = snapshot(api);

    const res = await update(victim.content, [own.image]);

    assert.equal(res.status, 409);
    assert.deepEqual(snapshot(api), before);
  });

  test('自分の文書が参照するキーを保った更新は成功。', async () => {
    const api = createApi();
    const own = keysOf('own');
    const update = await commitEditable(api, own);
    const added = keysOf('added').image;

    const res = await update(own.content, [own.image, added]);

    assert.equal(res.status, 200);
    assert.deepEqual(
      snapshot(api)
        .attachments.map((row) => row.r2_key)
        .sort(),
      [added, own.image],
    );
  });
});
