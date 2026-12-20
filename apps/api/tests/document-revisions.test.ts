/**
 * 文書の更新時のリビジョンの退避と、保持件数の上限、再公開での付け替えの検査。
 */

import assert from 'node:assert/strict';
import test, { afterEach, describe, mock } from 'node:test';
import {
  MAX_DOCUMENT_REVISIONS,
  type DocumentCommitResponse,
  type ExpirationPreset,
} from '@patto-md/shared';
import { Hono } from 'hono';
import {
  buildRevisionR2Key,
  relocateRevisionR2Key,
  resolveRevisionActor,
} from '../src/lib/documents/document-revisions.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** レート制限を避けるために、要求ごとに変える送信元の番号。 */
let clientNumber = 0;

/** リビジョンの行。 */
interface RevisionRow {
  revision_number: number;
  title: string;
  content_r2_key: string;
  created_at: string;
  created_by_user_id: string | null;
  created_by_provider: string | null;
  created_via: string;
}

afterEach(() => {
  mock.restoreAll();
});

/** 全マイグレーションを適用した SQLite と、メモリ上の R2 を使う、文書の API を作る。 */
function createApi() {
  const { db: baseDb, sqlite } = createSqliteD1();
  /** キーごとの実体。 */
  const objects = new Map<string, string>();
  /** `put` を受けたキーの記録。 */
  const putKeys: string[] = [];
  const hooks: {
    beforeHead?: () => void;
    /** 次の `get` の直前に 1 度だけ呼ぶ。 */
    beforeGet?: () => void;
    /** 真を返すキーの `get` を、例外にする。 */
    failGet?: (key: string) => boolean;
    /** `true` の間、D1 の batch を、何も書き込まずに失敗させる。 */
    failBatch?: boolean;
    /** `true` の間、D1 の batch が確定した後に、失敗を返す。 */
    failAfterBatch?: boolean;
  } = {};
  const db = new Proxy(baseDb, {
    get(target, property, receiver) {
      if (property === 'batch') {
        return async (...args: Parameters<typeof baseDb.batch>) => {
          if (hooks.failBatch) {
            throw new Error('D1 の batch の失敗: テストで注入');
          }
          const results = await target.batch(...args);
          if (hooks.failAfterBatch) {
            throw new Error('確定後の切断: テストで注入');
          }
          return results;
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const bucket = {
    head: async (key: string) => {
      const hook = hooks.beforeHead;
      hooks.beforeHead = undefined;
      hook?.();
      if (!objects.has(key)) return null;
      return key.endsWith('.md')
        ? { size: 100, httpMetadata: { contentType: 'text/markdown' } }
        : { size: 1024, httpMetadata: { contentType: 'image/png' } };
    },
    get: async (key: string) => {
      const hook = hooks.beforeGet;
      hooks.beforeGet = undefined;
      hook?.();
      if (hooks.failGet?.(key)) {
        throw new Error('R2 の読み取りの失敗: テストで注入');
      }
      const body = objects.get(key);
      if (body === undefined) return null;
      return {
        body,
        size: Buffer.byteLength(body),
        text: async () => body,
        httpMetadata: { contentType: 'text/markdown' },
      };
    },
    put: async (key: string, body: string) => {
      putKeys.push(key);
      objects.set(key, body);
    },
    delete: async (key: string) => {
      objects.delete(key);
    },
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
          'cf-connecting-ip': `198.51.100.${clientNumber % 250}`,
          ...headers,
        },
        body: JSON.stringify(body),
      },
      { DB: db, BUCKET: bucket },
    );
  };

  /** 本文を置いて文書を登録し、更新と再公開の関数を返す。 */
  const publish = async (
    expiration: ExpirationPreset = '7days',
    body = '# 初版',
    revisionsEnabled = true,
  ) => {
    const prefix = expiration === '30days' ? 'exp-30d/' : 'exp-7d/';
    const contentKey = `${prefix}uploads/${crypto.randomUUID()}/content.md`;
    objects.set(contentKey, body);
    const res = await send('POST', '/api/documents', {
      title: '初版の題名',
      contentR2Key: contentKey,
      attachments: [],
      expiration,
    });
    assert.equal(res.status, 201);
    const { id, editToken } = (await res.json()) as DocumentCommitResponse;
    // 無期限への再公開は所有者のいる文書に限るため、所有者を付けておく。
    sqlite
      .prepare(
        `UPDATE documents
         SET owner_provider = 'github', owner_user_id = 'owner', revisions_enabled = ?
         WHERE id = ?`,
      )
      .run(revisionsEnabled ? 1 : 0, id);
    const headers = { Authorization: `Bearer ${editToken}` };

    /** 新しい本文を置いて更新する。 */
    const update = (title: string, newBody: string) => {
      const key = `${prefix}uploads/${crypto.randomUUID()}/content.md`;
      objects.set(key, newBody);
      return send(
        'PUT',
        `/api/documents/${id}`,
        { title, contentR2Key: key, attachments: [] },
        headers,
      );
    };
    /** 指定の本文のキーで、更新の要求をそのまま送る。 */
    const putWithKey = (contentR2Key: string) =>
      send(
        'PUT',
        `/api/documents/${id}`,
        { title: '二版', contentR2Key, attachments: [] },
        headers,
      );
    const renew = (target: ExpirationPreset) =>
      send(
        'POST',
        `/api/documents/${id}/renew`,
        { expiration: target },
        headers,
      );
    return { id, contentKey, update, putWithKey, renew };
  };

  const revisionsOf = (id: string) =>
    sqlite
      .prepare(
        `SELECT * FROM document_revisions WHERE document_id = ?
         ORDER BY revision_number`,
      )
      .all(id) as unknown as RevisionRow[];

  return { publish, revisionsOf, objects, putKeys, sqlite, hooks };
}

describe('更新でのリビジョンの退避', () => {
  test('更新での、置き換えられた版のリビジョンの作成に成功。', async () => {
    const api = createApi();
    const { id, update } = await api.publish('7days', '# 初版の本文');

    const res = await update('二版の題名', '# 二版の本文');

    assert.equal(res.status, 200);
    const [revision] = api.revisionsOf(id);
    assert.equal(api.revisionsOf(id).length, 1);
    assert.equal(revision.revision_number, 1);
    assert.equal(revision.title, '初版の題名');
    assert.match(
      revision.content_r2_key,
      new RegExp(`^exp-7d/revisions/${id}/1-[0-9a-f-]{36}\\.md$`),
    );
    assert.equal(api.objects.get(revision.content_r2_key), '# 初版の本文');
    assert.equal(revision.created_via, 'api');
    assert.equal(revision.created_by_user_id, null);
    assert.equal(revision.created_by_provider, null);
    const updatedAt = api.sqlite
      .prepare('SELECT updated_at FROM documents WHERE id = ?')
      .get(id)?.updated_at;
    assert.equal(revision.created_at, updatedAt);
  });

  test('更新を重ねた場合の、番号の 1 からの採番に成功。', async () => {
    const api = createApi();
    const { id, update } = await api.publish('7days', '# 一');

    assert.equal((await update('題名 2', '# 二')).status, 200);
    assert.equal((await update('題名 3', '# 三')).status, 200);

    const revisions = api.revisionsOf(id);
    assert.deepEqual(
      revisions.map((revision) => revision.revision_number),
      [1, 2],
    );
    assert.deepEqual(
      revisions.map((revision) => revision.title),
      ['初版の題名', '題名 2'],
    );
    assert.deepEqual(
      revisions.map((revision) => api.objects.get(revision.content_r2_key)),
      ['# 一', '# 二'],
    );
  });

  test('30 日の文書のリビジョンの、同じプレフィックスへの保存に成功。', async () => {
    const api = createApi();
    const { id, update } = await api.publish('30days');

    assert.equal((await update('二版', '# 二')).status, 200);

    assert.match(
      api.revisionsOf(id)[0].content_r2_key,
      /^exp-30d\/revisions\//,
    );
  });

  test('履歴の保存が無効な文書は、更新に成功しても、リビジョンと退避の本文を作らない。', async () => {
    const api = createApi();
    const { id, update } = await api.publish('7days', '# 初版の本文', false);

    const res = await update('二版の題名', '# 二版の本文');

    assert.equal(res.status, 200);
    assert.equal(api.revisionsOf(id).length, 0);
    assert.deepEqual(
      [...api.objects.keys()].filter((key) => key.includes('/revisions/')),
      [],
    );
  });

  test('退避の準備の後に履歴が無効になった場合は、更新に成功し、リビジョンの行と退避の本文を残さない。', async () => {
    const api = createApi();
    const { id, update } = await api.publish();
    api.hooks.beforeHead = () => {
      api.sqlite
        .prepare('UPDATE documents SET revisions_enabled = 0 WHERE id = ?')
        .run(id);
    };

    const res = await update('二版', '# 二');

    assert.equal(res.status, 200);
    assert.equal(api.revisionsOf(id).length, 0);
    assert.deepEqual(
      [...api.objects.keys()].filter((key) => key.includes('/revisions/')),
      [],
    );
  });

  test('退避する旧本文の実体が無い場合は、リビジョンを作らずに更新に成功。', async () => {
    mock.method(console, 'warn', () => {});
    const api = createApi();
    const { id, update } = await api.publish();
    const current = api.sqlite
      .prepare('SELECT content_r2_key FROM documents WHERE id = ?')
      .get(id)?.content_r2_key as string;
    api.objects.delete(current);

    const res = await update('二版', '# 二');

    assert.equal(res.status, 200);
    assert.equal(api.revisionsOf(id).length, 0);
  });

  test('認可の後に別の操作が文書を更新した場合の、409 とリビジョンの不作成に成功。', async () => {
    const api = createApi();
    const { id, update } = await api.publish();
    const before = new Set(api.objects.keys());
    api.hooks.beforeHead = () => {
      api.sqlite
        .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
        .run('2099-01-01T00:00:00.000Z', id);
    };

    const res = await update('二版', '# 二');

    assert.equal(res.status, 409);
    assert.equal(api.revisionsOf(id).length, 0);
    const added = [...api.objects.keys()].filter((key) => !before.has(key));
    assert.deepEqual(
      added.filter((key) => key.includes('/revisions/')),
      [],
    );
  });
});

describe('更新の失敗でのリビジョンの後始末', () => {
  /** 退避した本文のキー。 */
  const revisionKeys = (api: ReturnType<typeof createApi>) =>
    [...api.objects.keys()].filter((key) => key.includes('/revisions/'));

  test('他の文書が参照するキーを指定した場合の、409 とリビジョンの不作成に成功。', async () => {
    const api = createApi();
    const first = await api.publish();
    const second = await api.publish();

    const res = await first.putWithKey(second.contentKey);

    assert.equal(res.status, 409);
    assert.equal(api.revisionsOf(first.id).length, 0);
    assert.deepEqual(revisionKeys(api), []);
  });

  test('D1 の batch が失敗した場合の、500 と退避した本文の削除に成功。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const { id, update } = await api.publish();
    api.hooks.failBatch = true;

    const res = await update('二版', '# 二');

    assert.equal(res.status, 500);
    assert.equal(api.revisionsOf(id).length, 0);
    assert.deepEqual(revisionKeys(api), []);
  });

  test('D1 が確定した後に失敗を受け取った場合の、確定したリビジョンの本文の保持に成功。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const { id, update } = await api.publish('7days', '# 初版の本文');
    api.hooks.failAfterBatch = true;

    const res = await update('二版', '# 二');

    assert.equal(res.status, 500);
    const [revision] = api.revisionsOf(id);
    assert.equal(api.revisionsOf(id).length, 1);
    assert.equal(api.objects.get(revision.content_r2_key), '# 初版の本文');
  });
});

describe('リビジョンの保持件数の上限', () => {
  /** 指定の件数のリビジョンを、実体とともに登録する。 */
  const seedRevisions = (
    api: ReturnType<typeof createApi>,
    id: string,
    count: number,
  ) => {
    for (let number = 1; number <= count; number++) {
      const key = `exp-7d/revisions/${id}/${number}-seed.md`;
      api.objects.set(key, `# 過去の版 ${number}`);
      api.sqlite
        .prepare(
          `INSERT INTO document_revisions
             (id, document_id, revision_number, title, content_r2_key, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          id,
          number,
          `題名 ${number}`,
          key,
          '2026-01-01T00:00:00.000Z',
        );
    }
  };

  test('上限ちょうどの履歴がある文書の更新での、最も古い版の削除に成功。', async () => {
    const api = createApi();
    const { id, update } = await api.publish();
    seedRevisions(api, id, MAX_DOCUMENT_REVISIONS);

    const res = await update('新しい版', '# 新しい版');

    assert.equal(res.status, 200);
    const revisions = api.revisionsOf(id);
    assert.equal(revisions.length, MAX_DOCUMENT_REVISIONS);
    assert.equal(revisions[0].revision_number, 2);
    assert.equal(revisions.at(-1)?.revision_number, MAX_DOCUMENT_REVISIONS + 1);
    assert.equal(api.objects.has(`exp-7d/revisions/${id}/1-seed.md`), false);
    assert.equal(api.objects.has(`exp-7d/revisions/${id}/2-seed.md`), true);
  });

  test('上限を超えて残っていた古い版の、まとめての削除に成功。', async () => {
    const api = createApi();
    const { id, update } = await api.publish();
    seedRevisions(api, id, MAX_DOCUMENT_REVISIONS + 3);

    assert.equal((await update('新しい版', '# 新しい版')).status, 200);

    const revisions = api.revisionsOf(id);
    assert.equal(revisions.length, MAX_DOCUMENT_REVISIONS);
    assert.equal(revisions[0].revision_number, 5);
    for (const number of [1, 2, 3, 4]) {
      assert.equal(
        api.objects.has(`exp-7d/revisions/${id}/${number}-seed.md`),
        false,
      );
    }
  });

  test('上限ちょうどの履歴がある文書の更新が競合した場合の、古い版の保持に成功。', async () => {
    const api = createApi();
    const { id, update } = await api.publish();
    seedRevisions(api, id, MAX_DOCUMENT_REVISIONS);
    api.hooks.beforeHead = () => {
      api.sqlite
        .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
        .run('2099-01-01T00:00:00.000Z', id);
    };

    const res = await update('新しい版', '# 新しい版');

    assert.equal(res.status, 409);
    const revisions = api.revisionsOf(id);
    assert.equal(revisions.length, MAX_DOCUMENT_REVISIONS);
    assert.equal(revisions[0].revision_number, 1);
    assert.equal(api.objects.has(`exp-7d/revisions/${id}/1-seed.md`), true);
  });

  test('上限に満たない履歴の保持に成功。', async () => {
    const api = createApi();
    const { id, update } = await api.publish();
    seedRevisions(api, id, MAX_DOCUMENT_REVISIONS - 1);

    assert.equal((await update('新しい版', '# 新しい版')).status, 200);

    assert.equal(api.revisionsOf(id).length, MAX_DOCUMENT_REVISIONS);
    assert.equal(api.objects.has(`exp-7d/revisions/${id}/1-seed.md`), true);
  });

  test('別の文書の履歴の保持に成功。', async () => {
    const api = createApi();
    const first = await api.publish();
    const second = await api.publish();
    seedRevisions(api, first.id, MAX_DOCUMENT_REVISIONS);
    seedRevisions(api, second.id, MAX_DOCUMENT_REVISIONS);

    assert.equal((await first.update('新しい版', '# 新しい版')).status, 200);

    assert.equal(api.revisionsOf(second.id).length, MAX_DOCUMENT_REVISIONS);
    assert.equal(
      api.objects.has(`exp-7d/revisions/${second.id}/1-seed.md`),
      true,
    );
  });
});

describe('再公開でのリビジョンの付け替え', () => {
  test('プレフィックスが変わる場合の、新しいプレフィックスへの移動と旧い実体の削除に成功。', async () => {
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);
    const [before] = api.revisionsOf(id);

    const res = await renew('30days');

    assert.equal(res.status, 200);
    const [after] = api.revisionsOf(id);
    assert.notEqual(after.content_r2_key, before.content_r2_key);
    assert.match(
      after.content_r2_key,
      new RegExp(`^exp-30d/revisions/${id}/1-[0-9a-f-]{36}\\.md$`),
    );
    assert.equal(api.objects.get(after.content_r2_key), '# 初版');
    assert.equal(api.objects.has(before.content_r2_key), false);
  });

  test('プレフィックスが同じ場合の、キーの維持と実体の保持に成功。', async () => {
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);
    const [before] = api.revisionsOf(id);

    assert.equal((await renew('7days')).status, 200);

    const [after] = api.revisionsOf(id);
    assert.equal(after.content_r2_key, before.content_r2_key);
    assert.equal(api.objects.get(after.content_r2_key), '# 初版');
  });

  test('無期限へ移す場合の、permanent のプレフィックスへの移動に成功。', async () => {
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);

    assert.equal((await renew('never')).status, 200);

    assert.match(
      api.revisionsOf(id)[0].content_r2_key,
      /^permanent\/revisions\//,
    );
  });

  test('D1 の batch が失敗した場合の、行の保持とコピー先の削除に成功。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);
    const [before] = api.revisionsOf(id);
    const keysBefore = new Set(api.objects.keys());
    api.hooks.failBatch = true;

    const res = await renew('30days');

    assert.equal(res.status, 500);
    assert.equal(api.revisionsOf(id)[0].content_r2_key, before.content_r2_key);
    assert.equal(api.objects.get(before.content_r2_key), '# 初版');
    assert.deepEqual(new Set(api.objects.keys()), keysBefore);
  });

  test('再公開の処理中に文書が更新された場合の、409 と行の保持とコピー先の削除に成功。', async () => {
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);
    assert.equal((await update('三版', '# 三')).status, 200);
    const before = api.revisionsOf(id).map((row) => row.content_r2_key);
    const keysBefore = new Set(api.objects.keys());
    api.hooks.beforeGet = () => {
      api.sqlite
        .prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
        .run('2099-01-01T00:00:00.000Z', id);
    };

    const res = await renew('30days');

    assert.equal(res.status, 409);
    assert.deepEqual(
      api.revisionsOf(id).map((row) => row.content_r2_key),
      before,
    );
    assert.deepEqual(new Set(api.objects.keys()), keysBefore);
  });

  test('D1 が確定した後に失敗を受け取った場合の、移動先のリビジョンの本文の保持に成功。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);
    api.hooks.failAfterBatch = true;

    const res = await renew('30days');

    assert.equal(res.status, 500);
    const [after] = api.revisionsOf(id);
    assert.match(after.content_r2_key, /^exp-30d\/revisions\//);
    assert.equal(api.objects.get(after.content_r2_key), '# 初版');
  });

  test('リビジョンの本文の読み取りが失敗した場合の、500 と行の保持とコピー先の削除に成功。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);
    const [before] = api.revisionsOf(id);
    const keysBefore = new Set(api.objects.keys());
    api.hooks.failGet = (key) => key === before.content_r2_key;

    const res = await renew('30days');

    assert.equal(res.status, 500);
    assert.equal(api.revisionsOf(id)[0].content_r2_key, before.content_r2_key);
    assert.deepEqual(new Set(api.objects.keys()), keysBefore);
  });

  test('同じプレフィックスでの再公開での、起算日を更新する再書き込みに成功。', async () => {
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);
    const [revision] = api.revisionsOf(id);
    api.putKeys.length = 0;

    assert.equal((await renew('7days')).status, 200);

    assert.ok(api.putKeys.includes(revision.content_r2_key));
  });

  test('permanent のままの再公開での、リビジョンの本文を書き直さない確認に成功。', async () => {
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);
    assert.equal((await renew('never')).status, 200);
    const [revision] = api.revisionsOf(id);
    api.putKeys.length = 0;

    assert.equal((await renew('never')).status, 200);

    assert.equal(
      api.revisionsOf(id)[0].content_r2_key,
      revision.content_r2_key,
    );
    assert.equal(api.putKeys.includes(revision.content_r2_key), false);
    assert.equal(api.objects.get(revision.content_r2_key), '# 初版');
  });

  test('実体の無いリビジョンがある場合の、再公開の成功とその行の保持に成功。', async () => {
    const api = createApi();
    const { id, update, renew } = await api.publish('7days');
    assert.equal((await update('二版', '# 二')).status, 200);
    assert.equal((await update('三版', '# 三')).status, 200);
    const [lost, kept] = api.revisionsOf(id);
    api.objects.delete(lost.content_r2_key);

    const res = await renew('30days');

    assert.equal(res.status, 200);
    const [lostAfter, keptAfter] = api.revisionsOf(id);
    assert.equal(lostAfter.content_r2_key, lost.content_r2_key);
    assert.match(keptAfter.content_r2_key, /^exp-30d\/revisions\//);
    assert.equal(api.objects.get(keptAfter.content_r2_key), '# 二');
    assert.equal(api.objects.has(kept.content_r2_key), false);
  });
});

describe('リビジョンのキーと実行者の解決', () => {
  test('有効期限のプレフィックスと文書 ID と番号を含む、毎回異なるキーの作成に成功。', () => {
    const first = buildRevisionR2Key('exp-7d/', 'doc1', 3);
    const second = buildRevisionR2Key('exp-7d/', 'doc1', 3);

    assert.match(first, /^exp-7d\/revisions\/doc1\/3-[0-9a-f-]{36}\.md$/);
    assert.notEqual(first, second);
  });

  test('`uploads/` の下を避けたキーの作成に成功。', () => {
    assert.equal(
      buildRevisionR2Key('exp-7d/', 'doc1', 1).includes('/uploads/'),
      false,
    );
  });

  test('同じプレフィックスならキーを維持し、異なれば新しいキーを作る付け替えに成功。', () => {
    const old = buildRevisionR2Key('exp-7d/', 'doc1', 2);

    assert.equal(relocateRevisionR2Key(old, 'exp-7d/', 'doc1', 2), old);
    const moved = relocateRevisionR2Key(old, 'exp-30d/', 'doc1', 2);
    assert.match(moved, /^exp-30d\/revisions\/doc1\/2-[0-9a-f-]{36}\.md$/);
  });

  test('PAT で認可された場合の、PAT の持ち主の実行者としての解決に成功。', async () => {
    const context = {
      get: (name: string) =>
        name === 'patUser' ? { userId: 'discord:12345' } : undefined,
    };

    const actor = await resolveRevisionActor(context as never, {
      provider: null,
      userId: null,
    });

    assert.deepEqual(actor, { provider: 'discord', providerUserId: '12345' });
  });

  test('ログイン中の利用者が所有者の場合の、所有者の実行者としての解決に成功。', async () => {
    const context = {
      get: (name: string) =>
        name === 'user'
          ? { provider: 'github', providerUserId: 'owner-1' }
          : undefined,
    };

    const actor = await resolveRevisionActor(context as never, {
      provider: 'github',
      userId: 'owner-1',
    });

    assert.deepEqual(actor, { provider: 'github', providerUserId: 'owner-1' });
  });

  test('ログイン中の利用者が所有者でない場合の、実行者なしとしての解決に成功。', async () => {
    const context = {
      get: (name: string) =>
        name === 'user'
          ? { provider: 'github', providerUserId: 'someone-else' }
          : undefined,
    };

    for (const owner of [
      { provider: 'github' as const, userId: 'owner-1' },
      { provider: 'discord' as const, userId: 'someone-else' },
      { provider: null, userId: null },
    ]) {
      assert.equal(await resolveRevisionActor(context as never, owner), null);
    }
  });

  test('PAT もセッションも無い場合の、実行者なしとしての解決に成功。', async () => {
    const context = { get: () => undefined };

    assert.equal(
      await resolveRevisionActor(context as never, {
        provider: null,
        userId: null,
      }),
      null,
    );
  });
});
