/**
 * 同時編集で確定した本文の保存 (`commitCollabContent`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { MAX_SINGLE_FILE_SIZE } from '@patto-md/shared';
import { commitCollabContent } from '../src/collab/collab-commit.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 文書の更新の基準にする版。 */
const BASE = '2026-12-01T00:00:00.000Z';

/** 文書を 1 件持つ、D1 とメモリ上の R2 を作る。 */
function createFixture(
  options: {
    revisionsEnabled?: boolean;
    owner?: boolean;
    ogpImage?: boolean;
  } = {},
) {
  const { db: baseDb, sqlite } = createSqliteD1();
  /** 確定の直前に呼ぶ。他の更新が割り込む状況や、D1 の失敗を作る。 */
  const hooks: { beforeBatch?: () => void; failBatch?: boolean } = {};
  const db = new Proxy(baseDb, {
    get(target, property, receiver) {
      if (property === 'batch') {
        return (...args: Parameters<D1Database['batch']>) => {
          hooks.beforeBatch?.();
          if (hooks.failBatch) {
            return Promise.reject(new Error('D1 の失敗'));
          }
          return target.batch(...args);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const objects = new Map<string, string>();
  const bucket = {
    put: async (key: string, value: unknown) => {
      objects.set(
        key,
        value instanceof Uint8Array
          ? new TextDecoder().decode(value)
          : String(value),
      );
    },
    get: async (key: string) => {
      const text = objects.get(key);
      return text === undefined
        ? null
        : {
            body: text,
            httpMetadata: { contentType: 'text/markdown' },
            customMetadata: {},
          };
    },
    delete: async (key: string) => {
      objects.delete(key);
    },
  } as unknown as R2Bucket;

  const oldKey = 'exp-7d/uploads/old-id/content.md';
  objects.set(oldKey, '# 元の本文');
  if (options.ogpImage) objects.set('exp-7d/uploads/ogp-id/ogp.jpg', '画像');
  sqlite
    .prepare(
      `INSERT INTO documents (id, title, description, content_r2_key, status,
        expires_at, created_at, updated_at, content_size, revisions_enabled,
        owner_provider, owner_user_id, ogp_image_key, ogp_image_size)
       VALUES ('doc1', '元の題名', '元の概要', ?, 'published', ?, ?, ?, 100, ?, ?, ?, ?, ?)`,
    )
    .run(
      oldKey,
      new Date(Date.now() + 86_400_000).toISOString(),
      BASE,
      BASE,
      options.revisionsEnabled ? 1 : 0,
      options.owner ? 'github' : null,
      options.owner ? 'owner' : null,
      options.ogpImage ? 'exp-7d/uploads/ogp-id/ogp.jpg' : null,
      options.ogpImage ? 10 : 0,
    );

  const row = () =>
    sqlite.prepare('SELECT * FROM documents WHERE id = ?').get('doc1') as {
      title: string;
      description: string | null;
      content_r2_key: string;
      updated_at: string;
      content_size: number;
      ogp_image_key: string | null;
    };
  const commit = (
    overrides: Partial<Parameters<typeof commitCollabContent>[1]> = {},
  ) =>
    commitCollabContent(
      { DB: db, BUCKET: bucket },
      {
        documentId: 'doc1',
        baseContentKey: oldKey,
        markdown: '# 新しい本文',
        title: null,
        createRevision: false,
        actor: null,
        ...overrides,
      },
    );
  return { sqlite, objects, oldKey, row, commit, hooks };
}

describe('同時編集の確定保存', () => {
  test('本文を新しいキーへ書き、文書を更新し、置き換えられた本文を削除。', async () => {
    const { commit, row, objects, oldKey } = createFixture();

    const result = await commit();

    assert.equal(result.status, 'committed');
    const current = row();
    assert.notEqual(current.content_r2_key, oldKey);
    assert.equal(objects.get(current.content_r2_key), '# 新しい本文');
    assert.equal(objects.has(oldKey), false);
    assert.equal(
      current.content_size,
      new TextEncoder().encode('# 新しい本文').length,
    );
    assert.notEqual(current.updated_at, BASE);
    assert.equal(current.title, '元の題名');
    assert.equal(current.description, '元の概要');
  });

  test('題名と概要を指定すると、更新する。', async () => {
    const { commit, row } = createFixture();

    await commit({ title: '新しい題名', description: null });

    assert.equal(row().title, '新しい題名');
    assert.equal(row().description, null);
  });

  test('基準の本文から文書の本文が変わっていたら、何も書き込まずに conflict を返す。', async () => {
    const { commit, row, objects, sqlite } = createFixture();
    sqlite
      .prepare(
        "UPDATE documents SET content_r2_key = 'exp-7d/uploads/other/content.md'",
      )
      .run();
    const before = objects.size;

    const result = await commit();

    assert.equal(result.status, 'conflict');
    assert.equal(row().content_size, 100);
    assert.equal(objects.size, before);
  });

  test('D1 の確定が失敗した場合は、書いた本文を削除して例外を送出。', async () => {
    const { commit, objects, oldKey, hooks } = createFixture();
    hooks.failBatch = true;

    await assert.rejects(commit());

    assert.deepEqual([...objects.keys()], [oldKey]);
  });

  test('本文を変えない更新 (題名、フォルダ、日時) は、衝突にしない。', async () => {
    const { commit, row, sqlite } = createFixture();
    sqlite
      .prepare(
        "UPDATE documents SET updated_at = '2026-12-02T00:00:00.000Z', title = '別の題名'",
      )
      .run();

    const result = await commit();

    assert.equal(result.status, 'committed');
    assert.equal(row().title, '別の題名');
  });

  test('確定の直前に文書の本文が更新された場合は、書いた本文を削除して conflict を返す。', async () => {
    const { commit, row, objects, sqlite, hooks, oldKey } = createFixture();
    hooks.beforeBatch = () => {
      sqlite
        .prepare(
          "UPDATE documents SET content_r2_key = 'exp-7d/uploads/other/content.md'",
        )
        .run();
    };

    const result = await commit();

    assert.equal(result.status, 'conflict');
    assert.equal(row().content_r2_key, 'exp-7d/uploads/other/content.md');
    assert.deepEqual([...objects.keys()], [oldKey]);
  });

  test('履歴を残す確定が D1 の失敗で終わった場合は、退避の本文も削除。', async () => {
    const { commit, objects, oldKey, hooks } = createFixture({
      revisionsEnabled: true,
    });
    hooks.failBatch = true;

    await assert.rejects(commit({ createRevision: true }));

    assert.deepEqual([...objects.keys()], [oldKey]);
  });

  test('確定の直前に文書が削除された場合は、conflict ではなく gone を返す。', async () => {
    const { commit, sqlite, hooks } = createFixture();
    hooks.beforeBatch = () => {
      sqlite.prepare("UPDATE documents SET status = 'deleted'").run();
    };

    assert.equal((await commit()).status, 'gone');
  });

  test('削除、凍結、期限切れの文書は gone を返す。', async () => {
    for (const statement of [
      "UPDATE documents SET status = 'deleted'",
      "UPDATE documents SET status = 'suspended'",
      "UPDATE documents SET expires_at = '2020-01-01T00:00:00.000Z'",
    ]) {
      const { commit, sqlite } = createFixture();
      sqlite.prepare(statement).run();

      assert.equal((await commit()).status, 'gone', statement);
    }
  });

  test('題名か概要が変わると、OGP 画像を外して削除。変わらなければ保つ。', async () => {
    const changed = createFixture({ ogpImage: true });
    await changed.commit({ title: '別の題名' });
    assert.equal(changed.row().ogp_image_key, null);
    assert.equal(changed.objects.has('exp-7d/uploads/ogp-id/ogp.jpg'), false);

    const kept = createFixture({ ogpImage: true });
    await kept.commit({ title: '元の題名' });
    assert.equal(kept.row().ogp_image_key, 'exp-7d/uploads/ogp-id/ogp.jpg');
    assert.equal(kept.objects.has('exp-7d/uploads/ogp-id/ogp.jpg'), true);
  });

  test('リビジョンを残す指定では、置き換えられた版を退避して残す。', async () => {
    const { commit, sqlite, objects, oldKey } = createFixture({
      revisionsEnabled: true,
    });

    const result = await commit({ createRevision: true });

    assert.equal(result.status, 'committed');
    const revisions = sqlite
      .prepare('SELECT title, content_r2_key FROM document_revisions')
      .all() as Array<{ title: string; content_r2_key: string }>;
    assert.equal(revisions.length, 1);
    assert.equal(revisions[0]!.title, '元の題名');
    assert.equal(objects.get(revisions[0]!.content_r2_key), '# 元の本文');
    assert.equal(objects.has(oldKey), false);
  });

  test('リビジョンを残さない指定では、履歴が有効でも版を増やさない。', async () => {
    const { commit, sqlite } = createFixture({ revisionsEnabled: true });

    await commit({ createRevision: false });

    const count = sqlite
      .prepare('SELECT COUNT(*) AS n FROM document_revisions')
      .get() as { n: number };
    assert.equal(count.n, 0);
  });

  test('保存容量の上限を超える場合は quota を返し、何も書き込まない。', async () => {
    const { commit, sqlite, row } = createFixture({ owner: true });
    sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, created_at,
          updated_at, content_size, owner_provider, owner_user_id)
         VALUES ('big', 'x', 'exp-7d/uploads/b/content.md', 'published', ?, ?, ?, 'github', 'owner')`,
      )
      .run(BASE, BASE, 500 * 1024 * 1024);

    const result = await commit();

    assert.equal(result.status, 'quota');
    assert.equal(row().content_size, 100);
  });

  test('本文が単一ファイルの上限を超える場合は too-large を返す。', async () => {
    const { commit } = createFixture();

    const result = await commit({
      markdown: 'a'.repeat(MAX_SINGLE_FILE_SIZE + 1),
    });

    assert.equal(result.status, 'too-large');
  });
});
