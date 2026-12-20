/**
 * 再公開 (`renew`) が、失敗や競合で文書と実体の対応を壊さないことの検査。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { afterEach, describe, mock } from 'node:test';
import {
  MAX_SINGLE_FILE_SIZE,
  type DocumentCommitResponse,
  type ExpirationPreset,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { MAX_STORAGE_BYTES_PER_OWNER } from '../src/lib/storage/storage-quota.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

/** レート制限を避けるために、要求ごとに変える送信元の番号。 */
let clientNumber = 0;

/** 指定の名前を持つ本文と画像のキー。 */
function keysOf(name: string, prefix = 'exp-7d/') {
  return {
    content: `${prefix}uploads/${name}-doc/content.md`,
    image: `${prefix}uploads/${name}-image/a.png`,
  };
}

/** 移動先のキーが、指定のプレフィックスと元のファイル名を持つことを検査する。 */
function assertRelocated(key: string, prefix: string, oldKey: string) {
  const fileName = oldKey.slice(oldKey.lastIndexOf('/') + 1);
  assert.match(key, new RegExp(`^${prefix}uploads/[0-9a-f-]{36}/${fileName}$`));
}

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、メモリ上の R2 とともに返す。
 *
 * 各クエリは D1 の通信を模して遅らせ、同時の要求が重なるようにする。
 * `hooks` に関数を設定すると、操作の途中への割り込みや失敗を起こせる。
 */
function createApi() {
  const delay = () => new Promise((resolve) => setTimeout(resolve, 5));
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

  const hooks: {
    beforePut?: (key: string) => void | Promise<void>;
    beforeBatch?: () => void;
    /** D1 の batch が確定した直後。例外を投げると、確定したのに失敗を返す状況を作れる。 */
    afterBatch?: () => void;
    /** D1 で文を実行する直前。実行した文の記録に使う。 */
    onQuery?: (query: string) => void;
    beforeGet?: (key: string) => void;
    beforeHead?: (key: string) => void;
    beforeDelete?: (key: string) => void | Promise<void>;
  } = {};

  const db = {
    prepare(query: string) {
      let params: SQLInputValue[] = [];
      const run = () => {
        hooks.onQuery?.(query);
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
      hooks.beforeBatch?.();
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.runSync());
        sqlite.exec('COMMIT');
        hooks.afterBatch?.();
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;

  /** キーごとの実体。 */
  const objects = new Map<string, string>();
  const bucket = {
    head: async (key: string) => {
      hooks.beforeHead?.(key);
      if (!objects.has(key)) return null;
      return key.endsWith('.md')
        ? { size: 100, httpMetadata: { contentType: 'text/markdown' } }
        : { size: 1024, httpMetadata: { contentType: 'image/png' } };
    },
    get: async (key: string) => {
      hooks.beforeGet?.(key);
      const body = objects.get(key);
      if (body === undefined) return null;
      return {
        body,
        size: Buffer.byteLength(body),
        text: async () => body,
      };
    },
    put: async (key: string, body: string) => {
      await hooks.beforePut?.(key);
      objects.set(key, body);
    },
    delete: async (key: string) => {
      await hooks.beforeDelete?.(key);
      objects.delete(key);
    },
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

  /** 実体を置いて 7 日の文書を登録し、文書 ID と再公開の関数を返す。 */
  const publish = async (contentKey: string, imageKeys: string[] = []) => {
    objects.set(
      contentKey,
      imageKeys.map((key) => `![図](/api/assets/${key})`).join('\n'),
    );
    for (const key of imageKeys) {
      objects.set(key, `画像 ${key}`);
    }
    const res = await send('POST', '/api/documents', {
      title: '再公開テスト',
      contentR2Key: contentKey,
      attachments: imageKeys.map((r2Key) => ({
        id: crypto.randomUUID(),
        fileName: 'a.png',
        fileSize: 1024,
        mimeType: 'image/png',
        r2Key,
      })),
      expiration: '7days',
    });
    assert.equal(res.status, 201);
    const { id, editToken } = (await res.json()) as DocumentCommitResponse;
    // 無期限への再公開は所有者のいる文書に限るため、所有者を付けておく。
    sqlite
      .prepare(
        `UPDATE documents SET owner_provider = 'github', owner_user_id = 'owner'
         WHERE id = ?`,
      )
      .run(id);
    const renew = (expiration: ExpirationPreset) =>
      send(
        'POST',
        `/api/documents/${id}/renew`,
        { expiration },
        { Authorization: `Bearer ${editToken}` },
      );
    return { id, renew };
  };

  /** 文書の行と、その添付のキー。 */
  const stored = (id: string) => ({
    document: sqlite.prepare('SELECT * FROM documents WHERE id = ?').get(id),
    attachmentKeys: sqlite
      .prepare('SELECT r2_key FROM attachments WHERE document_id = ?')
      .all(id)
      .map((row) => String(row.r2_key))
      .sort(),
  });

  /** 文書が参照するすべてのキーに実体があることを検査する。 */
  const assertIntact = (id: string) => {
    const { document, attachmentKeys } = stored(id);
    for (const key of [String(document?.content_r2_key), ...attachmentKeys]) {
      assert.equal(objects.has(key), true, `実体が無いキー: ${key}`);
    }
  };

  return { publish, stored, assertIntact, objects, sqlite, hooks };
}

afterEach(() => {
  mock.restoreAll();
});

describe('renew のコピー元の欠落', () => {
  for (const [name, missing] of [
    ['本文', 'content'],
    ['添付', 'image'],
  ] as const) {
    test(`${name}の実体が無い場合は 410 となり、D1 は変わらない。`, async () => {
      const api = createApi();
      const keys = keysOf('lost');
      const { id, renew } = await api.publish(keys.content, [keys.image]);
      api.objects.delete(keys[missing]);
      const before = api.stored(id);
      const remaining = [...api.objects.keys()];

      const res = await renew('30days');

      assert.equal(res.status, 410);
      assert.deepEqual(api.stored(id), before);
      for (const key of remaining) {
        assert.equal(api.objects.has(key), true, key);
      }
    });
  }
});

describe('renew の読み取りの失敗', () => {
  test('読み取りの例外は欠落と扱わず 500。', async () => {
    mock.method(console, 'error', () => {});
    mock.method(console, 'warn', () => {});
    const api = createApi();
    const keys = keysOf('unreadable');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    const before = api.stored(id);
    api.hooks.beforeGet = () => {
      throw new Error('R2 の失敗');
    };

    const res = await renew('30days');

    assert.equal(res.status, 500);
    assert.deepEqual(api.stored(id), before);
  });

  test('別の操作がコピー元を移動した場合は 410 ではなく 409。', async () => {
    const api = createApi();
    const keys = keysOf('moved');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    // 認可で文書を読んだ後、本文を読む前に、別の再公開が完了した状態を作る。
    api.hooks.beforeGet = () => {
      api.hooks.beforeGet = undefined;
      api.sqlite
        .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
        .run('2030-01-01T00:00:00.000Z', id);
      api.objects.delete(keys.content);
    };

    const res = await renew('30days');

    assert.equal(res.status, 409);
  });
});

describe('renew の D1 更新と旧キーの削除', () => {
  test('添付のコピー先への保存に失敗した場合は 500 となり、何も失わない。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const keys = keysOf('copy-failure');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    const before = api.stored(id);
    api.hooks.beforePut = () => {
      throw new Error('R2 の失敗');
    };

    const res = await renew('30days');

    assert.equal(res.status, 500);
    assert.deepEqual(api.stored(id), before);
    api.assertIntact(id);
  });

  test('成功すると、D1 の参照と有効期限が新しい値になる。', async () => {
    const api = createApi();
    const keys = keysOf('moved-rows');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    api.sqlite
      .prepare("UPDATE documents SET status = 'expired' WHERE id = ?")
      .run(id);

    const res = await renew('never');

    assert.equal(res.status, 200);
    const { document, attachmentKeys } = api.stored(id);
    assertRelocated(
      String(document?.content_r2_key),
      'permanent/',
      keys.content,
    );
    assert.equal(document?.expires_at, null);
    assert.equal(document?.status, 'published');
    assert.equal(attachmentKeys.length, 1);
    assertRelocated(attachmentKeys[0], 'permanent/', keys.image);
  });

  test('1 件の削除に失敗しても、残りの削除を終えてから応答。', async () => {
    mock.method(console, 'warn', () => {});
    const api = createApi();
    const keys = keysOf('partial-delete');
    const { renew } = await api.publish(keys.content, [keys.image]);
    api.hooks.beforeDelete = async (key) => {
      if (key === keys.content) throw new Error('R2 の失敗');
      await new Promise((resolve) => setTimeout(resolve, 20));
    };

    const res = await renew('30days');

    assert.equal(res.status, 200);
    assert.equal(api.objects.has(keys.image), false);
  });

  test('他の文書が本文として参照する旧キーは削除しない。', async () => {
    const api = createApi();
    const own = keysOf('own-body');
    const first = await api.publish(own.content);
    const second = await api.publish(keysOf('shared-body').content);
    api.sqlite
      .prepare('UPDATE documents SET content_r2_key = ? WHERE id = ?')
      .run(own.content, second.id);

    const res = await first.renew('30days');

    assert.equal(res.status, 200);
    api.assertIntact(second.id);
  });

  test('D1 の更新に失敗した場合は、旧キーの実体が残る。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const keys = keysOf('failure');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    api.hooks.beforeBatch = () => {
      throw new Error('D1 の失敗');
    };

    const res = await renew('30days');

    assert.equal(res.status, 500);
    api.assertIntact(id);
  });

  test('旧キーの削除に失敗しても、再公開は成功。', async () => {
    mock.method(console, 'warn', () => {});
    const api = createApi();
    const keys = keysOf('delete-failure');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    api.hooks.beforeDelete = () => {
      throw new Error('R2 の失敗');
    };

    const res = await renew('30days');

    assert.equal(res.status, 200);
    api.assertIntact(id);
  });

  test('他の文書も参照する旧キーは削除しない。', async () => {
    const api = createApi();
    const own = keysOf('own');
    const shared = keysOf('shared');
    const first = await api.publish(own.content, [own.image]);
    const second = await api.publish(shared.content, [shared.image]);
    // 登録時の検査が無かった頃に作られた、重複するキー。
    api.sqlite
      .prepare('UPDATE attachments SET r2_key = ? WHERE document_id = ?')
      .run(own.image, second.id);

    const res = await first.renew('30days');

    assert.equal(res.status, 200);
    api.assertIntact(first.id);
    api.assertIntact(second.id);
    assert.equal(api.objects.has(own.content), false);
  });

  test('同じキーを複数回持つ文書も再公開できる。', async () => {
    const api = createApi();
    const keys = keysOf('twice');
    const { id, renew } = await api.publish(keys.content, [
      keys.image,
      keys.image,
    ]);

    const res = await renew('30days');

    assert.equal(res.status, 200);
    api.assertIntact(id);
    assert.equal(api.objects.has(keys.image), false);
  });

  test('同じ有効期限での再公開は、キーを保つ。', async () => {
    const api = createApi();
    const keys = keysOf('same');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    const written: string[] = [];
    api.hooks.beforePut = (key) => {
      written.push(key);
    };

    const res = await renew('7days');

    assert.equal(res.status, 200);
    // 起算日を更新するため、同じキーへ書き直す。
    assert.deepEqual(written.sort(), [keys.content, keys.image].sort());
    assert.deepEqual(api.stored(id).attachmentKeys, [keys.image]);
    api.assertIntact(id);
  });
});

describe('renew の本文の大きさ', () => {
  // 画像の URL のプレフィックスが長くなると本文が大きくなる (`exp-7d/` から `permanent/` で 3 バイト)。
  // 上限を超える本文を保存すると、閲覧も再公開も本文を読めなくなる。
  test('置換で本文が上限を超える場合は 413 となり、D1 も実体も変わらない。', async () => {
    const api = createApi();
    const keys = keysOf('oversized');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    const reference = api.objects.get(keys.content)!;
    api.objects.set(
      keys.content,
      reference +
        'a'.repeat(MAX_SINGLE_FILE_SIZE - Buffer.byteLength(reference)),
    );
    const before = api.stored(id);
    const keysBefore = [...api.objects.keys()].sort();

    const res = await renew('never');

    assert.equal(res.status, 413);
    assert.deepEqual(api.stored(id), before);
    assert.deepEqual([...api.objects.keys()].sort(), keysBefore);
  });

  test('保存済みの本文が上限を超える場合も 413 となり、D1 も実体も変わらない。', async () => {
    const api = createApi();
    const keys = keysOf('stored-oversized');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    api.objects.set(keys.content, 'a'.repeat(MAX_SINGLE_FILE_SIZE + 1));
    const before = api.stored(id);
    const keysBefore = [...api.objects.keys()].sort();

    const res = await renew('30days');

    assert.equal(res.status, 413);
    assert.deepEqual(api.stored(id), before);
    assert.deepEqual([...api.objects.keys()].sort(), keysBefore);
  });
});

describe('本文のキーを保ち、添付だけが移る再公開', () => {
  test('D1 の更新に失敗しても本文は変わらず、再試行で参照が一致。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const content = keysOf('mixed').content;
    const image = keysOf('mixed', 'temp/').image;
    const { id, renew } = await api.publish(content, [image]);
    const original = api.objects.get(content);
    api.hooks.beforeBatch = () => {
      throw new Error('D1 の失敗');
    };

    assert.equal((await renew('7days')).status, 500);
    assert.equal(api.objects.get(content), original);

    api.hooks.beforeBatch = undefined;
    assert.equal((await renew('7days')).status, 200);

    const { document, attachmentKeys } = api.stored(id);
    assert.equal(
      api.objects.get(String(document?.content_r2_key)),
      `![図](/api/assets/${attachmentKeys[0]})`,
    );
    api.assertIntact(id);
  });
});

describe('renew と他の操作の競合', () => {
  test('実行中に文書が変更された場合は 409 となり、変更が残る。', async () => {
    const api = createApi();
    const keys = keysOf('edited');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    const edited = keysOf('edited-new').content;
    api.objects.set(edited, '更新後の本文');
    api.hooks.beforeBatch = () => {
      api.sqlite
        .prepare(
          'UPDATE documents SET content_r2_key = ?, updated_at = ? WHERE id = ?',
        )
        .run(edited, '2030-01-01T00:00:00.000Z', id);
    };

    const res = await renew('30days');

    assert.equal(res.status, 409);
    assert.equal(api.stored(id).document?.content_r2_key, edited);
    assert.deepEqual(api.stored(id).attachmentKeys, [keys.image]);
    api.assertIntact(id);
  });

  test('実行中に削除された文書は 409 となり、公開に戻らない。', async () => {
    const api = createApi();
    const keys = keysOf('removed');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    api.hooks.beforeBatch = () => {
      api.sqlite
        .prepare(
          "UPDATE documents SET status = 'deleted', updated_at = ? WHERE id = ?",
        )
        .run('2030-01-01T00:00:00.000Z', id);
    };

    const res = await renew('30days');

    assert.equal(res.status, 409);
    assert.equal(api.stored(id).document?.status, 'deleted');
    api.assertIntact(id);
  });

  test('状態だけが変わった場合も 409。', async () => {
    const api = createApi();
    const { id, renew } = await api.publish(keysOf('frozen').content);
    api.hooks.beforeBatch = () => {
      api.sqlite
        .prepare("UPDATE documents SET status = 'suspended' WHERE id = ?")
        .run(id);
    };

    const res = await renew('30days');

    assert.equal(res.status, 409);
    assert.equal(api.stored(id).document?.status, 'suspended');
  });

  // 手放したキー名を再び使うと、遅れた削除が現在の実体に当たる。
  test('旧キーの削除の前に逆向きの再公開が完了しても、実体が残る。', async () => {
    const api = createApi();
    const keys = keysOf('reverse');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    let reverse: ReturnType<typeof renew> | undefined;
    api.hooks.beforeDelete = async (key) => {
      if (key !== keys.content && key !== keys.image) return;
      reverse ??= renew('7days');
      await reverse;
    };

    const res = await renew('30days');

    assert.equal(res.status, 200);
    assert.equal((await reverse)?.status, 200);
    api.assertIntact(id);
  });

  test('同時の再公開は片方だけが成功し、実体が残る。', async () => {
    const api = createApi();
    const keys = keysOf('parallel');
    const { id, renew } = await api.publish(keys.content, [keys.image]);

    const responses = await Promise.all([renew('30days'), renew('never')]);

    assert.deepEqual(responses.map((res) => res.status).sort(), [200, 409]);
    api.assertIntact(id);
  });
});

describe('renew で書き直さないもの', () => {
  test('permanent/ どうしの再公開は、添付の実体を書き直さない。', async () => {
    const api = createApi();
    const keys = keysOf('permanent-same');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    assert.equal((await renew('never')).status, 200);
    const permanent = api.stored(id);
    const contentKey = String(permanent.document?.content_r2_key);
    const written: string[] = [];
    api.hooks.beforePut = (key) => {
      written.push(key);
    };

    const res = await renew('never');

    assert.equal(res.status, 200);
    assert.match(permanent.attachmentKeys[0], /^permanent\//);
    assert.deepEqual(written, [contentKey]);
    assert.deepEqual(api.stored(id).attachmentKeys, permanent.attachmentKeys);
    api.assertIntact(id);
  });

  test('permanent/ どうしの再公開でも、添付の実体が無い場合は 410。', async () => {
    const api = createApi();
    const keys = keysOf('permanent-lost');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    assert.equal((await renew('never')).status, 200);
    const before = api.stored(id);
    api.objects.delete(before.attachmentKeys[0]);

    const res = await renew('never');

    assert.equal(res.status, 410);
    assert.deepEqual(api.stored(id), before);
  });

  test('permanent/ どうしの再公開で、実体の確認の読み取りが失敗した場合は、欠落と扱わず 500。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const keys = keysOf('permanent-read-failure');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    assert.equal((await renew('never')).status, 200);
    const before = api.stored(id);
    api.hooks.beforeHead = () => {
      throw new Error('R2 の失敗');
    };

    const res = await renew('never');

    assert.equal(res.status, 500);
    assert.deepEqual(api.stored(id), before);
  });

  test('キーが変わらない再公開は、添付の行を更新しない。', async () => {
    const api = createApi();
    const keys = keysOf('rows-same');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    const queries: string[] = [];
    api.hooks.onQuery = (query) => {
      queries.push(query);
    };

    const res = await renew('7days');

    assert.equal(res.status, 200);
    assert.equal(
      queries.some((query) => query.startsWith('UPDATE attachments')),
      false,
    );
    assert.deepEqual(api.stored(id).attachmentKeys, [keys.image]);
  });

  test('キーが移る再公開は、添付の行を更新する。', async () => {
    const api = createApi();
    const keys = keysOf('rows-moved');
    const { id, renew } = await api.publish(keys.content, [keys.image]);

    assert.equal((await renew('30days')).status, 200);

    assertRelocated(api.stored(id).attachmentKeys[0], 'exp-30d/', keys.image);
  });
});

describe('renew を中止したときのコピー先', () => {
  test('添付の一部が欠けて 410 となった場合は、コピー済みの添付を削除する。', async () => {
    const api = createApi();
    const keys = keysOf('partial', 'exp-7d/');
    const second = `exp-7d/uploads/partial-second/b.png`;
    const { id, renew } = await api.publish(keys.content, [keys.image, second]);
    api.objects.delete(second);
    const before = [...api.objects.keys()].sort();

    const res = await renew('30days');

    assert.equal(res.status, 410);
    assert.deepEqual([...api.objects.keys()].sort(), before);
    assert.deepEqual(api.stored(id).attachmentKeys.sort(), [
      keys.image,
      second,
    ]);
  });

  test('添付のコピーが 1 件だけ失敗した場合は、実行中の他のコピーの完了後に削除し、コピー先が残らない。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const keys = keysOf('partial-reject');
    const second = 'exp-7d/uploads/partial-reject-second/b.png';
    const { id, renew } = await api.publish(keys.content, [keys.image, second]);
    const before = [...api.objects.keys()].sort();
    api.hooks.beforePut = async (key) => {
      if (key.endsWith('/a.png')) {
        throw new Error('R2 の失敗');
      }
      // 失敗した側より遅れて、実行中のコピーが書き込まれる状況を作る。
      await new Promise((resolve) => setTimeout(resolve, 50));
    };

    const res = await renew('30days');
    // 応答の後に、実行中のコピーが書き込まれる場合に備えて待つ。
    await new Promise((resolve) => setTimeout(resolve, 100));

    assert.equal(res.status, 500);
    assert.deepEqual([...api.objects.keys()].sort(), before);
    api.assertIntact(id);
  });

  test('実行中に文書が変更されて 409 となった場合は、コピー先を削除する。', async () => {
    const api = createApi();
    const keys = keysOf('conflict-cleanup');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    const before = [...api.objects.keys()].sort();
    api.hooks.beforeBatch = () => {
      api.sqlite
        .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
        .run('2030-01-01T00:00:00.000Z', id);
    };

    const res = await renew('30days');

    assert.equal(res.status, 409);
    assert.deepEqual([...api.objects.keys()].sort(), before);
    api.assertIntact(id);
  });

  test('D1 の更新に失敗して 500 となった場合は、コピー先を削除する。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const keys = keysOf('failure-cleanup');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    const before = [...api.objects.keys()].sort();
    api.hooks.beforeBatch = () => {
      throw new Error('D1 の失敗');
    };

    const res = await renew('30days');

    assert.equal(res.status, 500);
    assert.deepEqual([...api.objects.keys()].sort(), before);
    api.assertIntact(id);
  });

  test('D1 の更新が確定していた場合は、コピー先を削除しない。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const keys = keysOf('committed');
    const { id, renew } = await api.publish(keys.content, [keys.image]);
    api.hooks.afterBatch = () => {
      throw new Error('確定の後の通信の失敗');
    };

    const res = await renew('30days');

    assert.equal(res.status, 500);
    assertRelocated(api.stored(id).attachmentKeys[0], 'exp-30d/', keys.image);
    api.assertIntact(id);
  });
});

describe('renew と OGP 画像', () => {
  /** 文書に OGP 画像を持たせ、実体を置く。 */
  const attachOgpImage = (
    api: ReturnType<typeof createApi>,
    id: string,
    key: string,
  ) => {
    api.objects.set(key, `OGP ${key}`);
    api.sqlite
      .prepare(
        'UPDATE documents SET ogp_image_key = ?, ogp_image_size = 4321 WHERE id = ?',
      )
      .run(key, id);
  };

  /** 文書の OGP 画像の列を返す。 */
  const ogpColumns = (api: ReturnType<typeof createApi>, id: string) => {
    const row = api.sqlite
      .prepare(
        'SELECT ogp_image_key, ogp_image_size FROM documents WHERE id = ?',
      )
      .get(id);
    return {
      key: row?.ogp_image_key as string | null,
      size: Number(row?.ogp_image_size),
    };
  };

  test('有効期限のプレフィックスが変わる再公開は、画像を新しいプレフィックスへ移して旧キーを削除。', async () => {
    const api = createApi();
    const keys = keysOf('ogp-move');
    const oldOgpKey = 'exp-7d/uploads/ogp-move-image/og.png';
    const { id, renew } = await api.publish(keys.content);
    attachOgpImage(api, id, oldOgpKey);

    const res = await renew('30days');

    assert.equal(res.status, 200);
    const { key, size } = ogpColumns(api, id);
    assertRelocated(String(key), 'exp-30d/', oldOgpKey);
    assert.equal(size, 4321);
    assert.equal(api.objects.has(String(key)), true);
    assert.equal(api.objects.has(oldOgpKey), false);
  });

  test('同じ有効期限での再公開は、画像のキーを保って書き直す。', async () => {
    const api = createApi();
    const keys = keysOf('ogp-same');
    const ogpKey = 'exp-7d/uploads/ogp-same-image/og.png';
    const { id, renew } = await api.publish(keys.content);
    attachOgpImage(api, id, ogpKey);
    const written: string[] = [];
    api.hooks.beforePut = (key) => {
      written.push(key);
    };

    const res = await renew('7days');

    assert.equal(res.status, 200);
    assert.equal(ogpColumns(api, id).key, ogpKey);
    assert.equal(written.includes(ogpKey), true);
    assert.equal(api.objects.has(ogpKey), true);
  });

  test('permanent/ どうしの再公開は、画像の実体を書き直さない。', async () => {
    const api = createApi();
    const keys = keysOf('ogp-permanent');
    const { id, renew } = await api.publish(keys.content);
    attachOgpImage(api, id, 'exp-7d/uploads/ogp-permanent-image/og.png');
    assert.equal((await renew('never')).status, 200);
    const permanentKey = String(ogpColumns(api, id).key);
    assert.match(permanentKey, /^permanent\//);
    const written: string[] = [];
    api.hooks.beforePut = (key) => {
      written.push(key);
    };

    const res = await renew('never');

    assert.equal(res.status, 200);
    assert.equal(ogpColumns(api, id).key, permanentKey);
    assert.equal(written.includes(permanentKey), false);
    assert.equal(api.objects.has(permanentKey), true);
  });

  test('画像の実体が無い場合は、再公開を止めず画像だけを外す。', async () => {
    const api = createApi();
    const keys = keysOf('ogp-lost');
    const { id, renew } = await api.publish(keys.content);
    attachOgpImage(api, id, 'exp-7d/uploads/ogp-lost-image/og.png');
    api.objects.delete('exp-7d/uploads/ogp-lost-image/og.png');

    const res = await renew('30days');

    assert.equal(res.status, 200);
    assert.deepEqual(ogpColumns(api, id), { key: null, size: 0 });
    assert.equal(
      [...api.objects.keys()].some((key) => key.endsWith('/og.png')),
      false,
    );
  });

  test('permanent/ どうしの再公開で画像の実体が無い場合も、再公開を止めず画像だけを外す。', async () => {
    const api = createApi();
    const keys = keysOf('ogp-permanent-lost');
    const { id, renew } = await api.publish(keys.content);
    attachOgpImage(api, id, 'exp-7d/uploads/ogp-permanent-lost-image/og.png');
    assert.equal((await renew('never')).status, 200);
    api.objects.delete(String(ogpColumns(api, id).key));

    const res = await renew('never');

    assert.equal(res.status, 200);
    assert.deepEqual(ogpColumns(api, id), { key: null, size: 0 });
  });

  test('画像のコピーが例外で失敗した場合は、欠落と扱わず 500 となり、D1 も画像も変わらない。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const keys = keysOf('ogp-copy-failure');
    const ogpKey = 'exp-7d/uploads/ogp-copy-failure-image/og.png';
    const { id, renew } = await api.publish(keys.content);
    attachOgpImage(api, id, ogpKey);
    api.hooks.beforePut = (key) => {
      if (key.endsWith('/og.png')) {
        throw new Error('R2 の失敗');
      }
    };

    const res = await renew('30days');

    assert.equal(res.status, 500);
    assert.deepEqual(ogpColumns(api, id), { key: ogpKey, size: 4321 });
    assert.equal(api.objects.has(ogpKey), true);
  });

  test('画像の無い文書の再公開は、画像の列を空のまま保つ。', async () => {
    const api = createApi();
    const keys = keysOf('ogp-none');
    const { id, renew } = await api.publish(keys.content);

    const res = await renew('30days');

    assert.equal(res.status, 200);
    assert.deepEqual(ogpColumns(api, id), { key: null, size: 0 });
  });

  test('実行中に文書が変更されて 409 となった場合は、画像のコピー先を削除し、文書の画像は変わらない。', async () => {
    const api = createApi();
    const keys = keysOf('ogp-conflict');
    const ogpKey = 'exp-7d/uploads/ogp-conflict-image/og.png';
    const { id, renew } = await api.publish(keys.content);
    attachOgpImage(api, id, ogpKey);
    const before = [...api.objects.keys()].sort();
    api.hooks.beforeBatch = () => {
      api.sqlite
        .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
        .run('2030-01-01T00:00:00.000Z', id);
    };

    const res = await renew('30days');

    assert.equal(res.status, 409);
    assert.deepEqual([...api.objects.keys()].sort(), before);
    assert.equal(ogpColumns(api, id).key, ogpKey);
  });

  test('保存容量の上限の確認は、既存の画像の大きさを含める。', async () => {
    const api = createApi();
    const keys = keysOf('ogp-quota');
    const { id, renew } = await api.publish(keys.content);
    attachOgpImage(api, id, 'exp-7d/uploads/ogp-quota-image/og.png');
    // 本文 (0 バイト) と画像 (4321 バイト) を足すと上限を 1 バイト超える使用量にする。
    api.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, owner_provider, owner_user_id, content_size, created_at, updated_at)
         VALUES ('seed-doc-0001', 't', 'exp-7d/uploads/seed/content.md', 'published', 'github', 'owner', ?, ?, ?)`,
      )
      .run(
        MAX_STORAGE_BYTES_PER_OWNER - 4321 + 1,
        new Date().toISOString(),
        new Date().toISOString(),
      );

    const res = await renew('30days');

    assert.equal(res.status, 403);
    assert.equal(ogpColumns(api, id).size, 4321);
  });
});
