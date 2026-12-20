/**
 * OGP 画像 (ブラウザが生成した PNG) の署名と登録の検査。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { afterEach, describe, mock } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  documentCommitRequestSchema,
  getExpirationPrefix,
  generateCapabilityToken,
  hashToken,
  MAX_OGP_IMAGE_SIZE,
  TURNSTILE_TOKEN_HEADER,
  uploadSignRequestSchema,
  type UploadSignResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { MAX_STORAGE_BYTES_PER_OWNER } from '../src/lib/storage/storage-quota.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import { uploadRouter } from '../src/routes/upload.ts';
import type { AppEnv } from '../src/types.ts';
import { insertTopLevelFolder } from './helpers/folder-rows.ts';

/** ダミーの署名用資格情報。 */
const signingEnv = {
  CLOUDFLARE_ACCOUNT_ID: 'dummyaccount',
  R2_ACCESS_KEY_ID: 'dummy',
  R2_SECRET_ACCESS_KEY: 'dummy',
  R2_BUCKET_NAME: 'patto-md-r2',
};

/** レート制限を避けるために、要求ごとに変える送信元の番号。 */
let clientNumber = 0;

/** 本文のキー。 */
const CONTENT_KEY = 'exp-7d/uploads/doc-content/content.md';

/** 2 件目の文書の本文のキー。 */
const SECOND_CONTENT_KEY = 'exp-7d/uploads/doc-content-2/content.md';

/** OGP 画像のキー。 */
const OGP_KEY = 'exp-7d/uploads/doc-ogp/og.png';

/** 添付の画像のキー。 */
const IMAGE_KEY = 'exp-7d/uploads/doc-image/a.png';

/** R2 に置く実体の属性。 */
interface StoredObject {
  size: number;
  contentType: string;
}

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、文書の API を呼ぶ手段を返す。
 * R2 は、`objects` に置いた実体だけを存在するものとして扱う。
 */
function createApi() {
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
  const objects = new Map<string, StoredObject>([
    [CONTENT_KEY, { size: 100, contentType: 'text/markdown' }],
    [SECOND_CONTENT_KEY, { size: 100, contentType: 'text/markdown' }],
    [IMAGE_KEY, { size: 1024, contentType: 'image/png' }],
    [OGP_KEY, { size: 5000, contentType: 'image/png' }],
  ]);
  /** 削除を指示されたキー。 */
  const deleted: string[] = [];
  /** 実体の削除を失敗させる場合は `deletion` を `true` にする。 */
  const failure = { deletion: false };
  const bucket = {
    head: async (key: string) => {
      const object = objects.get(key);
      return object
        ? {
            size: object.size,
            httpMetadata: { contentType: object.contentType },
          }
        : null;
    },
    get: async (key: string) =>
      key.endsWith('/content.md')
        ? { body: '# 本文', size: 10, text: async () => '# 本文' }
        : null,
    put: async () => ({}),
    delete: async (key: string) => {
      if (failure.deletion) {
        throw new Error('削除の失敗を模した例外。');
      }
      deleted.push(key);
    },
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET: 'test-jwt-secret' };

  /** 文書を登録する。 */
  const commit = (
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) => {
    clientNumber++;
    return app.request(
      '/api/documents',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `192.0.2.${clientNumber % 250}`,
          ...headers,
        },
        body: JSON.stringify({
          title: 'OGP 画像の検査',
          contentR2Key: CONTENT_KEY,
          attachments: [],
          expiration: '7days',
          ...body,
        }),
      },
      env,
    );
  };

  /** 文書を更新する。 */
  const update = (
    id: string,
    body: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) => {
    clientNumber++;
    return app.request(
      `/api/documents/${id}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `198.51.100.${clientNumber % 250}`,
          ...headers,
        },
        body: JSON.stringify({
          title: '更新後の題名',
          contentR2Key: CONTENT_KEY,
          attachments: [],
          ...body,
        }),
      },
      env,
    );
  };

  /** 登録して、文書の ID と管理用トークンを返す。 */
  const publish = async (body: Record<string, unknown> = {}) => {
    const res = await commit(body);
    assert.equal(res.status, 201);
    const created = (await res.json()) as { id: string; editToken: string };
    return {
      id: created.id,
      headers: { Authorization: `Bearer ${created.editToken}` },
    };
  };

  /** 文書の詳細を取得する。 */
  const read = (id: string, headers: Record<string, string> = {}) => {
    clientNumber++;
    return app.request(
      `/api/documents/${id}`,
      {
        headers: {
          'cf-connecting-ip': `203.0.113.${clientNumber % 250}`,
          ...headers,
        },
      },
      env,
    );
  };

  /** 保存済みの文書の OGP 画像の列を返す。 */
  const ogpColumns = () =>
    sqlite
      .prepare('SELECT ogp_image_key, ogp_image_size FROM documents')
      .all()
      .map((row) => ({
        ogp_image_key: row.ogp_image_key as string | null,
        ogp_image_size: Number(row.ogp_image_size),
      }));

  return {
    commit,
    read,
    update,
    publish,
    sqlite,
    objects,
    deleted,
    failure,
    ogpColumns,
  };
}

/** 拒否の応答のエラー文言を返す。 */
async function errorMessageOf(res: Response): Promise<string> {
  const body = (await res.json()) as { error?: { message?: string } };
  return body.error?.message ?? '';
}

/** 添付の入力を返す。 */
function imageAttachment(r2Key: string) {
  return {
    id: crypto.randomUUID(),
    fileName: 'a.png',
    fileSize: 1024,
    mimeType: 'image/png',
    r2Key,
  };
}

describe('OGP 画像の登録', () => {
  test('署名で得たキーと実体が申告と一致すれば、キーと大きさを保存。', async () => {
    const api = createApi();

    const res = await api.commit({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });

    assert.equal(res.status, 201);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: OGP_KEY, ogp_image_size: 5000 },
    ]);
  });

  test('OGP 画像を省くと、キーは空で大きさは 0 のまま登録に成功。', async () => {
    const api = createApi();

    const res = await api.commit({});

    assert.equal(res.status, 201);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: null, ogp_image_size: 0 },
    ]);
  });

  test('パスコード保護の文書への OGP 画像は 400 で拒否し、文書を足さない。', async () => {
    const api = createApi();

    const res = await api.commit({
      visibility: 'protected',
      passcode: 'abcd1234',
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });

    assert.equal(res.status, 400);
    assert.deepEqual(api.ogpColumns(), []);
  });

  test('パスコード保護のフォルダへの OGP 画像は 400 で拒否し、公開のフォルダには保存。', async () => {
    for (const [visibility, status] of [
      ['protected', 400],
      ['public', 201],
    ] as const) {
      const api = createApi();
      const editToken = generateCapabilityToken('edit');
      insertTopLevelFolder(api.sqlite, {
        id: 'folder-1',
        slug: 'folder-one',
        title: 'フォルダ',
        visibility,
        passcodeHash: visibility === 'protected' ? 'hash' : null,
        ownerUserId: 'owner-a',
        ownerProvider: 'github',
        editTokenHash: await hashToken(editToken),
      });

      const res = await api.commit(
        {
          folderId: 'folder-1',
          ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
        },
        { Authorization: `Bearer ${editToken}` },
      );

      assert.equal(res.status, status, visibility);
      assert.equal(api.ogpColumns().length, status === 201 ? 1 : 0, visibility);
    }
  });

  test('保護を親から継承したフォルダ (実効の公開範囲だけが保護) への OGP 画像も 400 で拒否。', async () => {
    const api = createApi();
    const editToken = generateCapabilityToken('edit');
    insertTopLevelFolder(api.sqlite, {
      id: 'parent-1',
      slug: 'parent-one',
      title: '親',
      visibility: 'protected',
      passcodeHash: 'hash',
      ownerUserId: 'owner-a',
      ownerProvider: 'github',
    });
    api.sqlite
      .prepare(
        `INSERT INTO folders
           (id, slug, title, parent_id, path, depth, visibility, effective_visibility,
            access_root_id, accept_submissions, owner_user_id, owner_provider, edit_token_hash)
         VALUES ('folder-1', 'folder-one', '子', 'parent-1', '/parent-1/folder-1/', 1,
                 'unlisted', 'protected', 'parent-1', 1, 'owner-a', 'github', ?)`,
      )
      .run(await hashToken(editToken));

    const res = await api.commit(
      { folderId: 'folder-1', ogpImage: { r2Key: OGP_KEY, fileSize: 5000 } },
      { Authorization: `Bearer ${editToken}` },
    );

    assert.equal(res.status, 400);
    assert.match(await errorMessageOf(res), /保護/);
    assert.deepEqual(api.ogpColumns(), []);
  });

  test('実体が無い、型が PNG でない、大きさが申告と違う OGP 画像は、理由を示して 400 で拒否。', async () => {
    const cases: Array<
      [string, (objects: Map<string, StoredObject>) => void, string]
    > = [
      ['実体が無い', (objects) => objects.delete(OGP_KEY), '存在しません'],
      [
        '型が違う',
        (objects) =>
          objects.set(OGP_KEY, { size: 5000, contentType: 'image/jpeg' }),
        '申告と一致しません',
      ],
      [
        '大きさが違う',
        (objects) =>
          objects.set(OGP_KEY, { size: 5001, contentType: 'image/png' }),
        '申告と一致しません',
      ],
    ];
    for (const [label, arrange, reason] of cases) {
      const api = createApi();
      arrange(api.objects);

      const res = await api.commit({
        ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
      });

      assert.equal(res.status, 400, label);
      assert.match(await errorMessageOf(res), new RegExp(reason), label);
      assert.deepEqual(api.ogpColumns(), [], label);
    }
  });

  test('上限を超える大きさの申告は、実体の確認の前に 400 で拒否。', async () => {
    const api = createApi();
    api.objects.set(OGP_KEY, {
      size: MAX_OGP_IMAGE_SIZE + 1,
      contentType: 'image/png',
    });

    const res = await api.commit({
      ogpImage: { r2Key: OGP_KEY, fileSize: MAX_OGP_IMAGE_SIZE + 1 },
    });

    assert.equal(res.status, 400);
    assert.deepEqual(api.ogpColumns(), []);
  });

  test('有効期限のプレフィックスが違うキーと、形式が不正なキーは、理由を示して 400 で拒否。', async () => {
    const api = createApi();
    for (const key of [
      'exp-30d/uploads/x/og.png',
      'exp-7d/uploads/x/../og.png',
    ]) {
      api.objects.set(key, { size: 5000, contentType: 'image/png' });
    }
    const cases: Array<[string, string]> = [
      ['exp-30d/uploads/x/og.png', '有効期限プレフィックスと一致しません'],
      ['exp-7d/uploads/x/../og.png', 'ストレージキーが不正です'],
    ];

    for (const [r2Key, reason] of cases) {
      const res = await api.commit({ ogpImage: { r2Key, fileSize: 5000 } });
      assert.equal(res.status, 400, r2Key);
      assert.match(await errorMessageOf(res), new RegExp(reason), r2Key);
    }
    assert.deepEqual(api.ogpColumns(), []);
  });

  test('本文と添付のキーを OGP 画像に指定する登録は、理由を示して 400 で拒否。', async () => {
    const api = createApi();
    // 本文のキーが PNG の実体でも、本文と同じキーは使えない。
    api.objects.set(CONTENT_KEY, { size: 100, contentType: 'text/markdown' });

    const asAttachment = await api.commit({
      attachments: [imageAttachment(IMAGE_KEY)],
      ogpImage: { r2Key: IMAGE_KEY, fileSize: 1024 },
    });
    const asContent = await api.commit({
      ogpImage: { r2Key: CONTENT_KEY, fileSize: 100 },
    });

    for (const res of [asAttachment, asContent]) {
      assert.equal(res.status, 400);
      assert.match(
        await errorMessageOf(res),
        /本文と添付に使うことはできません/,
      );
    }
    assert.deepEqual(api.ogpColumns(), []);
  });

  test('保存容量の上限の確認は、OGP 画像の大きさを含める。', async () => {
    const api = createApi();
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: 'owner-a',
        username: 'owner-a',
        avatarUrl: null,
      },
      'test-jwt-secret',
    );
    const cookie = { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` };
    // 本文 (100 バイト) を足すとちょうど上限になる使用量にする。
    api.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, owner_provider, owner_user_id, content_size, created_at, updated_at)
         VALUES ('seed-doc-0001', 't', 'exp-7d/uploads/seed/content.md', 'published', 'github', 'owner-a', ?, ?, ?)`,
      )
      .run(
        MAX_STORAGE_BYTES_PER_OWNER - 100,
        new Date().toISOString(),
        new Date().toISOString(),
      );

    const withOgp = await api.commit(
      { ogpImage: { r2Key: OGP_KEY, fileSize: 5000 } },
      cookie,
    );
    const withoutOgp = await api.commit({}, cookie);

    assert.equal(withOgp.status, 403);
    assert.equal(withoutOgp.status, 201);
  });

  test('他の文書が使う OGP 画像のキーは 409 で拒否し、何も保存しない。', async () => {
    const api = createApi();
    assert.equal(
      (await api.commit({ ogpImage: { r2Key: OGP_KEY, fileSize: 5000 } }))
        .status,
      201,
    );

    const res = await api.commit({
      contentR2Key: SECOND_CONTENT_KEY,
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });

    assert.equal(res.status, 409);
    assert.equal(api.ogpColumns().length, 1);
  });
});

describe('OGP 画像の更新', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  /** 差し替え用の OGP 画像のキー。 */
  const NEXT_OGP_KEY = 'exp-7d/uploads/doc-ogp-next/og.png';

  /** 差し替え用の画像の実体を置く。 */
  const putNextImage = (api: ReturnType<typeof createApi>) =>
    api.objects.set(NEXT_OGP_KEY, { size: 6000, contentType: 'image/png' });

  test('新しい OGP 画像を指定すると差し替わり、古い画像の実体は削除。', async () => {
    const api = createApi();
    putNextImage(api);
    const { id, headers } = await api.publish({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });

    const res = await api.update(
      id,
      { ogpImage: { r2Key: NEXT_OGP_KEY, fileSize: 6000 } },
      headers,
    );

    assert.equal(res.status, 200);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: NEXT_OGP_KEY, ogp_image_size: 6000 },
    ]);
    assert.deepEqual(api.deleted, [OGP_KEY]);
  });

  test('OGP 画像を省いた更新は、既存の画像を外して実体を削除。', async () => {
    const api = createApi();
    const { id, headers } = await api.publish({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });

    const res = await api.update(id, {}, headers);

    assert.equal(res.status, 200);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: null, ogp_image_size: 0 },
    ]);
    assert.deepEqual(api.deleted, [OGP_KEY]);
  });

  test('同じキーの指定し直しは、画像を残して実体を削除しない。', async () => {
    const api = createApi();
    const { id, headers } = await api.publish({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });

    const res = await api.update(
      id,
      { ogpImage: { r2Key: OGP_KEY, fileSize: 5000 } },
      headers,
    );

    assert.equal(res.status, 200);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: OGP_KEY, ogp_image_size: 5000 },
    ]);
    assert.deepEqual(api.deleted, []);
  });

  test('パスコード保護への切り替えは、画像を外して実体を削除し、保護しての画像の指定は 400 で拒否。', async () => {
    const api = createApi();
    putNextImage(api);
    const { id, headers } = await api.publish({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });

    const rejected = await api.update(
      id,
      {
        visibility: 'protected',
        passcode: 'abcd1234',
        ogpImage: { r2Key: NEXT_OGP_KEY, fileSize: 6000 },
      },
      headers,
    );
    assert.equal(rejected.status, 400);
    assert.match(await errorMessageOf(rejected), /保護/);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: OGP_KEY, ogp_image_size: 5000 },
    ]);

    const accepted = await api.update(
      id,
      { visibility: 'protected', passcode: 'abcd1234' },
      headers,
    );
    assert.equal(accepted.status, 200);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: null, ogp_image_size: 0 },
    ]);
    assert.deepEqual(api.deleted, [OGP_KEY]);
  });

  test('検査に通らない OGP 画像は 400 で拒否し、既存の画像を変えない。', async () => {
    const api = createApi();
    const { id, headers } = await api.publish({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });

    const res = await api.update(
      id,
      { ogpImage: { r2Key: NEXT_OGP_KEY, fileSize: 6000 } },
      headers,
    );

    assert.equal(res.status, 400);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: OGP_KEY, ogp_image_size: 5000 },
    ]);
    assert.deepEqual(api.deleted, []);
  });

  test('すでに保護の文書への OGP 画像は、公開範囲を省いても 400 で拒否し、公開へ戻す更新では受け付ける。', async () => {
    const api = createApi();
    const { id, headers } = await api.publish({
      visibility: 'protected',
      passcode: 'abcd1234',
    });

    const rejected = await api.update(
      id,
      { ogpImage: { r2Key: OGP_KEY, fileSize: 5000 } },
      headers,
    );
    assert.equal(rejected.status, 400);
    assert.match(await errorMessageOf(rejected), /保護/);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: null, ogp_image_size: 0 },
    ]);

    const accepted = await api.update(
      id,
      {
        visibility: 'public',
        ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
      },
      headers,
    );
    assert.equal(accepted.status, 200);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: OGP_KEY, ogp_image_size: 5000 },
    ]);
  });

  test('保護のフォルダに属する文書への OGP 画像は、400 で拒否。', async () => {
    const api = createApi();
    const { id, headers } = await api.publish();
    insertTopLevelFolder(api.sqlite, {
      id: 'folder-1',
      slug: 'folder-one',
      title: 'フォルダ',
      visibility: 'protected',
      passcodeHash: 'hash',
    });
    api.sqlite
      .prepare("UPDATE documents SET folder_id = 'folder-1' WHERE id = ?")
      .run(id);

    const res = await api.update(
      id,
      { ogpImage: { r2Key: OGP_KEY, fileSize: 5000 } },
      headers,
    );

    assert.equal(res.status, 400);
    assert.match(await errorMessageOf(res), /保護/);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: null, ogp_image_size: 0 },
    ]);
  });

  test('プレフィックス違い、本文と添付とのキーの重複、型の不一致は、理由を示して 400 で拒否。', async () => {
    const api = createApi();
    const { id, headers } = await api.publish();
    api.objects.set('exp-30d/uploads/x/og.png', {
      size: 5000,
      contentType: 'image/png',
    });
    api.objects.set(OGP_KEY, { size: 5000, contentType: 'image/jpeg' });
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [
        { ogpImage: { r2Key: 'exp-30d/uploads/x/og.png', fileSize: 5000 } },
        /有効期限プレフィックスと一致しません/,
      ],
      [
        { ogpImage: { r2Key: CONTENT_KEY, fileSize: 100 } },
        /本文と添付に使うことはできません/,
      ],
      [
        {
          attachments: [imageAttachment(IMAGE_KEY)],
          ogpImage: { r2Key: IMAGE_KEY, fileSize: 1024 },
        },
        /本文と添付に使うことはできません/,
      ],
      [{ ogpImage: { r2Key: OGP_KEY, fileSize: 5000 } }, /申告と一致しません/],
    ];

    for (const [body, reason] of cases) {
      const res = await api.update(id, body, headers);
      assert.equal(res.status, 400, reason.source);
      assert.match(await errorMessageOf(res), reason, reason.source);
    }
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: null, ogp_image_size: 0 },
    ]);
  });

  test('外れた画像のキーを同じ更新で添付に指定し直した場合は、実体を削除しない。', async () => {
    const api = createApi();
    const { id, headers } = await api.publish({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });

    const res = await api.update(
      id,
      {
        attachments: [{ ...imageAttachment(OGP_KEY), fileSize: 5000 }],
      },
      headers,
    );

    assert.equal(res.status, 200);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: null, ogp_image_size: 0 },
    ]);
    assert.deepEqual(api.deleted, []);
  });

  test('古い画像の実体の削除に失敗しても、更新は 200 で成功。', async () => {
    const api = createApi();
    const { id, headers } = await api.publish({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });
    api.failure.deletion = true;
    mock.method(console, 'warn', () => {});

    const res = await api.update(id, {}, headers);

    assert.equal(res.status, 200);
    assert.deepEqual(api.ogpColumns(), [
      { ogp_image_key: null, ogp_image_size: 0 },
    ]);
  });

  test('他の文書が使う OGP 画像のキーは 409 で拒否し、行を変えない。', async () => {
    const api = createApi();
    putNextImage(api);
    await api.publish({ ogpImage: { r2Key: NEXT_OGP_KEY, fileSize: 6000 } });
    const second = await api.publish({ contentR2Key: SECOND_CONTENT_KEY });

    // 本文のキーの競合と区別するため、自分の本文のキーを指定する。
    const res = await api.update(
      second.id,
      {
        contentR2Key: SECOND_CONTENT_KEY,
        ogpImage: { r2Key: NEXT_OGP_KEY, fileSize: 6000 },
      },
      second.headers,
    );

    assert.equal(res.status, 409);
    assert.deepEqual(
      api.ogpColumns().map((row) => row.ogp_image_key),
      [NEXT_OGP_KEY, null],
    );
  });

  test('保存容量の上限の確認は、新しい OGP 画像の大きさを含め、この文書の以前の画像は含めない。', async () => {
    const api = createApi();
    putNextImage(api);
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: 'owner-a',
        username: 'owner-a',
        avatarUrl: null,
      },
      'test-jwt-secret',
    );
    const cookie = { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` };
    const created = await api.commit(
      { ogpImage: { r2Key: OGP_KEY, fileSize: 5000 } },
      cookie,
    );
    assert.equal(created.status, 201);
    const { id } = (await created.json()) as { id: string };
    // 他の文書の使用量を、この文書の更新後 (本文 100 + 画像 6000) でちょうど上限になる値にする。
    api.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, owner_provider, owner_user_id, content_size, created_at, updated_at)
         VALUES ('seed-doc-0001', 't', 'exp-7d/uploads/seed/content.md', 'published', 'github', 'owner-a', ?, ?, ?)`,
      )
      .run(
        MAX_STORAGE_BYTES_PER_OWNER - 100 - 6000,
        new Date().toISOString(),
        new Date().toISOString(),
      );

    const fits = await api.update(
      id,
      { ogpImage: { r2Key: NEXT_OGP_KEY, fileSize: 6000 } },
      cookie,
    );
    assert.equal(fits.status, 200);

    // 保存済みの 6000 バイトの画像を数えると超える状況でも、同じ大きさの画像への更新には成功する。
    const sameSize = await api.update(
      id,
      { ogpImage: { r2Key: NEXT_OGP_KEY, fileSize: 6000 } },
      cookie,
    );
    assert.equal(sameSize.status, 200);

    api.sqlite
      .prepare(
        "UPDATE documents SET content_size = content_size + 1 WHERE id = 'seed-doc-0001'",
      )
      .run();
    const overflows = await api.update(
      id,
      { ogpImage: { r2Key: NEXT_OGP_KEY, fileSize: 6000 } },
      cookie,
    );
    assert.equal(overflows.status, 403);
  });
});

describe('OGP 画像の取得', () => {
  /** 取得した文書の、OGP 画像を設定できるかの値。 */
  const ogpImageAllowedOf = async (res: Response) =>
    ((await res.json()) as { ogpImageAllowed?: boolean }).ogpImageAllowed;

  /** 取得した文書の OGP 画像のキー。 */
  const ogpImageKeyOf = async (res: Response) =>
    ((await res.json()) as { ogpImageKey?: string }).ogpImageKey;

  test('画像を持つ文書の詳細は、画像のキーを含み、持たない文書の詳細は含まない。', async () => {
    const api = createApi();
    const withImage = await api.publish({
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });
    const withoutImage = await api.publish({
      contentR2Key: SECOND_CONTENT_KEY,
    });

    assert.equal(await ogpImageKeyOf(await api.read(withImage.id)), OGP_KEY);
    assert.equal(
      await ogpImageKeyOf(await api.read(withoutImage.id)),
      undefined,
    );
  });

  test('画像を設定できるかを示し、保護の文書と保護のフォルダの文書では設定できないと示すこと。', async () => {
    const api = createApi();
    const publicDoc = await api.publish();
    const protectedDoc = await api.publish({
      contentR2Key: SECOND_CONTENT_KEY,
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const thirdContentKey = 'exp-7d/uploads/doc-content-3/content.md';
    api.objects.set(thirdContentKey, {
      size: 100,
      contentType: 'text/markdown',
    });
    const inFolder = await api.publish({ contentR2Key: thirdContentKey });
    insertTopLevelFolder(api.sqlite, {
      id: 'folder-1',
      slug: 'folder-one',
      title: 'フォルダ',
      visibility: 'protected',
      passcodeHash: 'hash',
    });
    api.sqlite
      .prepare("UPDATE documents SET folder_id = 'folder-1' WHERE id = ?")
      .run(inFolder.id);

    assert.equal(await ogpImageAllowedOf(await api.read(publicDoc.id)), true);
    for (const { id, headers } of [protectedDoc, inFolder]) {
      assert.equal(await ogpImageAllowedOf(await api.read(id, headers)), false);
    }
  });

  test('限定公開の文書と、公開のフォルダの文書の詳細も、画像のキーを含む。', async () => {
    const api = createApi();
    const unlisted = await api.publish({
      visibility: 'unlisted',
      ogpImage: { r2Key: OGP_KEY, fileSize: 5000 },
    });
    const inFolder = await api.publish({ contentR2Key: SECOND_CONTENT_KEY });
    insertTopLevelFolder(api.sqlite, {
      id: 'folder-1',
      slug: 'folder-one',
      title: 'フォルダ',
      visibility: 'public',
    });
    api.sqlite
      .prepare(
        "UPDATE documents SET folder_id = 'folder-1', ogp_image_key = ? WHERE id = ?",
      )
      .run(OGP_KEY, inFolder.id);

    assert.equal(await ogpImageKeyOf(await api.read(unlisted.id)), OGP_KEY);
    assert.equal(await ogpImageKeyOf(await api.read(inFolder.id)), OGP_KEY);
  });

  test('認証を通らず 401 を返す保護の応答は、画像のキーを含まない。', async () => {
    const api = createApi();
    const protectedDoc = await api.publish({
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const inFolder = await api.publish({ contentR2Key: SECOND_CONTENT_KEY });
    insertTopLevelFolder(api.sqlite, {
      id: 'folder-1',
      slug: 'folder-one',
      title: 'フォルダ',
      visibility: 'protected',
      passcodeHash: 'hash',
    });
    api.sqlite
      .prepare('UPDATE documents SET ogp_image_key = ? WHERE id = ?')
      .run(OGP_KEY, protectedDoc.id);
    api.sqlite
      .prepare(
        "UPDATE documents SET folder_id = 'folder-1', ogp_image_key = ? WHERE id = ?",
      )
      .run(OGP_KEY, inFolder.id);

    for (const { id } of [protectedDoc, inFolder]) {
      const res = await api.read(id);
      assert.equal(res.status, 401, id);
      assert.equal(JSON.stringify(await res.json()).includes(OGP_KEY), false);
    }
  });

  test('パスコード保護の文書と、保護のフォルダの文書の詳細は、閲覧できても画像のキーを含まない。', async () => {
    const api = createApi();
    const protectedDoc = await api.publish({
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    api.sqlite
      .prepare('UPDATE documents SET ogp_image_key = ? WHERE id = ?')
      .run(OGP_KEY, protectedDoc.id);
    const inFolder = await api.publish({
      contentR2Key: SECOND_CONTENT_KEY,
    });
    insertTopLevelFolder(api.sqlite, {
      id: 'folder-1',
      slug: 'folder-one',
      title: 'フォルダ',
      visibility: 'protected',
      passcodeHash: 'hash',
    });
    api.sqlite
      .prepare(
        "UPDATE documents SET folder_id = 'folder-1', ogp_image_key = ? WHERE id = ?",
      )
      .run(OGP_KEY, inFolder.id);

    for (const { id, headers } of [protectedDoc, inFolder]) {
      const res = await api.read(id, headers);
      assert.equal(res.status, 200, id);
      assert.equal(await ogpImageKeyOf(res), undefined, id);
    }
  });
});

describe('OGP 画像の要求のスキーマ', () => {
  test('登録は、キーと上限以下の大きさを受け付け、上限を超える大きさを拒否。', () => {
    const base = {
      title: 't',
      contentR2Key: CONTENT_KEY,
      attachments: [],
      expiration: '7days',
    };
    const ok = documentCommitRequestSchema.safeParse({
      ...base,
      ogpImage: { r2Key: OGP_KEY, fileSize: MAX_OGP_IMAGE_SIZE },
    });
    const tooLarge = documentCommitRequestSchema.safeParse({
      ...base,
      ogpImage: { r2Key: OGP_KEY, fileSize: MAX_OGP_IMAGE_SIZE + 1 },
    });
    assert.equal(ok.success, true);
    assert.equal(tooLarge.success, false);
  });

  test('署名の要求は、PNG で上限以下の OGP 画像だけを受け付ける。', () => {
    const files = [{ name: 'a.md', size: 10, type: 'text/markdown' }];
    const parse = (ogpImage: unknown) =>
      uploadSignRequestSchema.safeParse({ files, ogpImage }).success;

    assert.equal(
      parse({ name: 'og.png', size: 5000, type: 'image/png' }),
      true,
    );
    assert.equal(
      parse({ name: 'og.png', size: MAX_OGP_IMAGE_SIZE, type: 'image/png' }),
      true,
    );
    assert.equal(
      parse({ name: 'og.jpg', size: 5000, type: 'image/jpeg' }),
      false,
    );
    assert.equal(
      parse({
        name: 'og.png',
        size: MAX_OGP_IMAGE_SIZE + 1,
        type: 'image/png',
      }),
      false,
    );
    assert.equal(parse(undefined), true);
  });
});

describe('OGP 画像の署名', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  /** 署名発行 API を呼ぶ。 */
  async function postSign(body: unknown): Promise<Response> {
    mock.restoreAll();
    mock.method(globalThis, 'fetch', async () =>
      Response.json({ success: true }),
    );
    const app = new Hono<AppEnv>();
    app.route('/api/upload', uploadRouter);
    return app.request(
      '/api/upload/sign',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `198.51.100.${++clientNumber % 250}`,
          [TURNSTILE_TOKEN_HEADER]: 'dummy',
        },
        body: JSON.stringify(body),
      },
      { ...signingEnv, TURNSTILE_SECRET_KEY: 'dummy', JWT_SECRET: 'secret' },
    );
  }

  test('OGP 画像を含めると、本文とは別に、有効期限のプレフィックスのキーで署名を返す。', async () => {
    const res = await postSign({
      files: [{ name: 'a.md', size: 10, type: 'text/markdown' }],
      ogpImage: { name: 'og.png', size: 5000, type: 'image/png' },
      expiration: '30days',
    });

    assert.equal(res.status, 200);
    const body = (await res.json()) as UploadSignResponse;
    assert.equal(body.files.length, 1);
    assert.ok(body.ogpImage);
    assert.ok(body.ogpImage.r2Key.startsWith(getExpirationPrefix('30days')));
    assert.ok(body.ogpImage.r2Key.endsWith('og.png'));
    assert.notEqual(body.ogpImage.r2Key, body.files[0].r2Key);
    const signedHeaders = new URL(body.ogpImage.uploadUrl).searchParams.get(
      'X-Amz-SignedHeaders',
    );
    assert.equal(
      signedHeaders,
      'content-length;content-type;host;if-none-match',
    );
  });

  test('OGP 画像を含めない要求の応答は、OGP 画像を持たない。', async () => {
    const res = await postSign({
      files: [{ name: 'a.md', size: 10, type: 'text/markdown' }],
    });

    const body = (await res.json()) as UploadSignResponse;
    assert.equal('ogpImage' in body, false);
  });

  test('OGP 画像が 50 件の添付の上限に数えられず、PNG 以外と上限超過は 400 で拒否。', async () => {
    const images = Array.from({ length: 50 }, (_, index) => ({
      name: `${index}.png`,
      size: 10,
      type: 'image/png',
    }));
    const ok = await postSign({
      files: images,
      ogpImage: { name: 'og.png', size: 5000, type: 'image/png' },
    });
    const jpeg = await postSign({
      files: images.slice(0, 1),
      ogpImage: { name: 'og.jpg', size: 5000, type: 'image/jpeg' },
    });
    const large = await postSign({
      files: images.slice(0, 1),
      ogpImage: {
        name: 'og.png',
        size: MAX_OGP_IMAGE_SIZE + 1,
        type: 'image/png',
      },
    });

    assert.equal(ok.status, 200);
    assert.equal(jpeg.status, 400);
    assert.equal(large.status, 400);
  });
});
