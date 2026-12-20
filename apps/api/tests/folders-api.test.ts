/**
 * フォルダ API (`/api/folders`) の検査。
 *
 * 全マイグレーションを適用した SQLite を D1 の形で包み、認可、検証、別名、削除を確かめる。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  EDIT_TOKEN_PATTERN,
  folderCreateResponseSchema,
  folderDeleteResponseSchema,
  folderDetailResponseSchema,
  folderListResponseSchema,
  folderResolveResponseSchema,
  folderResponseSchema,
  folderTagRemoveResponseSchema,
  PROTECTED_FOLDER_SLUG_RESERVED_MESSAGE,
  generateCapabilityToken,
  generatePat,
  hashPat,
  MAX_FOLDER_DEPTH,
  MAX_TAGS_PER_FOLDER,
  type OwnerProvider,
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
  RATE_LIMIT_FOLDER_CREATE_LIMIT,
  RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { findFolderBySlug } from '../src/lib/folders/read.ts';
import { createFolder } from '../src/lib/folders/write.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import {
  createViewToken,
  resolveViewTokenSecret,
} from '../src/lib/auth/view-token.ts';
import { foldersRouter } from '../src/routes/folders.ts';
import type { AppEnv } from '../src/types.ts';
import { createRoomRecorder } from './helpers/collab-room-recorder.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** セッションの署名に使う秘密鍵。 */
const JWT_SECRET = 'test-jwt-secret';

/** 所有者のユーザー情報。 */
const OWNER = { provider: 'github', providerUserId: 'owner-a' } as const;

/** 所有者以外のユーザー情報。 */
const STRANGER = { provider: 'github', providerUserId: 'stranger' } as const;

/** 送信元の IP を要求ごとに変えるための連番。 */
let clientNumber = 0;

/** 要求の送り方の指定。 */
interface SendOptions {
  /** 追加するヘッダー。 */
  headers?: Record<string, string>;
  /** 送信元の IP。省くと、要求ごとに別の IP を使う。 */
  ip?: string;
  /** `JSON.stringify` を通さずに送る本文。 */
  rawBody?: string;
}

/** 全マイグレーションを適用した D1 の代用品と、API を呼ぶ手段を返す。 */
function createApi(extraEnv: Record<string, string> = {}) {
  const { db, sqlite } = createSqliteD1();
  const app = new Hono<AppEnv>();
  app.route('/api/folders', foldersRouter);
  const room = createRoomRecorder();
  const env = {
    DB: db,
    JWT_SECRET,
    COLLAB_ROOM: room.namespace,
    ...extraEnv,
  };

  const send = (
    method: string,
    path: string,
    body?: unknown,
    options: SendOptions = {},
  ) => {
    clientNumber += 1;
    return app.request(
      path,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip':
            options.ip ??
            `198.51.${(clientNumber >> 8) & 255}.${clientNumber & 255}`,
          ...options.headers,
        },
        body:
          options.rawBody ??
          (body === undefined ? undefined : JSON.stringify(body)),
      },
      env,
    );
  };

  /** 指定の利用者の PAT を発行して返す。 */
  const issuePat = async (userId: string, scopes: string[]) => {
    const token = generatePat();
    sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        userId,
        'テスト',
        await hashPat(token),
        token.slice(-4),
        JSON.stringify(scopes),
        new Date().toISOString(),
      );
    return token;
  };

  return { send, issuePat, sqlite, db, roomCalls: room.calls };
}

/** 指定のユーザーのセッションの Cookie ヘッダーを返す。 */
async function sessionHeaders(user: {
  readonly provider: OwnerProvider;
  readonly providerUserId: string;
}): Promise<Record<string, string>> {
  const { token } = await createSessionToken(
    { ...user, username: user.providerUserId, avatarUrl: null },
    JWT_SECRET,
  );
  return { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` };
}

/** 所有者として、フォルダを作成して応答の本文を返す。 */
async function createOwnedFolder(
  api: ReturnType<typeof createApi>,
  body: Record<string, unknown> = {},
) {
  const response = await api.send(
    'POST',
    '/api/folders',
    { title: '資料', slug: 'team-notes', ...body },
    { headers: await sessionHeaders(OWNER) },
  );
  assert.equal(response.status, 201);
  return folderCreateResponseSchema.parse(await response.json());
}

/** 匿名で、ランダムな URL のフォルダを作成して応答の本文を返す。 */
async function createOwnedAnonymousFolder(api: ReturnType<typeof createApi>) {
  const response = await api.send('POST', '/api/folders', { title: '匿名' });
  assert.equal(response.status, 201);
  return folderCreateResponseSchema.parse(await response.json());
}

/** 管理用トークンの認証ヘッダーを返す。 */
function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

describe('POST /api/folders', () => {
  test('匿名でランダムな URL のフォルダの作成に成功。管理用トークンを返す。', async () => {
    const api = createApi();
    const response = await api.send('POST', '/api/folders', { title: '資料' });
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const body = folderCreateResponseSchema.parse(await response.json());
    assert.match(body.editToken, EDIT_TOKEN_PATTERN);
    assert.equal(body.slug.length, 12);
    assert.equal(body.url, `/f/${body.slug}`);
    assert.equal(body.ownerUserId, null);
    assert.equal(body.visibility, 'public');
    assert.equal(body.acceptSubmissions, false);
    assert.deepEqual(body.aliases, []);
    assert.ok(!JSON.stringify(body).includes('hash'));
  });

  test('匿名のカスタム URL の指定に失敗。', async () => {
    const api = createApi();
    const response = await api.send('POST', '/api/folders', {
      title: '資料',
      slug: 'team-notes',
    });
    assert.equal(response.status, 403);
    const count = api.sqlite.prepare('SELECT COUNT(*) AS n FROM folders').get();
    assert.equal(count?.n, 0);
  });

  test('ログイン中の利用者のカスタム URL のフォルダの作成に成功。所有者になる。', async () => {
    const api = createApi();
    const body = await createOwnedFolder(api, {
      slug: 'My-Notes',
      acceptSubmissions: true,
    });
    assert.equal(body.slug, 'my-notes');
    assert.equal(body.ownerUserId, 'owner-a');
    assert.equal(body.ownerProvider, 'github');
    assert.equal(body.acceptSubmissions, true);
  });

  test('ログイン中の利用者がカスタム URL を省いた場合は、ランダムな URL を発行する。', async () => {
    const api = createApi();
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 201);
    const body = folderCreateResponseSchema.parse(await response.json());
    assert.equal(body.slug.length, 12);
    assert.equal(body.ownerUserId, 'owner-a');
  });

  test('自分が所有するフォルダの下への子フォルダの作成に成功。所有者と経路が決まる。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api, { slug: 'parent' });
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', slug: 'child', parentId: parent.id },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 201);
    const body = folderCreateResponseSchema.parse(await response.json());
    assert.equal(body.parentId, parent.id);
    assert.equal(body.depth, 1);
    assert.equal(body.ownerUserId, 'owner-a');
    assert.equal(body.effectiveVisibility, 'public');
    const stored = api.sqlite
      .prepare('SELECT path FROM folders WHERE id = ?')
      .get(body.id);
    assert.equal(stored?.path, `/${parent.id}/${body.id}/`);
  });

  test('保護のフォルダの下の子フォルダは、公開を指定しても実効が保護になる。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api, {
      slug: 'locked',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', parentId: parent.id },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 201);
    const body = folderCreateResponseSchema.parse(await response.json());
    assert.equal(body.visibility, 'public');
    assert.equal(body.effectiveVisibility, 'protected');
    assert.equal(body.isProtected, true);
  });

  test('documents:write を持つ PAT でも、子フォルダを作成できる。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api, { slug: 'parent' });
    const token = await api.issuePat('github:owner-a', ['documents:write']);
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', parentId: parent.id },
      { headers: bearer(token) },
    );
    assert.equal(response.status, 201);
  });

  test('他の利用者のフォルダの下への子フォルダの作成に失敗。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api, { slug: 'parent' });
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', parentId: parent.id },
      { headers: await sessionHeaders(STRANGER) },
    );
    assert.equal(response.status, 403);
    const count = api.sqlite.prepare('SELECT COUNT(*) AS n FROM folders').get();
    assert.equal(count?.n, 1);
  });

  test('利用者 ID が同じでも、プロバイダが違う利用者は、子フォルダを作れない。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api, { slug: 'parent' });
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', parentId: parent.id },
      {
        headers: await sessionHeaders({
          provider: 'discord',
          providerUserId: OWNER.providerUserId,
        }),
      },
    );
    assert.equal(response.status, 403);
  });

  test('所有者のいない匿名のフォルダは、親にできない。', async () => {
    const api = createApi();
    const anonymous = await createOwnedAnonymousFolder(api);
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', parentId: anonymous.id },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 403);
  });

  test('匿名の要求による子フォルダの作成に失敗。親の管理用トークンがあっても作れない。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api, { slug: 'parent' });
    const anonymous = await api.send('POST', '/api/folders', {
      title: '子',
      parentId: parent.id,
    });
    assert.equal(anonymous.status, 403);
    const withToken = await api.send(
      'POST',
      '/api/folders',
      { title: '子', parentId: parent.id },
      { headers: bearer(parent.editToken) },
    );
    assert.equal(withToken.status, 401);
    const count = api.sqlite.prepare('SELECT COUNT(*) AS n FROM folders').get();
    assert.equal(count?.n, 1);
  });

  test('存在しない親の指定に失敗。', async () => {
    const api = createApi();
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', parentId: 'missing' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 404);
  });

  test('深さの上限を超える子フォルダの作成に失敗。', async () => {
    const api = createApi();
    let parent = await createOwnedFolder(api, { slug: 'depth-0' });
    for (let depth = 1; depth < MAX_FOLDER_DEPTH; depth += 1) {
      const response = await api.send(
        'POST',
        '/api/folders',
        { title: `d${depth}`, parentId: parent.id },
        { headers: await sessionHeaders(OWNER) },
      );
      assert.equal(response.status, 201);
      parent = folderCreateResponseSchema.parse(await response.json());
    }
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '深すぎる', parentId: parent.id },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 400);
  });

  test('documents:write を持つ PAT でのフォルダの作成に成功。所有者は PAT の利用者になる。', async () => {
    const api = createApi();
    const pat = await api.issuePat('github:owner-a', ['documents:write']);
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料', slug: 'pat-folder' },
      { headers: bearer(pat) },
    );
    assert.equal(response.status, 201);
    const body = folderCreateResponseSchema.parse(await response.json());
    assert.equal(body.ownerUserId, 'owner-a');
  });

  test('documents:write を持たない PAT での作成に失敗。', async () => {
    const api = createApi();
    const pat = await api.issuePat('github:owner-a', ['documents:read']);
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料' },
      { headers: bearer(pat) },
    );
    assert.equal(response.status, 403);
  });

  test('無効な PAT での作成に失敗。匿名として扱わない。', async () => {
    const api = createApi();
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料' },
      { headers: bearer(generatePat()) },
    );
    assert.equal(response.status, 401);
    const count = api.sqlite.prepare('SELECT COUNT(*) AS n FROM folders').get();
    assert.equal(count?.n, 0);
  });

  test('形式の壊れた PAT での作成に失敗。匿名として扱わない。', async () => {
    const api = createApi();
    for (const token of ['xxx', generatePat().slice(0, -5)]) {
      const response = await api.send(
        'POST',
        '/api/folders',
        { title: '資料' },
        { headers: bearer(token) },
      );
      assert.equal(response.status, 401, token);
    }
    const count = api.sqlite.prepare('SELECT COUNT(*) AS n FROM folders').get();
    assert.equal(count?.n, 0);
  });

  test('JSON でない本文での作成に失敗。', async () => {
    const api = createApi();
    const response = await api.send('POST', '/api/folders', undefined, {
      rawBody: '{broken',
    });
    assert.equal(response.status, 400);
  });

  for (const [name, body] of [
    ['名前が無い', {}],
    ['予約語の URL', { title: '資料', slug: 'admin' }],
    ['保護でパスコードが無い', { title: '資料', visibility: 'protected' }],
    ['範囲外の公開範囲', { title: '資料', visibility: 'private' }],
  ]) {
    test(`${name}場合の作成に失敗。`, async () => {
      const api = createApi();
      const response = await api.send('POST', '/api/folders', body, {
        headers: await sessionHeaders(OWNER),
      });
      assert.equal(response.status, 400);
      const count = api.sqlite
        .prepare('SELECT COUNT(*) AS n FROM folders')
        .get();
      assert.equal(count?.n, 0);
    });
  }

  test('使われている URL の指定に失敗。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '別の資料', slug: 'team-notes' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 409);
  });

  test('同じ IP からの作成は、上限を超えると 429 になる。', async () => {
    const api = createApi();
    const ip = '203.0.113.201';
    for (let i = 0; i < RATE_LIMIT_FOLDER_CREATE_LIMIT; i += 1) {
      const response = await api.send(
        'POST',
        '/api/folders',
        { title: '資料' },
        { ip },
      );
      assert.equal(response.status, 201);
    }
    const blocked = await api.send(
      'POST',
      '/api/folders',
      { title: '資料' },
      { ip },
    );
    assert.equal(blocked.status, 429);
  });
});

describe('GET /api/folders', () => {
  test('公開のフォルダだけを返す。限定公開と保護は含めない。', async () => {
    const api = createApi();
    await createOwnedFolder(api, { slug: 'public-one' });
    await createOwnedFolder(api, {
      slug: 'unlisted-one',
      visibility: 'unlisted',
    });
    await createOwnedFolder(api, {
      slug: 'protected-one',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const response = await api.send('GET', '/api/folders');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Cache-Control') ?? '', /public/);
    const body = folderListResponseSchema.parse(await response.json());
    assert.deepEqual(
      body.items.map((item) => item.slug),
      ['public-one'],
    );
    assert.equal(body.hasNext, false);
    assert.equal(body.items[0].documentCount, 0);
    assert.equal(body.items[0].parentId, null);
    assert.equal(body.items[0].depth, 0);
    assert.equal(body.items[0].effectiveVisibility, 'public');
  });

  test('ページ番号と件数を指定できる。件数は上限を超えない。', async () => {
    const api = createApi();
    for (let i = 0; i < 3; i += 1) {
      await createOwnedFolder(api, { slug: `folder-${i}` });
    }
    const page1 = folderListResponseSchema.parse(
      await (await api.send('GET', '/api/folders?page=1&limit=2')).json(),
    );
    assert.equal(page1.items.length, 2);
    assert.equal(page1.hasNext, true);
    const page2 = folderListResponseSchema.parse(
      await (await api.send('GET', '/api/folders?page=2&limit=2')).json(),
    );
    assert.equal(page2.items.length, 1);
    assert.equal(page2.hasNext, false);
    assert.equal(page2.page, 2);
    const huge = folderListResponseSchema.parse(
      await (await api.send('GET', '/api/folders?limit=1000')).json(),
    );
    assert.equal(huge.limit, 50);
    const invalid = folderListResponseSchema.parse(
      await (await api.send('GET', '/api/folders?page=abc&limit=-1')).json(),
    );
    assert.equal(invalid.page, 1);
    assert.equal(invalid.limit, 12);
  });

  test('mine は未ログインの場合に 401 を返す。', async () => {
    const api = createApi();
    const response = await api.send('GET', '/api/folders?mine=true');
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
  });

  test('mine はログイン中の利用者のフォルダを、公開範囲によらず返す。', async () => {
    const api = createApi();
    await createOwnedFolder(api, { slug: 'mine-public' });
    await createOwnedFolder(api, {
      slug: 'mine-protected',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await api.send(
      'POST',
      '/api/folders',
      { title: '他人' },
      {
        headers: await sessionHeaders(STRANGER),
      },
    );
    const response = await api.send('GET', '/api/folders?mine=1', undefined, {
      headers: await sessionHeaders(OWNER),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const body = folderListResponseSchema.parse(await response.json());
    assert.deepEqual(body.items.map((item) => item.slug).sort(), [
      'mine-protected',
      'mine-public',
    ]);
  });

  test('mine は documents:read を持つ PAT で利用できる。持たない PAT は 403 になる。', async () => {
    const api = createApi();
    await createOwnedFolder(api, { slug: 'mine-public' });
    const readable = await api.issuePat('github:owner-a', ['documents:read']);
    const writeOnly = await api.issuePat('github:owner-a', ['documents:write']);
    const ok = await api.send('GET', '/api/folders?mine=true', undefined, {
      headers: bearer(readable),
    });
    assert.equal(ok.status, 200);
    assert.equal(
      folderListResponseSchema.parse(await ok.json()).items.length,
      1,
    );
    const denied = await api.send('GET', '/api/folders?mine=true', undefined, {
      headers: bearer(writeOnly),
    });
    assert.equal(denied.status, 403);
  });
});

describe('GET /api/folders/:slug', () => {
  test('正規の URL と別名のどちらでも、正規の URL のフォルダを返す。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: await sessionHeaders(OWNER) },
    );
    for (const slug of ['team-notes', 'old-name', 'OLD-NAME']) {
      const response = await api.send('GET', `/api/folders/${slug}`);
      assert.equal(response.status, 200);
      const body = folderResponseSchema.parse(await response.json());
      assert.equal(body.id, created.id);
      assert.equal(body.slug, 'team-notes');
      assert.deepEqual(body.aliases, ['old-name']);
    }
  });

  test('限定公開のフォルダも、URL を知っていれば取得できる。', async () => {
    const api = createApi();
    await createOwnedFolder(api, { visibility: 'unlisted' });
    const response = await api.send('GET', '/api/folders/team-notes');
    assert.equal(response.status, 200);
  });

  for (const slug of ['missing-folder', 'ab', 'a_b', 'x'.repeat(41)]) {
    test(`存在しない、または形式が不正な URL (${slug.slice(0, 12)}) は 404 を返す。`, async () => {
      const api = createApi();
      const response = await api.send('GET', `/api/folders/${slug}`);
      assert.equal(response.status, 404);
    });
  }

  test('保護のフォルダは、認証のない要求に名前と保護の状態だけを 401 で返す。', async () => {
    const api = createApi();
    await createOwnedFolder(api, {
      visibility: 'protected',
      passcode: 'abcd1234',
      description: '秘密の説明',
    });
    const response = await api.send('GET', '/api/folders/team-notes');
    assert.equal(response.status, 401);
    assert.equal(
      response.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    const text = await response.text();
    assert.ok(!text.includes('秘密の説明'));
    assert.ok(!text.includes('owner-a'));
    const body = JSON.parse(text);
    assert.equal(body.folder.isProtected, true);
    assert.equal(body.folder.title, '資料');
  });

  test('保護のフォルダを、管理用トークン、所有者のセッション、documents:read を持つ所有者の PAT で取得できる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const readPat = await api.issuePat('github:owner-a', ['documents:read']);
    for (const headers of [
      bearer(created.editToken),
      await sessionHeaders(OWNER),
      bearer(readPat),
    ]) {
      const response = await api.send(
        'GET',
        '/api/folders/team-notes',
        undefined,
        {
          headers,
        },
      );
      assert.equal(response.status, 200);
      assert.equal(
        response.headers.get('Cache-Control'),
        'private, no-cache, no-store',
      );
    }
  });

  test('保護のフォルダを、他人のセッションと別のフォルダの管理用トークンでは取得できない。', async () => {
    const api = createApi();
    await createOwnedFolder(api, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const other = await createOwnedFolder(api, { slug: 'other-folder' });
    for (const headers of [
      await sessionHeaders(STRANGER),
      bearer(other.editToken),
      bearer(generateCapabilityToken('edit')),
    ]) {
      const response = await api.send(
        'GET',
        '/api/folders/team-notes',
        undefined,
        {
          headers,
        },
      );
      assert.equal(response.status, 401);
    }
  });

  test('認証ヘッダーのある要求は、共有キャッシュに保存させない。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const response = await api.send(
      'GET',
      '/api/folders/team-notes',
      undefined,
      {
        headers: bearer(generateCapabilityToken('edit')),
      },
    );
    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
  });
});

describe('GET /api/folders/:slug/resolve', () => {
  test('別名から正規の URL を返す。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: await sessionHeaders(OWNER) },
    );
    const alias = folderResolveResponseSchema.parse(
      await (await api.send('GET', '/api/folders/old-name/resolve')).json(),
    );
    assert.deepEqual(alias, {
      id: created.id,
      slug: 'team-notes',
      requestedSlug: 'old-name',
      isAlias: true,
    });
    const canonical = folderResolveResponseSchema.parse(
      await (await api.send('GET', '/api/folders/team-notes/resolve')).json(),
    );
    assert.equal(canonical.isAlias, false);
  });

  test('同じ IP からの解決は、上限を超えると 429 になる。', async () => {
    const api = createApi();
    const ip = '203.0.113.202';
    for (let i = 0; i < RATE_LIMIT_DOCUMENT_VIEW_LIMIT; i += 1) {
      const response = await api.send(
        'GET',
        '/api/folders/missing-folder/resolve',
        undefined,
        { ip },
      );
      assert.equal(response.status, 404);
    }
    const blocked = await api.send(
      'GET',
      '/api/folders/missing-folder/resolve',
      undefined,
      { ip },
    );
    assert.equal(blocked.status, 429);
  });

  test('保護のフォルダでも、内容を含めずに解決できる。存在しない URL は 404 を返す。', async () => {
    const api = createApi();
    await createOwnedFolder(api, {
      visibility: 'protected',
      passcode: 'abcd1234',
      description: '秘密の説明',
    });
    const response = await api.send('GET', '/api/folders/team-notes/resolve');
    assert.equal(response.status, 200);
    assert.ok(!(await response.text()).includes('秘密の説明'));
    const missing = await api.send(
      'GET',
      '/api/folders/missing-folder/resolve',
    );
    assert.equal(missing.status, 404);
  });
});

describe('PUT /api/folders/:slug', () => {
  test('認証のない要求は 401、権限のない要求は 403 になる。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const other = await createOwnedFolder(api, { slug: 'other-folder' });
    const anonymous = await api.send('PUT', '/api/folders/team-notes', {
      title: '改ざん',
    });
    assert.equal(anonymous.status, 401);
    const cases: Array<Record<string, string>> = [
      await sessionHeaders(STRANGER),
      bearer(other.editToken),
      bearer(generateCapabilityToken('edit')),
      bearer(generateCapabilityToken('modify')),
      bearer(await api.issuePat('github:stranger', ['documents:write'])),
      bearer(await api.issuePat('github:owner-a', ['documents:read'])),
    ];
    for (const headers of cases) {
      const response = await api.send(
        'PUT',
        '/api/folders/team-notes',
        { title: '改ざん' },
        { headers },
      );
      assert.equal(response.status, 403, JSON.stringify(headers));
    }
    const stored = api.sqlite
      .prepare('SELECT title FROM folders WHERE slug = ?')
      .get('team-notes');
    assert.equal(stored?.title, '資料');
  });

  test('同じ ID でも別のプロバイダの利用者は、フォルダを更新できない。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const sameIdOtherProvider = {
      provider: 'discord',
      providerUserId: OWNER.providerUserId,
    } as const;
    const pat = await api.issuePat(`discord:${OWNER.providerUserId}`, [
      'documents:write',
    ]);
    for (const headers of [
      await sessionHeaders(sameIdOtherProvider),
      bearer(pat),
    ]) {
      const response = await api.send(
        'PUT',
        '/api/folders/team-notes',
        { title: '改ざん' },
        { headers },
      );
      assert.equal(response.status, 403);
    }
  });

  test('管理用トークンが一致しなくても、所有者のセッションがあれば更新に成功。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const other = await createOwnedFolder(api, { slug: 'other-folder' });
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { title: 'セッションで更新' },
      {
        headers: {
          ...bearer(other.editToken),
          ...(await sessionHeaders(OWNER)),
        },
      },
    );
    assert.equal(response.status, 200);
  });

  test('不正な形式のトークンは 401 になる。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { title: '改ざん' },
      { headers: bearer('not-a-token') },
    );
    assert.equal(response.status, 401);
  });

  test('管理用トークン、所有者のセッション、所有者の PAT での更新に成功。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const pat = await api.issuePat('github:owner-a', ['documents:write']);
    const cases: Array<[Record<string, string>, string]> = [
      [bearer(created.editToken), '管理用トークンで更新'],
      [await sessionHeaders(OWNER), 'セッションで更新'],
      [bearer(pat), 'PAT で更新'],
    ];
    for (const [headers, title] of cases) {
      const response = await api.send(
        'PUT',
        '/api/folders/team-notes',
        { title },
        { headers },
      );
      assert.equal(response.status, 200);
      const body = folderResponseSchema.parse(await response.json());
      assert.equal(body.title, title);
    }
  });

  test('投稿の受付、公開範囲、パスコードの更新に成功。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      {
        acceptSubmissions: true,
        visibility: 'protected',
        passcode: 'abcd1234',
      },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 200);
    const body = folderResponseSchema.parse(await response.json());
    assert.equal(body.acceptSubmissions, true);
    assert.equal(body.isProtected, true);
    assert.equal(body.effectiveVisibility, 'protected');
    assert.equal(body.parentId, null);
    assert.equal(body.depth, 0);
    const stored = api.sqlite
      .prepare('SELECT passcode_hash FROM folders WHERE slug = ?')
      .get('team-notes');
    assert.ok(stored?.passcode_hash);
  });

  test('タグの上限を下げ、null で既定に戻せる。上限を超える値と負の値は 400 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const send = (body: unknown) =>
      api.send('PUT', '/api/folders/team-notes', body, {
        headers: bearer(created.editToken),
      });

    const lowered = await send({ tagLimit: 50 });
    assert.equal(lowered.status, 200);
    assert.equal(folderResponseSchema.parse(await lowered.json()).tagLimit, 50);
    const stored = api.sqlite
      .prepare('SELECT tag_limit FROM folders WHERE slug = ?')
      .get('team-notes');
    assert.equal(stored?.tag_limit, 50);

    const reset = await send({ tagLimit: null });
    assert.equal(reset.status, 200);
    assert.equal(folderResponseSchema.parse(await reset.json()).tagLimit, null);

    for (const tagLimit of [MAX_TAGS_PER_FOLDER + 1, -1, 1.5, '10']) {
      const rejected = await send({ tagLimit });
      assert.equal(rejected.status, 400, String(tagLimit));
    }
  });

  test('保護にするパスコードが無い更新は 400 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { visibility: 'protected' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 400);
  });

  test('空の更新と不正な値の更新は 400 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    for (const body of [{}, { slug: 'admin' }, { title: '' }]) {
      const response = await api.send('PUT', '/api/folders/team-notes', body, {
        headers: bearer(created.editToken),
      });
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    const broken = await api.send('PUT', '/api/folders/team-notes', undefined, {
      headers: bearer(created.editToken),
      rawBody: '{broken',
    });
    assert.equal(broken.status, 400);
  });

  test('URL の変更で、古い URL が別名として残る。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { slug: 'New-Name' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 200);
    const body = folderResponseSchema.parse(await response.json());
    assert.equal(body.slug, 'new-name');
    assert.deepEqual(body.aliases, ['team-notes']);
    const viaOld = folderResponseSchema.parse(
      await (await api.send('GET', '/api/folders/team-notes')).json(),
    );
    assert.equal(viaOld.slug, 'new-name');
  });

  test('別名の URL からも更新できる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: bearer(created.editToken) },
    );
    const response = await api.send(
      'PUT',
      '/api/folders/old-name',
      { title: '別名から更新' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 200);
  });

  test('他のフォルダの URL への変更は 409 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await createOwnedFolder(api, { slug: 'other-folder' });
    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { slug: 'other-folder' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 409);
  });

  test('匿名で作成したフォルダは、管理用トークンで slug を変更できない。他の項目は更新できる。', async () => {
    const api = createApi();
    const created = await createOwnedAnonymousFolder(api);
    const headers = bearer(created.editToken);
    const renamed = await api.send(
      'PUT',
      `/api/folders/${created.slug}`,
      { slug: 'official-news' },
      { headers },
    );
    assert.equal(renamed.status, 403);
    const titled = await api.send(
      'PUT',
      `/api/folders/${created.slug}`,
      { title: '更新後の名前' },
      { headers },
    );
    assert.equal(titled.status, 200);
    const stored = api.sqlite
      .prepare('SELECT slug FROM folders WHERE id = ?')
      .get(created.id);
    assert.equal(stored?.slug, created.slug);
  });

  test('匿名で作成したフォルダに、現在と同じ slug を含む更新は成功。', async () => {
    const api = createApi();
    const created = await createOwnedAnonymousFolder(api);
    const response = await api.send(
      'PUT',
      `/api/folders/${created.slug}`,
      { slug: created.slug, title: '全項目を送る更新' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 200);
  });

  test('存在しないフォルダの更新は 404 になる。', async () => {
    const api = createApi();
    const response = await api.send(
      'PUT',
      '/api/folders/missing-folder',
      { title: '資料' },
      { headers: bearer(generateCapabilityToken('edit')) },
    );
    assert.equal(response.status, 404);
  });
});

describe('DELETE /api/folders/:slug', () => {
  test('管理用トークンでの削除に成功。別名も消える。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: bearer(created.editToken) },
    );
    const response = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      {
        headers: bearer(created.editToken),
      },
    );
    assert.equal(response.status, 200);
    const body = folderDeleteResponseSchema.parse(await response.json());
    assert.equal(body.id, created.id);
    assert.equal((await api.send('GET', '/api/folders/old-name')).status, 404);
  });

  test('子フォルダが残るフォルダの削除は、409 で失敗し、子フォルダが理由と分かる。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api);
    api.sqlite
      .prepare(
        `INSERT INTO folders
           (id, slug, title, parent_id, path, depth, effective_visibility, owner_user_id, owner_provider)
         VALUES ('child-1', 'child-one', '子', ?, ?, 1, 'public', 'owner-a', 'github')`,
      )
      .run(parent.id, `/${parent.id}/child-1/`);
    const response = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      { headers: bearer(parent.editToken) },
    );
    assert.equal(response.status, 409);
    const body = (await response.json()) as { error: { message: string } };
    assert.match(body.error.message, /子フォルダ/);
    assert.equal(
      (await api.send('GET', '/api/folders/team-notes')).status,
      200,
    );
  });

  test('権限のない要求の削除に失敗。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const anonymous = await api.send('DELETE', '/api/folders/team-notes');
    assert.equal(anonymous.status, 401);
    const stranger = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      {
        headers: await sessionHeaders(STRANGER),
      },
    );
    assert.equal(stranger.status, 403);
    assert.equal(
      (await api.send('GET', '/api/folders/team-notes')).status,
      200,
    );
  });

  test('PAT での削除には documents:delete が要る。', async () => {
    const api = createApi();
    await createOwnedFolder(api);
    const writeOnly = await api.issuePat('github:owner-a', ['documents:write']);
    const denied = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      {
        headers: bearer(writeOnly),
      },
    );
    assert.equal(denied.status, 403);
    const allowed = await api.issuePat('github:owner-a', ['documents:delete']);
    const ok = await api.send('DELETE', '/api/folders/team-notes', undefined, {
      headers: bearer(allowed),
    });
    assert.equal(ok.status, 200);
  });

  test('文書が残るフォルダの削除は 409 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    api.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, folder_id)
         VALUES ('abcdefghijkl', '題名', 'exp-7d/a.md', ?)`,
      )
      .run(created.id);
    const response = await api.send(
      'DELETE',
      '/api/folders/team-notes',
      undefined,
      {
        headers: bearer(created.editToken),
      },
    );
    assert.equal(response.status, 409);
    assert.equal(
      (await api.send('GET', '/api/folders/team-notes')).status,
      200,
    );
  });
});

describe('別名の API', () => {
  test('別名の追加と削除に成功。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const headers = bearer(created.editToken);
    const added = await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'Old-Name' },
      { headers },
    );
    assert.equal(added.status, 201);
    assert.deepEqual(folderResponseSchema.parse(await added.json()).aliases, [
      'old-name',
    ]);
    const removed = await api.send(
      'DELETE',
      '/api/folders/team-notes/aliases/old-name',
      undefined,
      { headers },
    );
    assert.equal(removed.status, 200);
    assert.deepEqual(
      folderResponseSchema.parse(await removed.json()).aliases,
      [],
    );
  });

  test('存在しない別名の削除は 404 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const response = await api.send(
      'DELETE',
      '/api/folders/team-notes/aliases/missing-alias',
      undefined,
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 404);
  });

  for (const [name, body] of [
    ['予約語', { alias: 'admin' }],
    ['短すぎる別名', { alias: 'ab' }],
    ['別名が無い', {}],
  ]) {
    test(`${name}の別名の追加は 400 になる。`, async () => {
      const api = createApi();
      const created = await createOwnedFolder(api);
      const response = await api.send(
        'POST',
        '/api/folders/team-notes/aliases',
        body,
        {
          headers: bearer(created.editToken),
        },
      );
      assert.equal(response.status, 400);
    });
  }

  test('他のフォルダの URL や別名と同じ別名の追加は 409 になる。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    const other = await createOwnedFolder(api, { slug: 'other-folder' });
    await api.send(
      'POST',
      '/api/folders/other-folder/aliases',
      { alias: 'taken-alias' },
      { headers: bearer(other.editToken) },
    );
    for (const alias of ['other-folder', 'taken-alias', 'team-notes']) {
      const response = await api.send(
        'POST',
        '/api/folders/team-notes/aliases',
        { alias },
        { headers: bearer(created.editToken) },
      );
      assert.equal(response.status, 409, alias);
    }
  });

  test('匿名で作成したフォルダへの別名の追加に失敗。', async () => {
    const api = createApi();
    const created = await createOwnedAnonymousFolder(api);
    const response = await api.send(
      'POST',
      `/api/folders/${created.slug}/aliases`,
      { alias: 'official-news' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(response.status, 403);
    const count = api.sqlite
      .prepare('SELECT COUNT(*) AS count FROM folder_aliases')
      .get();
    assert.equal(count?.count, 0);
  });

  test('権限のない要求の別名の追加と削除に失敗。', async () => {
    const api = createApi();
    const created = await createOwnedFolder(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: bearer(created.editToken) },
    );
    const strangerHeaders = await sessionHeaders(STRANGER);
    const add = await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'new-alias' },
      { headers: strangerHeaders },
    );
    assert.equal(add.status, 403);
    const remove = await api.send(
      'DELETE',
      '/api/folders/team-notes/aliases/old-name',
      undefined,
      { headers: strangerHeaders },
    );
    assert.equal(remove.status, 403);
    const stored = folderResponseSchema.parse(
      await (await api.send('GET', '/api/folders/team-notes')).json(),
    );
    assert.deepEqual(stored.aliases, ['old-name']);
  });
});

describe('POST /api/folders/:slug/verify-passcode', () => {
  /** 保護のフォルダを作る。 */
  const createProtected = (api: ReturnType<typeof createApi>) =>
    createOwnedFolder(api, { visibility: 'protected', passcode: 'abcd1234' });

  /** パスコードを照合する。 */
  const verify = (
    api: ReturnType<typeof createApi>,
    passcode: unknown,
    options: SendOptions = {},
    slug = 'team-notes',
  ) =>
    api.send(
      'POST',
      `/api/folders/${slug}/verify-passcode`,
      { passcode },
      options,
    );

  test('正しいパスコードの照合に成功。Cookie と本文で閲覧トークンを返す。', async () => {
    const api = createApi();
    await createProtected(api);
    const response = await verify(api, 'abcd1234');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const body = (await response.json()) as { success: boolean; token: string };
    assert.equal(body.success, true);
    const setCookie = response.headers.get('Set-Cookie') ?? '';
    assert.match(setCookie, /^patto_doc_auth_folder_[^=]+=/);
    assert.match(setCookie, /HttpOnly/);
    assert.ok(setCookie.includes(encodeURIComponent(body.token)));
  });

  test('照合の応答は、閲覧認証の Cookie 名に使うフォルダ自身の ID を本文で返す。', async () => {
    const api = createApi();
    const created = await createProtected(api);
    const verified = await verify(api, 'abcd1234');
    const body = (await verified.json()) as { folderId?: string };
    assert.equal(body.folderId, created.id);
    assert.ok(
      (verified.headers.get('Set-Cookie') ?? '').startsWith(
        `patto_doc_auth_folder_${body.folderId}=`,
      ),
    );
  });

  test('照合済みの Cookie と Bearer のどちらでも、保護のフォルダを取得できる。', async () => {
    const api = createApi();
    await createProtected(api);
    const verified = await verify(api, 'abcd1234');
    const { token } = (await verified.json()) as { token: string };
    const cookie = (verified.headers.get('Set-Cookie') ?? '').split(';')[0];

    const viaCookie = await api.send(
      'GET',
      '/api/folders/team-notes',
      undefined,
      {
        headers: { Cookie: cookie },
      },
    );
    assert.equal(viaCookie.status, 200);
    assert.equal(
      viaCookie.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    const viaBearer = await api.send(
      'GET',
      '/api/folders/team-notes',
      undefined,
      { headers: bearer(token) },
    );
    assert.equal(viaBearer.status, 200);
  });

  test('別名の URL からも照合できる。', async () => {
    const api = createApi();
    const created = await createProtected(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: bearer(created.editToken) },
    );
    const response = await verify(api, 'abcd1234', {}, 'old-name');
    assert.equal(response.status, 200);
  });

  test('誤ったパスコードは 401。閲覧トークンを発行しない。', async () => {
    const api = createApi();
    await createProtected(api);
    const response = await verify(api, 'wrong-pass');
    assert.equal(response.status, 401);
    assert.equal(response.headers.get('Set-Cookie'), null);
  });

  test('保護でないフォルダは 400、存在しないフォルダは 404、パスコードが無い場合は 400 になる。', async () => {
    const api = createApi();
    await createOwnedFolder(api, { slug: 'public-folder' });
    await createProtected(api);
    assert.equal(
      (await verify(api, 'abcd1234', {}, 'public-folder')).status,
      400,
    );
    assert.equal(
      (await verify(api, 'abcd1234', {}, 'missing-folder')).status,
      404,
    );
    assert.equal((await verify(api, '')).status, 400);
    const broken = await api.send(
      'POST',
      '/api/folders/team-notes/verify-passcode',
      undefined,
      { rawBody: '{broken' },
    );
    assert.equal(broken.status, 400);
  });

  test('文書用の閲覧トークンや、他のフォルダのトークンでは取得できない。', async () => {
    const api = createApi();
    const created = await createProtected(api);
    const other = await createOwnedFolder(api, {
      slug: 'other-folder',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const hashOf = (id: string) =>
      (
        api.sqlite
          .prepare('SELECT passcode_hash AS hash FROM folders WHERE id = ?')
          .get(id) as { hash: string }
      ).hash;
    const secret = resolveViewTokenSecret({ JWT_SECRET }, hashOf(created.id));
    const forged = await Promise.all([
      createViewToken(created.id, secret),
      createViewToken(`folder:${other.id}`, secret),
    ]);
    for (const { token } of forged) {
      const response = await api.send(
        'GET',
        '/api/folders/team-notes',
        undefined,
        { headers: bearer(token) },
      );
      assert.equal(response.status, 401);
    }
    const valid = await createViewToken(`folder:${created.id}`, secret);
    const accepted = await api.send(
      'GET',
      '/api/folders/team-notes',
      undefined,
      {
        headers: bearer(valid.token),
      },
    );
    assert.equal(accepted.status, 200);
  });

  test('パスコードを変更すると、発行済みの閲覧トークンは無効になる。', async () => {
    const api = createApi();
    const created = await createProtected(api);
    const verified = await verify(api, 'abcd1234');
    const { token } = (await verified.json()) as { token: string };
    const changed = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { passcode: 'new-pass-5678' },
      { headers: bearer(created.editToken) },
    );
    assert.equal(changed.status, 200);
    const response = await api.send(
      'GET',
      '/api/folders/team-notes',
      undefined,
      {
        headers: bearer(token),
      },
    );
    assert.equal(response.status, 401);
  });

  test('同じ IP と URL からの照合は、上限を超えると 429 になる。', async () => {
    const api = createApi();
    await createProtected(api);
    const ip = '203.0.113.203';
    for (let i = 0; i < RATE_LIMIT_VERIFY_PASSCODE_LIMIT; i += 1) {
      assert.equal((await verify(api, 'wrong-pass', { ip })).status, 401);
    }
    assert.equal((await verify(api, 'abcd1234', { ip })).status, 429);
  });

  test('slug の表記や別名を変えても、照合の試行の枠は共有する。', async () => {
    const api = createApi();
    const created = await createProtected(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: bearer(created.editToken) },
    );
    const ip = '203.0.113.204';
    for (let i = 0; i < RATE_LIMIT_VERIFY_PASSCODE_LIMIT; i += 1) {
      assert.equal((await verify(api, 'wrong-pass', { ip })).status, 401);
    }
    for (const slug of [
      'team-notes%20',
      '%20TEAM-notes',
      '%09team-notes',
      'old-name',
    ]) {
      const response = await verify(api, 'abcd1234', { ip }, slug);
      assert.equal(response.status, 429, slug);
    }
  });

  test('期限切れの閲覧トークンと、閲覧トークンでの管理操作は拒否する。', async () => {
    const api = createApi();
    const created = await createProtected(api);
    const hash = (
      api.sqlite
        .prepare('SELECT passcode_hash AS hash FROM folders WHERE id = ?')
        .get(created.id) as { hash: string }
    ).hash;
    const secret = resolveViewTokenSecret({ JWT_SECRET }, hash);
    const expired = await createViewToken(`folder:${created.id}`, secret, -60);
    const valid = await createViewToken(`folder:${created.id}`, secret);
    const expiredResponse = await api.send(
      'GET',
      '/api/folders/team-notes',
      undefined,
      { headers: bearer(expired.token) },
    );
    assert.equal(expiredResponse.status, 401);
    for (const [method, path, body] of [
      ['PUT', '/api/folders/team-notes', { title: '改ざん' }],
      ['DELETE', '/api/folders/team-notes', undefined],
      ['POST', '/api/folders/team-notes/aliases', { alias: 'new-alias' }],
    ] as const) {
      const response = await api.send(method, path, body, {
        headers: bearer(valid.token),
      });
      assert.equal(response.status, 401, `${method} ${path}`);
    }
  });

  test('別名の照合で得たトークンで取得できる。Cookie の属性は Secure、SameSite、Max-Age を含む。', async () => {
    const api = createApi();
    const created = await createProtected(api);
    await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'old-name' },
      { headers: bearer(created.editToken) },
    );
    const verified = await verify(api, 'abcd1234', {}, 'old-name');
    const setCookie = verified.headers.get('Set-Cookie') ?? '';
    assert.match(setCookie, /; Secure/);
    assert.match(setCookie, /SameSite=Lax/);
    assert.match(setCookie, /Max-Age=\d+/);
    const { token } = (await verified.json()) as { token: string };
    const response = await api.send('GET', '/api/folders/old-name', undefined, {
      headers: {
        Cookie: `patto_doc_auth_folder_${created.id}=%E0%A4%A`,
        ...bearer(token),
      },
    });
    assert.equal(response.status, 200);
  });
});

describe('階層のフォルダでの保護の継承', () => {
  /** 親のフォルダの下に、子フォルダを作る。 */
  const createChild = async (
    api: ReturnType<typeof createApi>,
    parentSlug: string,
    options: { slug: string; visibility?: 'public' | 'protected' },
  ) => {
    const parent = (await findFolderBySlug(api.db, parentSlug))?.folder;
    assert.ok(parent, '親のフォルダが見つかりません。');
    const visibility = options.visibility ?? 'public';
    const { folder } = await createFolder(api.db, {
      title: '子',
      slug: options.slug,
      visibility,
      passcode: visibility === 'protected' ? 'child-pass99' : undefined,
      acceptSubmissions: false,
      parent,
    });
    return folder;
  };

  /** パスコードを照合する。 */
  const verify = (
    api: ReturnType<typeof createApi>,
    slug: string,
    passcode: string,
  ) => api.send('POST', `/api/folders/${slug}/verify-passcode`, { passcode });

  /** 照合の応答から、Cookie の組を取り出す。 */
  const cookieOf = (response: Response) =>
    (response.headers.get('Set-Cookie') ?? '').split(';')[0];

  test('保護の親の下の公開の子は、パスコードが無いと 401。', async () => {
    const api = createApi();
    await createOwnedFolder(api, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await createChild(api, 'team-notes', { slug: 'child-a' });
    const response = await api.send('GET', '/api/folders/child-a');
    assert.equal(response.status, 401);
  });

  test('子の URL で親のパスコードを照合すると、親の閲覧認証が発行され、親と子の両方を開ける。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await createChild(api, 'team-notes', { slug: 'child-a' });
    const verified = await verify(api, 'child-a', 'abcd1234');
    assert.equal(verified.status, 200);
    const cookie = cookieOf(verified);
    assert.ok(cookie.startsWith(`patto_doc_auth_folder_${parent.id}=`));
    for (const slug of ['child-a', 'team-notes']) {
      const response = await api.send(
        'GET',
        `/api/folders/${slug}`,
        undefined,
        {
          headers: { Cookie: cookie },
        },
      );
      assert.equal(response.status, 200, slug);
    }
  });

  test('子の URL での照合の応答は、閲覧認証の Cookie 名に使う、境界の親のフォルダ ID を本文で返す。', async () => {
    const api = createApi();
    const parent = await createOwnedFolder(api, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await createChild(api, 'team-notes', { slug: 'child-a' });
    const verified = await verify(api, 'child-a', 'abcd1234');
    assert.equal(verified.status, 200);
    const body = (await verified.json()) as { folderId?: string };
    assert.equal(body.folderId, parent.id);
  });

  test('子が自分のパスコードを持つ場合、親のパスコードでは子を開けず、子のパスコードでは親を開けない。', async () => {
    const api = createApi();
    await createOwnedFolder(api, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const child = await createChild(api, 'team-notes', {
      slug: 'child-b',
      visibility: 'protected',
    });
    assert.equal((await verify(api, 'child-b', 'abcd1234')).status, 401);

    const parentVerified = await verify(api, 'team-notes', 'abcd1234');
    const parentCookie = cookieOf(parentVerified);
    const withParentCookie = await api.send(
      'GET',
      '/api/folders/child-b',
      undefined,
      { headers: { Cookie: parentCookie } },
    );
    assert.equal(withParentCookie.status, 401);

    const childVerified = await verify(api, 'child-b', 'child-pass99');
    assert.equal(childVerified.status, 200);
    const childCookie = cookieOf(childVerified);
    assert.ok(childCookie.startsWith(`patto_doc_auth_folder_${child.id}=`));
    const childOpen = await api.send('GET', '/api/folders/child-b', undefined, {
      headers: { Cookie: childCookie },
    });
    assert.equal(childOpen.status, 200);
    const parentOpen = await api.send(
      'GET',
      '/api/folders/team-notes',
      undefined,
      { headers: { Cookie: childCookie } },
    );
    assert.equal(parentOpen.status, 401);
  });

  test('保護を継承しない子の照合は、400。', async () => {
    const api = createApi();
    await createOwnedFolder(api, { visibility: 'public' });
    await createChild(api, 'team-notes', { slug: 'child-c' });
    assert.equal((await verify(api, 'child-c', 'abcd1234')).status, 400);
  });

  test('保護の親の下の子は、公開の一覧に出ない。', async () => {
    const api = createApi();
    await createOwnedFolder(api, { slug: 'open-folder' });
    await createOwnedFolder(api, {
      slug: 'locked-folder',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await createChild(api, 'open-folder', { slug: 'child-open' });
    await createChild(api, 'locked-folder', { slug: 'child-locked' });
    const response = await api.send('GET', '/api/folders');
    const body = folderListResponseSchema.parse(await response.json());
    const slugs = body.items.map((item) => item.slug).sort();
    assert.deepEqual(slugs, ['child-open', 'open-folder']);
  });

  test('パスコードの照合の試行回数は、同じ境界の子孫で共有する。', async () => {
    const api = createApi();
    await createOwnedFolder(api, {
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await createChild(api, 'team-notes', { slug: 'child-a' });
    await createChild(api, 'team-notes', { slug: 'child-d' });
    const ip = '203.0.113.7';
    const slugs = ['team-notes', 'child-a', 'child-d'];
    for (
      let attempt = 0;
      attempt < RATE_LIMIT_VERIFY_PASSCODE_LIMIT;
      attempt += 1
    ) {
      await api.send(
        'POST',
        `/api/folders/${slugs[attempt % slugs.length]}/verify-passcode`,
        { passcode: 'wrong-pass' },
        { ip },
      );
    }
    const blocked = await api.send(
      'POST',
      '/api/folders/child-d/verify-passcode',
      { passcode: 'abcd1234' },
      { ip },
    );
    assert.equal(blocked.status, 429);
  });
});

describe('POST /api/folders/:slug/move', () => {
  /** 親の下に子フォルダを作って、応答の本文を返す。 */
  const createChildOf = async (
    api: ReturnType<typeof createApi>,
    parentId: string,
    body: Record<string, unknown>,
  ) => {
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', ...body, parentId },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 201);
    return folderCreateResponseSchema.parse(await response.json());
  };

  /** 所有者のセッションで、フォルダを移動する。 */
  const move = async (
    api: ReturnType<typeof createApi>,
    slug: string,
    body: unknown,
    headers?: Record<string, string>,
  ) =>
    api.send('POST', `/api/folders/${slug}/move`, body, {
      headers: headers ?? (await sessionHeaders(OWNER)),
    });

  test('子フォルダへの更新に成功。公開範囲を変えると、子孫の継承の結果が変わる。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, { slug: 'root-one' });
    const a = await createChildOf(api, root.id, { slug: 'child-a' });
    const b = await createChildOf(api, a.id, { slug: 'child-b' });
    const renamed = await api.send(
      'PUT',
      '/api/folders/child-a',
      { title: '名前の変更' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(renamed.status, 200);
    const locked = await api.send(
      'PUT',
      '/api/folders/child-a',
      { visibility: 'protected', passcode: 'abcd1234' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(locked.status, 200);
    const stored = api.sqlite
      .prepare(
        'SELECT effective_visibility, access_root_id FROM folders WHERE id = ?',
      )
      .get(b.id);
    assert.equal(stored?.effective_visibility, 'protected');
    assert.equal(stored?.access_root_id, a.id);
  });

  test('移動先の祖先のタグの種類の上限を超える移動に 409 を返し、何も変えない。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    const r2 = await createOwnedFolder(api, { slug: 'root-two' });
    const a = await createChildOf(api, r1.id, { slug: 'child-a' });
    api.sqlite
      .prepare('UPDATE folders SET tag_limit = 1 WHERE id = ?')
      .run(r2.id);
    for (const [documentId, folderId, tag] of [
      ['doc-resident', r2.id, 'alpha'],
      ['doc-moving', a.id, 'beta'],
    ]) {
      api.sqlite
        .prepare(
          'INSERT INTO documents (id, title, content_r2_key, folder_id) VALUES (?, ?, ?, ?)',
        )
        .run(documentId, '題名', `key-${documentId}`, folderId);
      api.sqlite
        .prepare(
          `INSERT INTO document_tags (document_id, tag, doc_created_at)
           SELECT ?, ?, created_at FROM documents WHERE id = ?`,
        )
        .run(documentId, tag, documentId);
    }

    const rejected = await move(api, 'child-a', { parentId: r2.id });
    assert.equal(rejected.status, 409);
    const stored = api.sqlite
      .prepare('SELECT parent_id FROM folders WHERE id = ?')
      .get(a.id);
    assert.equal(stored?.parent_id, r1.id);

    api.sqlite
      .prepare('UPDATE folders SET tag_limit = 2 WHERE id = ?')
      .run(r2.id);
    assert.equal((await move(api, 'child-a', { parentId: r2.id })).status, 200);
  });

  test('別の親の下への移動に成功。親、深さ、子孫の経路が変わる。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    const r2 = await createOwnedFolder(api, { slug: 'root-two' });
    const a = await createChildOf(api, r1.id, { slug: 'child-a' });
    const b = await createChildOf(api, a.id, { slug: 'child-b' });
    const response = await move(api, 'child-a', { parentId: r2.id });
    assert.equal(response.status, 200);
    const body = folderResponseSchema.parse(await response.json());
    assert.equal(body.parentId, r2.id);
    assert.equal(body.depth, 1);
    const stored = api.sqlite
      .prepare('SELECT path, depth FROM folders WHERE id = ?')
      .get(b.id);
    assert.equal(stored?.path, `/${r2.id}/${a.id}/${b.id}/`);
    assert.equal(stored?.depth, 2);
  });

  test('parentId に null を指定すると、最上位へ移る。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    await createChildOf(api, r1.id, { slug: 'child-a' });
    const response = await move(api, 'child-a', { parentId: null });
    assert.equal(response.status, 200);
    const body = folderResponseSchema.parse(await response.json());
    assert.equal(body.parentId, null);
    assert.equal(body.depth, 0);
  });

  test('所有者の PAT で、移動に成功。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    await createChildOf(api, r1.id, { slug: 'child-a' });
    const token = await api.issuePat('github:owner-a', ['documents:write']);
    const response = await move(
      api,
      'child-a',
      { parentId: null },
      bearer(token),
    );
    assert.equal(response.status, 200);
  });

  test('認証が無い要求は 401、管理用トークンだけの要求は 401、他の利用者は 403。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    const a = await createChildOf(api, r1.id, { slug: 'child-a' });
    const anonymous = await api.send('POST', '/api/folders/child-a/move', {
      parentId: null,
    });
    assert.equal(anonymous.status, 401);
    const withEditToken = await move(
      api,
      'child-a',
      { parentId: null },
      bearer(a.editToken),
    );
    assert.equal(withEditToken.status, 401);
    const stranger = await move(
      api,
      'child-a',
      { parentId: null },
      await sessionHeaders(STRANGER),
    );
    assert.equal(stranger.status, 403);
    const row = api.sqlite
      .prepare('SELECT parent_id FROM folders WHERE id = ?')
      .get(a.id);
    assert.equal(row?.parent_id, r1.id);
  });

  test('documents:write を持たない PAT では、移動に失敗。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    await createChildOf(api, r1.id, { slug: 'child-a' });
    const token = await api.issuePat('github:owner-a', ['documents:read']);
    const response = await move(
      api,
      'child-a',
      { parentId: null },
      bearer(token),
    );
    assert.equal(response.status, 403);
  });

  test('自分の子孫の下への移動は 400。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    const a = await createChildOf(api, r1.id, { slug: 'child-a' });
    const response = await move(api, 'root-one', { parentId: a.id });
    assert.equal(response.status, 400);
  });

  test('実効の公開範囲が緩む移動は、確認が無ければ 409。確認があれば成功。', async () => {
    const api = createApi();
    const locked = await createOwnedFolder(api, {
      slug: 'locked-one',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const a = await createChildOf(api, locked.id, { slug: 'child-a' });
    await createChildOf(api, a.id, { slug: 'child-b' });
    const refused = await move(api, 'child-a', { parentId: null });
    assert.equal(refused.status, 409);
    const refusedBody = (await refused.json()) as {
      requiresConfirm: boolean;
      loosenedCount: number;
    };
    assert.equal(refusedBody.requiresConfirm, true);
    assert.equal(refusedBody.loosenedCount, 2);
    const stillChild = api.sqlite
      .prepare('SELECT parent_id FROM folders WHERE id = ?')
      .get(a.id);
    assert.equal(stillChild?.parent_id, locked.id);

    const accepted = await move(api, 'child-a', {
      parentId: null,
      confirm: true,
    });
    assert.equal(accepted.status, 200);
    const body = folderResponseSchema.parse(await accepted.json());
    assert.equal(body.effectiveVisibility, 'public');
  });

  test('存在しないフォルダと親は 404、他の利用者のフォルダの下は 403、形式の誤りは 400。', async () => {
    const api = createApi();
    const r1 = await createOwnedFolder(api, { slug: 'root-one' });
    await createChildOf(api, r1.id, { slug: 'child-a' });
    const other = await api.send(
      'POST',
      '/api/folders',
      { title: '他人', slug: 'others-root' },
      { headers: await sessionHeaders(STRANGER) },
    );
    const otherFolder = folderCreateResponseSchema.parse(await other.json());
    assert.equal(
      (await move(api, 'missing-folder', { parentId: null })).status,
      404,
    );
    assert.equal(
      (await move(api, 'child-a', { parentId: 'missing-parent' })).status,
      404,
    );
    assert.equal(
      (await move(api, 'child-a', { parentId: otherFolder.id })).status,
      403,
    );
    assert.equal((await move(api, 'child-a', {})).status, 400);
    const broken = await api.send(
      'POST',
      '/api/folders/child-a/move',
      undefined,
      {
        headers: await sessionHeaders(OWNER),
        rawBody: '{',
      },
    );
    assert.equal(broken.status, 400);
  });

  test('匿名で作ったフォルダは、移動できない。', async () => {
    const api = createApi();
    const anonymous = await createOwnedAnonymousFolder(api);
    await createOwnedFolder(api, { slug: 'root-one' });
    const response = await move(api, anonymous.slug, { parentId: null });
    assert.equal(response.status, 403);
  });
});

describe('GET /api/folders/:slug の祖先と子フォルダ', () => {
  /** 親の下に子フォルダを作る。 */
  const createChildOf = async (
    api: ReturnType<typeof createApi>,
    parentId: string,
    body: Record<string, unknown>,
  ) => {
    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '子', ...body, parentId },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(response.status, 201);
    return folderCreateResponseSchema.parse(await response.json());
  };

  /** フォルダを取得して、応答の本文を検証して返す。 */
  const fetchDetail = async (
    api: ReturnType<typeof createApi>,
    slug: string,
    headers?: Record<string, string>,
  ) => {
    const response = await api.send('GET', `/api/folders/${slug}`, undefined, {
      headers,
    });
    assert.equal(response.status, 200, slug);
    return {
      response,
      body: folderDetailResponseSchema.parse(await response.json()),
    };
  };

  test('自分の文書の件数を返す。子孫の文書、期限切れ、削除済み、停止の文書は数えない。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, { slug: 'root-count' });
    const child = await createChildOf(api, root.id, { slug: 'child-count' });
    const insert = api.sqlite.prepare(
      'INSERT INTO documents (id, title, content_r2_key, folder_id, status, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insert.run('docaaaaaaaa1', '一', 'k1', root.id, 'published', null);
    insert.run(
      'docaaaaaaaa2',
      '二',
      'k2',
      root.id,
      'published',
      '2999-01-01T00:00:00.000Z',
    );
    insert.run(
      'docaaaaaaaa3',
      '期限切れ',
      'k3',
      root.id,
      'published',
      '2000-01-01T00:00:00.000Z',
    );
    insert.run('docaaaaaaaa4', '削除', 'k4', root.id, 'deleted', null);
    insert.run('docaaaaaaaa5', '子の文書', 'k5', child.id, 'published', null);
    insert.run('docaaaaaaaa6', '停止', 'k6', root.id, 'suspended', null);
    const rootDetail = await fetchDetail(api, 'root-count');
    assert.equal(rootDetail.body.documentCount, 2);
    assert.equal(rootDetail.body.children[0].documentCount, 1);
    const childDetail = await fetchDetail(api, 'child-count');
    assert.equal(childDetail.body.documentCount, 1);
  });

  test('限定公開と保護の文書は、所有者以外には数えない。所有者には数える。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, { slug: 'root-hidden' });
    const child = await createChildOf(api, root.id, { slug: 'child-hidden' });
    const insert = api.sqlite.prepare(
      'INSERT INTO documents (id, title, content_r2_key, folder_id, visibility) VALUES (?, ?, ?, ?, ?)',
    );
    insert.run('docbbbbbbbb1', '公開', 'k1', root.id, 'public');
    insert.run('docbbbbbbbb2', '限定', 'k2', root.id, 'unlisted');
    insert.run('docbbbbbbbb3', '保護', 'k3', root.id, 'protected');
    insert.run('docbbbbbbbb4', '子の限定', 'k4', child.id, 'unlisted');
    const anonymous = await fetchDetail(api, 'root-hidden');
    assert.equal(anonymous.body.documentCount, 1);
    assert.equal(anonymous.body.children[0].documentCount, 0);
    const owner = await fetchDetail(
      api,
      'root-hidden',
      await sessionHeaders(OWNER),
    );
    assert.equal(owner.body.documentCount, 3);
    assert.equal(owner.body.children[0].documentCount, 1);
    // 管理用トークンの保持者には、文書の一覧と同じく、自分のフォルダの文書を公開範囲によらず数える。
    const tokenHolder = await fetchDetail(
      api,
      'root-hidden',
      bearer(root.editToken),
    );
    assert.equal(tokenHolder.body.documentCount, 3);
    assert.equal(tokenHolder.body.children[0].documentCount, 0);
    const listing = folderListResponseSchema.parse(
      await (await api.send('GET', '/api/folders')).json(),
    );
    assert.equal(
      listing.items.find((item) => item.slug === 'root-hidden')?.documentCount,
      1,
    );
  });

  test('祖先を最上位から親の順に、子フォルダを名前の順に返す。共有キャッシュに載せられる。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, { slug: 'root-one' });
    const mid = await createChildOf(api, root.id, {
      slug: 'mid-one',
      title: 'b 中間',
    });
    await createChildOf(api, root.id, { slug: 'mid-two', title: 'a 中間' });
    await createChildOf(api, mid.id, { slug: 'leaf-one' });
    const rootDetail = await fetchDetail(api, 'root-one');
    assert.deepEqual(rootDetail.body.ancestors, []);
    assert.deepEqual(
      rootDetail.body.children.map((child) => child.slug),
      ['mid-two', 'mid-one'],
    );
    assert.equal(rootDetail.body.children[1].childCount, 1);
    assert.match(
      rootDetail.response.headers.get('Cache-Control') ?? '',
      /public/,
    );

    const leafDetail = await fetchDetail(api, 'leaf-one');
    assert.deepEqual(
      leafDetail.body.ancestors.map((ancestor) => ancestor.slug),
      ['root-one', 'mid-one'],
    );
  });

  test('管理者以外には、限定公開と保護の子を見せない。管理者には見せ、共有キャッシュに載せない。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, { slug: 'root-one' });
    await createChildOf(api, root.id, { slug: 'open-child' });
    await createChildOf(api, root.id, {
      slug: 'hidden-child',
      visibility: 'unlisted',
    });
    await createChildOf(api, root.id, {
      slug: 'locked-child',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const viewer = await fetchDetail(api, 'root-one');
    assert.deepEqual(
      viewer.body.children.map((child) => child.slug),
      ['open-child'],
    );
    const admin = await fetchDetail(
      api,
      'root-one',
      await sessionHeaders(OWNER),
    );
    assert.deepEqual(admin.body.children.map((child) => child.slug).sort(), [
      'hidden-child',
      'locked-child',
      'open-child',
    ]);
    assert.match(admin.response.headers.get('Cache-Control') ?? '', /private/);
  });

  test('限定公開の祖先は、管理者以外のパンくずに含めない。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, {
      slug: 'root-one',
      visibility: 'unlisted',
    });
    await createChildOf(api, root.id, { slug: 'leaf-one' });
    const viewer = await fetchDetail(api, 'leaf-one');
    assert.deepEqual(viewer.body.ancestors, []);
    const admin = await fetchDetail(
      api,
      'leaf-one',
      await sessionHeaders(OWNER),
    );
    assert.deepEqual(
      admin.body.ancestors.map((ancestor) => ancestor.slug),
      ['root-one'],
    );
  });

  test('保護の親を開いた閲覧者には、同じ境界の子と祖先を見せ、別のパスコードの子は見せない。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, {
      slug: 'root-one',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await createChildOf(api, root.id, { slug: 'inherited-child' });
    await createChildOf(api, root.id, {
      slug: 'locked-child',
      visibility: 'protected',
      passcode: 'child-pass99',
    });
    const verified = await api.send(
      'POST',
      '/api/folders/root-one/verify-passcode',
      { passcode: 'abcd1234' },
    );
    const cookie = (verified.headers.get('Set-Cookie') ?? '').split(';')[0];
    const rootDetail = await fetchDetail(api, 'root-one', { Cookie: cookie });
    assert.deepEqual(
      rootDetail.body.children.map((child) => child.slug),
      ['inherited-child'],
    );
    const childDetail = await fetchDetail(api, 'inherited-child', {
      Cookie: cookie,
    });
    assert.deepEqual(
      childDetail.body.ancestors.map((ancestor) => ancestor.slug),
      ['root-one'],
    );
  });

  test('所有者は、パスコードの閲覧 Cookie を持っていても、すべての子と祖先を見られる。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, {
      slug: 'root-one',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    await createChildOf(api, root.id, { slug: 'open-child' });
    await createChildOf(api, root.id, {
      slug: 'locked-child',
      visibility: 'protected',
      passcode: 'child-pass99',
    });
    const verified = await api.send(
      'POST',
      '/api/folders/root-one/verify-passcode',
      { passcode: 'abcd1234' },
    );
    const cookie = (verified.headers.get('Set-Cookie') ?? '').split(';')[0];
    const sessionCookie = (await sessionHeaders(OWNER)).Cookie;
    const owner = await fetchDetail(api, 'root-one', {
      Cookie: `${cookie}; ${sessionCookie}`,
    });
    assert.deepEqual(owner.body.children.map((child) => child.slug).sort(), [
      'locked-child',
      'open-child',
    ]);
    const viewer = await fetchDetail(api, 'root-one', { Cookie: cookie });
    assert.deepEqual(
      viewer.body.children.map((child) => child.slug),
      ['open-child'],
    );
  });

  test('管理用トークンの保持者には、閲覧者と同じ範囲の子と祖先を返し、所有者には全体を返す。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, {
      slug: 'root-one',
      visibility: 'unlisted',
    });
    const child = await createChildOf(api, root.id, { slug: 'leaf-one' });
    await createChildOf(api, child.id, { slug: 'grand-one' });
    const viaToken = await fetchDetail(
      api,
      'leaf-one',
      bearer(child.editToken),
    );
    assert.deepEqual(viaToken.body.ancestors, []);
    assert.deepEqual(viaToken.body.children, []);
    const viaOwner = await fetchDetail(
      api,
      'leaf-one',
      await sessionHeaders(OWNER),
    );
    assert.deepEqual(
      viaOwner.body.ancestors.map((ancestor) => ancestor.slug),
      ['root-one'],
    );
    assert.deepEqual(
      viaOwner.body.children.map((entry) => entry.slug),
      ['grand-one'],
    );
    const ownerPat = await api.issuePat('github:owner-a', ['documents:read']);
    const viaPat = await fetchDetail(api, 'leaf-one', bearer(ownerPat));
    assert.equal(viaPat.body.children.length, 1);
  });

  test('パスコードを通した閲覧者には、別の境界の祖先を見せない。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, {
      slug: 'root-one',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const mid = await createChildOf(api, root.id, {
      slug: 'mid-one',
      visibility: 'protected',
      passcode: 'child-pass99',
    });
    await createChildOf(api, mid.id, { slug: 'leaf-one' });
    const verified = await api.send(
      'POST',
      '/api/folders/leaf-one/verify-passcode',
      { passcode: 'child-pass99' },
    );
    assert.equal(verified.status, 200);
    const cookie = (verified.headers.get('Set-Cookie') ?? '').split(';')[0];
    const detail = await fetchDetail(api, 'leaf-one', { Cookie: cookie });
    assert.deepEqual(
      detail.body.ancestors.map((ancestor) => ancestor.slug),
      ['mid-one'],
    );
  });

  test('管理用トークンだけで開いた保護のフォルダには、同じ境界の祖先と子を見せない。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, {
      slug: 'root-one',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
    const mid = await createChildOf(api, root.id, { slug: 'mid-one' });
    await createChildOf(api, mid.id, { slug: 'leaf-one' });
    const detail = await fetchDetail(api, 'mid-one', bearer(mid.editToken));
    assert.deepEqual(detail.body.ancestors, []);
    assert.deepEqual(detail.body.children, []);
  });

  test('所有者のセッションと管理用トークンを併せて送ると、所有者として扱う。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, { slug: 'root-one' });
    const child = await createChildOf(api, root.id, {
      slug: 'hidden-child',
      visibility: 'unlisted',
    });
    const detail = await fetchDetail(api, 'root-one', {
      ...(await sessionHeaders(OWNER)),
      Authorization: `Bearer ${root.editToken}`,
    });
    assert.deepEqual(
      detail.body.children.map((entry) => entry.slug),
      ['hidden-child'],
    );
    assert.equal(child.slug, 'hidden-child');
  });
});

describe('POST /api/folders/:slug/tags/remove', () => {
  /** 親、子、別のフォルダのそれぞれに、同じタグを持つ文書を置く。 */
  const seed = async (api: ReturnType<typeof createApi>) => {
    const parent = await createOwnedFolder(api, { slug: 'root-one' });
    const child = await api.send(
      'POST',
      '/api/folders',
      { title: '子', slug: 'child-a', parentId: parent.id },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(child.status, 201);
    const childId = folderCreateResponseSchema.parse(await child.json()).id;
    const grandchild = await api.send(
      'POST',
      '/api/folders',
      { title: '孫', slug: 'grand-a', parentId: childId },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(grandchild.status, 201);
    const grandchildId = folderCreateResponseSchema.parse(
      await grandchild.json(),
    ).id;
    const other = await createOwnedFolder(api, { slug: 'root-two' });
    const place = (
      documentId: string,
      folderId: string | null,
      tags: string[],
    ) => {
      api.sqlite
        .prepare(
          'INSERT INTO documents (id, title, content_r2_key, folder_id) VALUES (?, ?, ?, ?)',
        )
        .run(documentId, '題名', `key-${documentId}`, folderId);
      for (const tag of tags) {
        api.sqlite
          .prepare(
            `INSERT INTO document_tags (document_id, tag, doc_created_at)
             SELECT ?, ?, created_at FROM documents WHERE id = ?`,
          )
          .run(documentId, tag, documentId);
      }
    };
    place('doc-parent', parent.id, ['draft', 'keep']);
    place('doc-child', childId, ['draft']);
    place('doc-grand', grandchildId, ['draft']);
    place('doc-other', other.id, ['draft']);
    place('doc-free', null, ['draft']);
    return { parent, other };
  };
  const tagsOf = (api: ReturnType<typeof createApi>, id: string) =>
    api.sqlite
      .prepare(
        'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
      )
      .all(id)
      .map((row) => String(row.tag));
  const remove = (
    api: ReturnType<typeof createApi>,
    slug: string,
    body: unknown,
    headers: Record<string, string>,
  ) => api.send('POST', `/api/folders/${slug}/tags/remove`, body, { headers });

  test('所有者のセッションは、子孫のフォルダの文書を含めてタグを外せる。他の範囲は変えない。', async () => {
    const api = createApi();
    await seed(api);
    const response = await remove(
      api,
      'root-one',
      { tag: 'Draft' },
      await sessionHeaders(OWNER),
    );
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(
      folderTagRemoveResponseSchema.parse(await response.json()),
      { tag: 'draft', removedCount: 3, scope: 'subtree' },
    );
    assert.deepEqual(tagsOf(api, 'doc-parent'), ['keep']);
    assert.deepEqual(tagsOf(api, 'doc-child'), []);
    assert.deepEqual(tagsOf(api, 'doc-grand'), []);
    assert.deepEqual(tagsOf(api, 'doc-other'), ['draft']);
    assert.deepEqual(tagsOf(api, 'doc-free'), ['draft']);
  });

  test('edit トークンは、そのフォルダ自身の文書だけからタグを外せる。', async () => {
    const api = createApi();
    const { parent } = await seed(api);
    const response = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      bearer(parent.editToken),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(
      folderTagRemoveResponseSchema.parse(await response.json()),
      { tag: 'draft', removedCount: 1, scope: 'folder' },
    );
    assert.deepEqual(tagsOf(api, 'doc-parent'), ['keep']);
    assert.deepEqual(tagsOf(api, 'doc-child'), ['draft']);
    assert.deepEqual(tagsOf(api, 'doc-grand'), ['draft']);
  });

  test('所有者の PAT は、子孫のフォルダの文書を含めてタグを外せる。', async () => {
    const api = createApi();
    await seed(api);
    const pat = generatePat();
    api.sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        'github:owner-a',
        'テスト',
        await hashPat(pat),
        pat.slice(-4),
        JSON.stringify(['documents:write']),
        new Date().toISOString(),
      );
    const response = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      bearer(pat),
    );
    assert.equal(response.status, 200);
    assert.equal(
      folderTagRemoveResponseSchema.parse(await response.json()).removedCount,
      3,
    );
  });

  test('書き込みのスコープが無い PAT は 403 になり、何も外さない。', async () => {
    const api = createApi();
    await seed(api);
    const pat = generatePat();
    api.sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        'github:owner-a',
        'テスト',
        await hashPat(pat),
        pat.slice(-4),
        JSON.stringify(['documents:read']),
        new Date().toISOString(),
      );
    const response = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      bearer(pat),
    );
    assert.equal(response.status, 403);
    assert.deepEqual(tagsOf(api, 'doc-parent'), ['draft', 'keep']);
  });

  test('所有者のセッションと管理用トークンを併せて送ると、子孫を含めて外せる。', async () => {
    const api = createApi();
    const { parent } = await seed(api);
    const response = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      { ...(await sessionHeaders(OWNER)), ...bearer(parent.editToken) },
    );
    assert.equal(response.status, 200);
    assert.equal(
      folderTagRemoveResponseSchema.parse(await response.json()).scope,
      'subtree',
    );
  });

  test('タグを外した文書の更新日時を更新し、外していない文書の更新日時は変えない。', async () => {
    const api = createApi();
    await seed(api);
    const updatedAtOf = (id: string) =>
      String(
        api.sqlite
          .prepare('SELECT updated_at FROM documents WHERE id = ?')
          .get(id)?.updated_at,
      );
    api.sqlite
      .prepare("UPDATE documents SET updated_at = '2000-01-01T00:00:00.000Z'")
      .run();
    await remove(api, 'root-one', { tag: 'keep' }, await sessionHeaders(OWNER));
    assert.notEqual(updatedAtOf('doc-parent'), '2000-01-01T00:00:00.000Z');
    assert.equal(updatedAtOf('doc-child'), '2000-01-01T00:00:00.000Z');
  });

  test('管理者以外と、別のフォルダの管理用トークンは、タグを外せない。', async () => {
    const api = createApi();
    const { other } = await seed(api);
    const stranger = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      await sessionHeaders(STRANGER),
    );
    assert.equal(stranger.status, 403);
    const anonymous = await remove(api, 'root-one', { tag: 'draft' }, {});
    assert.equal(anonymous.status, 401);
    const wrongToken = await remove(
      api,
      'root-one',
      { tag: 'draft' },
      bearer(other.editToken),
    );
    assert.equal(wrongToken.status, 403);
    assert.deepEqual(tagsOf(api, 'doc-parent'), ['draft', 'keep']);
  });

  test('不正なタグと存在しないフォルダは、それぞれ 400 と 404 になる。', async () => {
    const api = createApi();
    await seed(api);
    const headers = await sessionHeaders(OWNER);
    for (const body of [{}, { tag: '' }, { tag: 'a b' }, { tag: 1 }]) {
      const response = await remove(api, 'root-one', body, headers);
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    const missing = await remove(api, 'no-such', { tag: 'draft' }, headers);
    assert.equal(missing.status, 404);
  });

  test('付いていないタグを外すと、件数 0 で成功。', async () => {
    const api = createApi();
    await seed(api);
    const response = await remove(
      api,
      'root-one',
      { tag: 'none' },
      await sessionHeaders(OWNER),
    );
    assert.equal(response.status, 200);
    assert.equal(
      folderTagRemoveResponseSchema.parse(await response.json()).removedCount,
      0,
    );
  });
});

describe('同時編集の部屋への通知', () => {
  /** フォルダの配下に、同時編集中の文書を 1 件置く。 */
  const placeCollabDocument = (
    api: ReturnType<typeof createApi>,
    folderId: string,
    id: string,
  ) =>
    api.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, created_at,
          updated_at, content_size, folder_id, collab_until)
         VALUES (?, 't', ?, 'published', '2026-01-01T00:00:00.000Z',
          '2026-01-01T00:00:00.000Z', 10, ?, '2099-01-01T00:00:00.000Z')`,
      )
      .run(id, `k/${id}`, folderId);

  test('保護の変更では、配下の同時編集中の文書へ通知し、題名だけの変更では通知しない。', async () => {
    const api = createApi();
    const folder = await createOwnedFolder(api, { slug: 'collab-folder' });
    placeCollabDocument(api, folder.id, 'collabdoc001');

    const renamed = await api.send(
      'PUT',
      '/api/folders/collab-folder',
      { title: '名前の変更' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(renamed.status, 200);
    assert.equal(api.roomCalls.length, 0);

    const unchanged = await api.send(
      'PUT',
      '/api/folders/collab-folder',
      { visibility: 'public' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(unchanged.status, 200);
    assert.equal(api.roomCalls.length, 0);

    const locked = await api.send(
      'PUT',
      '/api/folders/collab-folder',
      { visibility: 'protected', passcode: 'abcd1234' },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(locked.status, 200);
    assert.deepEqual(
      api.roomCalls.map((call) => [call.documentId, call.path]),
      [['collabdoc001', '/internal/revoke/access']],
    );
  });

  test('フォルダの移動では、部分木の同時編集中の文書へ通知。', async () => {
    const api = createApi();
    const root = await createOwnedFolder(api, { slug: 'collab-root' });
    const other = await createOwnedFolder(api, { slug: 'collab-other' });
    const moving = await api.send(
      'POST',
      '/api/folders',
      { title: '子', slug: 'collab-child', parentId: root.id },
      { headers: await sessionHeaders(OWNER) },
    );
    assert.equal(moving.status, 201);
    const child = folderCreateResponseSchema.parse(await moving.json());
    placeCollabDocument(api, child.id, 'collabdoc002');
    placeCollabDocument(api, other.id, 'collabdoc003');

    const response = await api.send(
      'POST',
      '/api/folders/collab-child/move',
      { parentId: null, confirm: true },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(response.status, 200);
    assert.deepEqual(
      api.roomCalls.map((call) => call.documentId),
      ['collabdoc002'],
    );
  });
});

describe('編集を保護フォルダに限る設定での slug の予約', () => {
  /** 保護フォルダとして指定する slug。 */
  const restricted = { EDIT_PROTECTED_FOLDERS: 'protected-team' };

  /** 応答の文言が、予約による拒否か。 */
  const isReservedRejection = async (response: Response) => {
    if (response.status !== 403) {
      return false;
    }
    const body = (await response.json()) as { error: { message: string } };
    return body.error.message === PROTECTED_FOLDER_SLUG_RESERVED_MESSAGE;
  };

  test('指定された slug のフォルダの作成を 403 で拒否し、大文字小文字を区別しない。', async () => {
    const api = createApi(restricted);

    for (const slug of ['protected-team', 'Protected-Team']) {
      const response = await api.send(
        'POST',
        '/api/folders',
        { title: '横取り', slug },
        { headers: await sessionHeaders(STRANGER) },
      );

      assert.equal(await isReservedRejection(response), true, slug);
    }
  });

  test('指定されていない slug のフォルダの作成に成功。', async () => {
    const api = createApi(restricted);

    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料', slug: 'other-team' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(response.status, 201);
  });

  test('slug を指定しないフォルダの作成に成功。', async () => {
    const api = createApi(restricted);

    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(response.status, 201);
  });

  test('指定された slug への変更を 403 で拒否。', async () => {
    const api = createApi(restricted);
    await createOwnedFolder(api);

    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { slug: 'protected-team' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(await isReservedRejection(response), true);
  });

  test('指定された slug の別名の追加を 403 で拒否。', async () => {
    const api = createApi(restricted);
    await createOwnedFolder(api);

    const response = await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'protected-team' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(await isReservedRejection(response), true);
  });

  test('設定が無ければ、どの slug のフォルダも作成できる。', async () => {
    const api = createApi();

    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料', slug: 'protected-team' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(response.status, 201);
  });

  test('保護フォルダの slug を変えた後、自身の旧 slug (別名) への変更に成功。', async () => {
    const api = createApi(restricted);
    // 保護フォルダは、指定する前に作っておく。
    await createFolder(api.db, {
      title: '保護',
      slug: 'protected-team',
      visibility: 'public',
      acceptSubmissions: false,
      owner: {
        ownerProvider: OWNER.provider,
        ownerUserId: OWNER.providerUserId,
      },
    });
    const headers = await sessionHeaders(OWNER);

    const renamed = await api.send(
      'PUT',
      '/api/folders/protected-team',
      { slug: 'protected-renamed' },
      { headers },
    );
    assert.equal(renamed.status, 200);

    const restored = await api.send(
      'PUT',
      '/api/folders/protected-renamed',
      { slug: 'protected-team' },
      { headers },
    );
    assert.equal(restored.status, 200);
  });

  test('保護フォルダの旧 slug (別名) への変更は、別のフォルダでは 403 で拒否。', async () => {
    const api = createApi(restricted);
    await createFolder(api.db, {
      title: '保護',
      slug: 'protected-team',
      visibility: 'public',
      acceptSubmissions: false,
      owner: {
        ownerProvider: OWNER.provider,
        ownerUserId: OWNER.providerUserId,
      },
    });
    const headers = await sessionHeaders(OWNER);
    await api.send(
      'PUT',
      '/api/folders/protected-team',
      { slug: 'protected-renamed' },
      { headers },
    );
    await createOwnedFolder(api);

    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { slug: 'protected-team' },
      { headers },
    );

    assert.equal(await isReservedRejection(response), true);
  });
});
