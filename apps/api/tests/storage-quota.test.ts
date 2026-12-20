/**
 * 利用者ごとの保存容量と文書数の上限の検査。
 *
 * 所有する公開中の文書 (猶予の期間も過ぎた期限切れと削除済みを除く) の本文と添付の大きさを合計し、
 * 登録、更新、再公開で上限を超える要求を拒否する。
 */

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  type DocumentCommitResponse,
  EXPIRATION_GRACE_PERIOD_DAYS,
  type ExpirationPreset,
  getExpirationPrefix,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createSessionToken } from '../src/lib/auth/session.ts';
import {
  getOwnerStorageUsage,
  MAX_DOCUMENTS_PER_OWNER,
  MAX_STORAGE_BYTES_PER_OWNER,
} from '../src/lib/storage/storage-quota.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

/** セッションの署名に使う秘密鍵。 */
const JWT_SECRET = 'test-jwt-secret';

/** 所有者。 */
const OWNER = { provider: 'github', providerUserId: 'owner' } as const;

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、メモリ上の R2 とともに API を呼ぶ手段を返す。
 */
function createApi(options: { failUsageQuery?: boolean } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

  /** `first` で実行した問い合わせ。実行計画の検査に使う。 */
  const queries: Array<{ query: string; params: SQLInputValue[] }> = [];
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
          if (options.failUsageQuery && query.includes('document_count')) {
            throw new Error('D1 の参照に失敗。');
          }
          queries.push({ query, params });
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

  /** キーごとの実体。 */
  const objects = new Map<string, string>();
  const bucket = {
    head: async (key: string) => {
      const body = objects.get(key);
      if (body === undefined) return null;
      return {
        size: Buffer.byteLength(body),
        httpMetadata: {
          contentType: key.endsWith('.png') ? 'image/png' : 'text/markdown',
        },
      };
    },
    get: async (key: string) => {
      const body = objects.get(key);
      if (body === undefined) return null;
      return { body, size: Buffer.byteLength(body), text: async () => body };
    },
    put: async (key: string, body: string) => {
      objects.set(key, body);
    },
    delete: async (key: string) => {
      objects.delete(key);
    },
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET };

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
          'cf-connecting-ip': `192.0.2.${clientNumber % 250}`,
          ...headers,
        },
        body: JSON.stringify(body),
      },
      env,
    );
  };

  /** 本文の実体を置き、その R2 キーを返す。 */
  const putContent = (size: number, expiration: ExpirationPreset = '7days') => {
    const key = `${getExpirationPrefix(expiration)}uploads/${crypto.randomUUID()}/content.md`;
    objects.set(key, 'a'.repeat(size));
    return key;
  };

  /**
   * 所有者の公開中の文書を、指定の本文の大きさで直接 D1 に足す。
   * 上限の近くまで使った状態を作るために使う。
   */
  const seed = (
    count: number,
    contentSize: number,
    overrides: {
      status?: string;
      expiresAt?: string | null;
      owner?: string | null;
    } = {},
  ) => {
    const now = new Date().toISOString();
    const insert = sqlite.prepare(
      `INSERT INTO documents
         (id, title, content_r2_key, status, expires_at, owner_provider,
          owner_user_id, content_size, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const ids: string[] = [];
    for (let index = 0; index < count; index++) {
      const id = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
      const owner =
        overrides.owner === undefined ? OWNER.providerUserId : overrides.owner;
      insert.run(
        id,
        '既存',
        `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
        overrides.status ?? 'published',
        overrides.expiresAt === undefined ? null : overrides.expiresAt,
        owner === null ? null : OWNER.provider,
        owner,
        contentSize,
        now,
        now,
      );
      ids.push(id);
    }
    return ids;
  };

  /** 文書にリビジョンの行を足す。本文の実体は不要で、集計の検査にだけ使う。 */
  const seedRevision = (documentId: string, number: number, size: number) => {
    sqlite
      .prepare(
        `INSERT INTO document_revisions
           (id, document_id, revision_number, title, content_r2_key, content_size, created_at)
         VALUES (?, ?, ?, '旧版', ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        documentId,
        number,
        `exp-7d/revisions/${documentId}/${number}-seed.md`,
        size,
        new Date().toISOString(),
      );
  };

  /** 文書の履歴の保存の設定を変える。 */
  const setRevisionsEnabled = (documentId: string, enabled: boolean) => {
    sqlite
      .prepare('UPDATE documents SET revisions_enabled = ? WHERE id = ?')
      .run(enabled ? 1 : 0, documentId);
  };

  /** 文書の行を返す。 */
  const row = (id: string) =>
    sqlite
      .prepare(
        'SELECT content_r2_key, content_size, status FROM documents WHERE id = ?',
      )
      .get(id);

  /** 文書の件数を返す。 */
  const documentCount = () =>
    Number(sqlite.prepare('SELECT COUNT(*) AS n FROM documents').get()?.n);

  return {
    sqlite,
    db,
    queries,
    objects,
    send,
    putContent,
    seed,
    seedRevision,
    setRevisionsEnabled,
    row,
    documentCount,
  };
}

/** 所有者のセッションの Cookie を返す。 */
async function ownerCookie(): Promise<Record<string, string>> {
  const { token } = await createSessionToken(
    { ...OWNER, username: 'owner', avatarUrl: null },
    JWT_SECRET,
  );
  return { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` };
}

/** 所有者として、指定の大きさの本文の文書を登録する。 */
async function commitOwned(
  api: ReturnType<typeof createApi>,
  contentSize: number,
) {
  return api.send(
    'POST',
    '/api/documents',
    {
      title: '容量の検査',
      contentR2Key: api.putContent(contentSize),
      expiration: '7days',
    },
    await ownerCookie(),
  );
}

/** エラー応答の文言を返す。 */
async function messageOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: { message: string } }).error.message;
}

describe('所有者の使用量の集計', () => {
  test('所有する公開中の文書だけを数え、本文と添付の大きさを合計。', async () => {
    const api = createApi();
    const [counted] = api.seed(1, 100);
    api.sqlite
      .prepare(
        `INSERT INTO attachments
           (id, document_id, file_name, file_size, mime_type, r2_key, created_at)
         VALUES (?, ?, 'a.png', 50, 'image/png', ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        counted,
        `exp-7d/uploads/${crypto.randomUUID()}/a.png`,
        new Date().toISOString(),
      );
    // 猶予の期間内の期限切れは数える。
    api.seed(1, 200, {
      expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    });
    // 数えない文書: 猶予の期間も過ぎた期限切れ、削除済み、凍結、他の利用者、匿名。
    api.seed(1, 1000, { expiresAt: '2000-01-01T00:00:00.000Z' });
    api.seed(1, 1000, { status: 'deleted' });
    api.seed(1, 1000, { status: 'suspended' });
    api.seed(1, 1000, { owner: 'other' });
    api.seed(1, 1000, { owner: null });

    const owner = {
      ownerProvider: OWNER.provider,
      ownerUserId: OWNER.providerUserId,
    };
    assert.deepEqual(await getOwnerStorageUsage(api.db, owner, new Date()), {
      documentCount: 2,
      totalBytes: 350,
    });
    assert.deepEqual(
      await getOwnerStorageUsage(api.db, owner, new Date(), counted),
      { documentCount: 1, totalBytes: 200 },
    );
  });

  test('リビジョンの大きさを合計し、集計から除く文書のリビジョンも数える。', async () => {
    const api = createApi();
    const [first, second] = api.seed(2, 100);
    api.seedRevision(first, 1, 40);
    api.seedRevision(first, 2, 60);
    api.seedRevision(second, 1, 5);
    // 数えない文書のリビジョンは、集計に入らない。
    const [deleted] = api.seed(1, 0, { status: 'deleted' });
    api.seedRevision(deleted, 1, 1000);
    const owner = {
      ownerProvider: OWNER.provider,
      ownerUserId: OWNER.providerUserId,
    };

    assert.deepEqual(await getOwnerStorageUsage(api.db, owner, new Date()), {
      documentCount: 2,
      totalBytes: 305,
    });
    assert.deepEqual(
      await getOwnerStorageUsage(api.db, owner, new Date(), first),
      { documentCount: 1, totalBytes: 205 },
    );
  });

  test('OGP 画像の大きさを合計し、集計から除く文書の画像は数えない。', async () => {
    const api = createApi();
    const [first, second] = api.seed(2, 100);
    api.sqlite
      .prepare(
        'UPDATE documents SET ogp_image_key = ?, ogp_image_size = ? WHERE id = ?',
      )
      .run('exp-7d/uploads/uuid-a/og.png', 30, first);
    api.sqlite
      .prepare('UPDATE documents SET ogp_image_size = ? WHERE id = ?')
      .run(7, second);
    const owner = {
      ownerProvider: OWNER.provider,
      ownerUserId: OWNER.providerUserId,
    };

    assert.deepEqual(await getOwnerStorageUsage(api.db, owner, new Date()), {
      documentCount: 2,
      totalBytes: 237,
    });
    assert.deepEqual(
      await getOwnerStorageUsage(api.db, owner, new Date(), first),
      { documentCount: 1, totalBytes: 107 },
    );
  });

  test('猶予の期間の終わりの前後で、集計に数えるかが切り替わる。', async () => {
    const api = createApi();
    const now = new Date('2026-12-14T00:00:00.000Z');
    const graceMs = EXPIRATION_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;
    const minuteMs = 60 * 1000;
    api.seed(1, 10, {
      expiresAt: new Date(now.getTime() - graceMs + minuteMs).toISOString(),
    });
    api.seed(1, 1000, {
      expiresAt: new Date(now.getTime() - graceMs - minuteMs).toISOString(),
    });

    const usage = await getOwnerStorageUsage(
      api.db,
      { ownerProvider: OWNER.provider, ownerUserId: OWNER.providerUserId },
      now,
    );

    assert.deepEqual(usage, { documentCount: 1, totalBytes: 10 });
  });

  // 添付を全件走査すると、判定 1 回で D1 の読み取り行数が利用者全体の添付の数に比例する。
  test('集計は、文書と添付をどちらもインデックスで引く。', async () => {
    const api = createApi();
    await getOwnerStorageUsage(
      api.db,
      { ownerProvider: OWNER.provider, ownerUserId: OWNER.providerUserId },
      new Date(),
    );
    const [{ query, params }] = api.queries;

    const plan = api.sqlite
      .prepare(`EXPLAIN QUERY PLAN ${query}`)
      .all(...params)
      .map((step) => String(step.detail));

    assert.ok(
      plan.some((detail) => detail.includes('idx_documents_owner')),
      plan.join('\n'),
    );
    assert.ok(
      plan.some((detail) => detail.includes('idx_attachments_document')),
      plan.join('\n'),
    );
    assert.ok(
      plan.some((detail) => detail.includes('idx_revisions_doc_rev')),
      plan.join('\n'),
    );
    assert.ok(!plan.some((detail) => /^SCAN/.test(detail)), plan.join('\n'));
  });
});

describe('登録の上限', () => {
  test('文書数が上限に達した利用者の登録は 403 で拒否し、行を足さない。', async () => {
    const api = createApi();
    api.seed(MAX_DOCUMENTS_PER_OWNER, 1);
    const before = api.documentCount();

    const res = await commitOwned(api, 10);

    assert.equal(res.status, 403);
    assert.match(await messageOf(res), /文書数の上限 \(500 件\)/);
    assert.equal(api.documentCount(), before);
  });

  test('猶予の期間内の期限切れの文書は、文書数に数えて登録を拒否。', async () => {
    const api = createApi();
    api.seed(MAX_DOCUMENTS_PER_OWNER - 1, 1);
    api.seed(1, 1, {
      expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    });

    const res = await commitOwned(api, 10);

    assert.equal(res.status, 403);
    assert.match(await messageOf(res), /文書数の上限/);
  });

  test('猶予の期間も過ぎた期限切れの文書は、文書数に数えず登録に成功。', async () => {
    const api = createApi();
    api.seed(MAX_DOCUMENTS_PER_OWNER - 1, 1);
    api.seed(1, 1, { expiresAt: '2000-01-01T00:00:00.000Z' });

    const res = await commitOwned(api, 10);

    assert.equal(res.status, 201);
  });

  test('保存容量を超える登録は 403 で拒否。', async () => {
    const api = createApi();
    api.seed(1, MAX_STORAGE_BYTES_PER_OWNER - 99);
    const before = api.documentCount();

    const res = await commitOwned(api, 100);

    assert.equal(res.status, 403);
    assert.equal(
      await messageOf(res),
      '保存容量の上限 (500 MB) を超えます。不要な文書を削除してください。',
    );
    assert.equal(api.documentCount(), before);
  });

  test('上限ちょうどまでの登録は成功し、本文の大きさを記録。', async () => {
    const api = createApi();
    // 文書数と容量の両方が、登録でちょうど上限になる状態にする。
    api.seed(MAX_DOCUMENTS_PER_OWNER - 2, 0);
    api.seed(1, MAX_STORAGE_BYTES_PER_OWNER - 100);

    const res = await commitOwned(api, 100);

    assert.equal(res.status, 201);
    const { id } = (await res.json()) as DocumentCommitResponse;
    assert.equal(api.row(id)?.content_size, 100);
  });

  test('添付を含む登録は、本文と添付の合計で判定。', async () => {
    const api = createApi();
    api.seed(1, MAX_STORAGE_BYTES_PER_OWNER - 150);
    /** 指定の大きさの画像を添えて登録する。 */
    const commitWithImage = async (imageSize: number) => {
      const imageKey = `exp-7d/uploads/${crypto.randomUUID()}/a.png`;
      api.objects.set(imageKey, 'a'.repeat(imageSize));
      return api.send(
        'POST',
        '/api/documents',
        {
          title: '画像付き',
          contentR2Key: api.putContent(100),
          expiration: '7days',
          attachments: [
            {
              id: crypto.randomUUID(),
              fileName: 'a.png',
              fileSize: imageSize,
              mimeType: 'image/png',
              r2Key: imageKey,
            },
          ],
        },
        await ownerCookie(),
      );
    };

    const rejected = await commitWithImage(51);
    assert.equal(rejected.status, 403);
    assert.match(await messageOf(rejected), /保存容量の上限/);

    assert.equal((await commitWithImage(50)).status, 201);
  });

  test('使用量を集計できない場合は 500 で、行を足さない。', async () => {
    const api = createApi({ failUsageQuery: true });
    const before = api.documentCount();
    const originalError = console.error;
    console.error = () => {};
    try {
      const res = await commitOwned(api, 10);

      assert.equal(res.status, 500);
      assert.equal(await messageOf(res), 'データベースの参照に失敗しました。');
      assert.equal(api.documentCount(), before);
    } finally {
      console.error = originalError;
    }
  });

  test('匿名の登録は、上限の対象外で、本文の大きさを記録。', async () => {
    const api = createApi();
    api.seed(MAX_DOCUMENTS_PER_OWNER, MAX_STORAGE_BYTES_PER_OWNER, {
      owner: null,
    });

    const res = await api.send('POST', '/api/documents', {
      title: '匿名',
      contentR2Key: api.putContent(10),
      expiration: '7days',
    });

    assert.equal(res.status, 201);
    const { id } = (await res.json()) as DocumentCommitResponse;
    assert.equal(api.row(id)?.content_size, 10);
  });
});

describe('更新の上限', () => {
  /** 所有者の文書を登録し、編集用トークンで本文を差し替える関数を返す。 */
  const commitAndUpdate = async (
    api: ReturnType<typeof createApi>,
    contentSize: number,
  ) => {
    const res = await commitOwned(api, contentSize);
    assert.equal(res.status, 201);
    const { id, editToken } = (await res.json()) as DocumentCommitResponse;
    const update = (size: number) =>
      api.send(
        'PUT',
        `/api/documents/${id}`,
        { title: '更新', contentR2Key: api.putContent(size), attachments: [] },
        { Authorization: `Bearer ${editToken}` },
      );
    return { id, update };
  };

  test('更新で保存容量を超える場合は 403 で拒否し、文書を変えない。', async () => {
    const api = createApi();
    const { id, update } = await commitAndUpdate(api, 100);
    api.seed(1, MAX_STORAGE_BYTES_PER_OWNER - 250);
    const before = api.row(id);

    const res = await update(251);

    assert.equal(res.status, 403);
    assert.match(await messageOf(res), /保存容量の上限/);
    assert.deepEqual(api.row(id), before);
  });

  test('更新は自分の文書の以前の大きさを数えず、新しい本文の大きさを記録。', async () => {
    const api = createApi();
    const { id, update } = await commitAndUpdate(api, 100);
    api.seed(1, MAX_STORAGE_BYTES_PER_OWNER - 250);

    const res = await update(250);

    assert.equal(res.status, 200);
    assert.equal(api.row(id)?.content_size, 250);
  });

  test('履歴を保存する文書の更新は、置き換える版の大きさも数えて、保存容量を超える場合に 403 で拒否。', async () => {
    const api = createApi();
    const { id, update } = await commitAndUpdate(api, 100);
    api.setRevisionsEnabled(id, true);
    // 新しい本文 150 と、リビジョンになる旧本文 100 の合計が、残りの 249 を超える。
    api.seed(1, MAX_STORAGE_BYTES_PER_OWNER - 249);
    const before = api.row(id);

    const res = await update(150);

    assert.equal(res.status, 403);
    assert.deepEqual(api.row(id), before);
  });

  test('履歴を保存しない文書の更新は、同じ使用量でもリビジョンを数えず成功。', async () => {
    const api = createApi();
    const { id, update } = await commitAndUpdate(api, 100);
    api.seed(1, MAX_STORAGE_BYTES_PER_OWNER - 249);

    const res = await update(150);

    assert.equal(res.status, 200);
    assert.equal(api.row(id)?.content_size, 150);
  });

  test('履歴を保存する文書の更新に成功すると、置き換えた版の大きさをリビジョンに記録。', async () => {
    const api = createApi();
    const { id, update } = await commitAndUpdate(api, 100);
    api.setRevisionsEnabled(id, true);

    const res = await update(150);

    assert.equal(res.status, 200);
    assert.deepEqual(
      api.sqlite
        .prepare(
          'SELECT content_size FROM document_revisions WHERE document_id = ?',
        )
        .all(id)
        .map((revision) => revision.content_size),
      [100],
    );
  });

  test('文書数が上限でも、既存の文書の更新は成功。', async () => {
    const api = createApi();
    const { update } = await commitAndUpdate(api, 100);
    api.seed(MAX_DOCUMENTS_PER_OWNER - 1, 0);

    const res = await update(100);

    assert.equal(res.status, 200);
  });
});

describe('再公開の上限', () => {
  /** 所有者の文書を登録し、再公開する関数を返す。 */
  const commitAndRenew = async (api: ReturnType<typeof createApi>) => {
    const res = await commitOwned(api, 100);
    assert.equal(res.status, 201);
    const { id, editToken } = (await res.json()) as DocumentCommitResponse;
    const renew = (expiration: ExpirationPreset) =>
      api.send(
        'POST',
        `/api/documents/${id}/renew`,
        { expiration },
        { Authorization: `Bearer ${editToken}` },
      );
    return { id, renew };
  };

  test('期限切れの文書の再公開で文書数が上限を超える場合は 403 で、何も書き込まない。', async () => {
    const api = createApi();
    const { id, renew } = await commitAndRenew(api);
    // 期限切れの文書は、状態が公開中のまま有効期限が過去になる。
    api.sqlite
      .prepare(
        "UPDATE documents SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?",
      )
      .run(id);
    api.seed(MAX_DOCUMENTS_PER_OWNER, 0);
    const before = api.row(id);
    const keysBefore = [...api.objects.keys()].sort();

    const res = await renew('30days');

    assert.equal(res.status, 403);
    assert.match(await messageOf(res), /文書数の上限/);
    assert.deepEqual(api.row(id), before);
    assert.deepEqual([...api.objects.keys()].sort(), keysBefore);
  });

  test('猶予の期間内の文書の再公開は、自分を二重に数えず、文書数が上限ちょうどでも成功。', async () => {
    const api = createApi();
    const { id, renew } = await commitAndRenew(api);
    api.sqlite
      .prepare('UPDATE documents SET expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), id);
    api.seed(MAX_DOCUMENTS_PER_OWNER - 1, 0);

    const res = await renew('30days');

    assert.equal(res.status, 200);
  });

  test('公開中の文書の再公開は、文書数が上限でも成功し、本文の大きさを記録。', async () => {
    const api = createApi();
    const { id, renew } = await commitAndRenew(api);
    // 上限を設ける前の文書は、本文の大きさが 0 のままである。
    api.sqlite
      .prepare('UPDATE documents SET content_size = 0 WHERE id = ?')
      .run(id);
    api.seed(MAX_DOCUMENTS_PER_OWNER - 1, 0);

    const res = await renew('30days');

    assert.equal(res.status, 200);
    assert.equal(api.row(id)?.content_size, 100);
  });
});
