/**
 * フォルダ API の参照 (一覧、詳細、解決、祖先と子フォルダ) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  folderCreateResponseSchema,
  folderDetailResponseSchema,
  folderListResponseSchema,
  folderResolveResponseSchema,
  folderResponseSchema,
  generateCapabilityToken,
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
} from '@patto-md/shared';
import {
  OWNER,
  STRANGER,
  createApi,
  sessionHeaders,
  createOwnedFolder,
  bearer,
} from './helpers/folders-api.ts';
import { freezeDateNow } from './helpers/clock.ts';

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

  test('同じ IP からの解決は、上限を超えると 429 になる。', async (t) => {
    freezeDateNow(t);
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
