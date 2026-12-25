/**
 * フォルダ API の作成 (`POST /api/folders`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  EDIT_TOKEN_PATTERN,
  folderCreateResponseSchema,
  generatePat,
  MAX_FOLDER_DEPTH,
  RATE_LIMIT_FOLDER_CREATE_LIMIT,
} from '@patto-md/shared';
import {
  OWNER,
  STRANGER,
  createApi,
  sessionHeaders,
  createOwnedFolder,
  createOwnedAnonymousFolder,
  bearer,
} from './helpers/folders-api.ts';
import { freezeDateNow } from './helpers/clock.ts';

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

  test('同じ IP からの作成は、上限を超えると 429 になる。', async (t) => {
    freezeDateNow(t);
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
