/**
 * フォルダ API のパスコードの照合と、階層のフォルダでの保護の継承の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  folderListResponseSchema,
  RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
} from '@patto-md/shared';
import { findFolderBySlug } from '../src/lib/folders/read.ts';
import { createFolder } from '../src/lib/folders/write.ts';
import {
  createViewToken,
  resolveViewTokenSecret,
} from '../src/lib/auth/view-token.ts';
import {
  JWT_SECRET,
  type SendOptions,
  createApi,
  createOwnedFolder,
  bearer,
} from './helpers/folders-api.ts';
import { freezeDateNow } from './helpers/clock.ts';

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

  test('同じ IP と URL からの照合は、上限を超えると 429 になる。', async (t) => {
    freezeDateNow(t);
    const api = createApi();
    await createProtected(api);
    const ip = '203.0.113.203';
    for (let i = 0; i < RATE_LIMIT_VERIFY_PASSCODE_LIMIT; i += 1) {
      assert.equal((await verify(api, 'wrong-pass', { ip })).status, 401);
    }
    assert.equal((await verify(api, 'abcd1234', { ip })).status, 429);
  });

  test('slug の表記や別名を変えても、照合の試行の枠は共有する。', async (t) => {
    freezeDateNow(t);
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

  test('パスコードの照合の試行回数は、同じ境界の子孫で共有する。', async (t) => {
    freezeDateNow(t);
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
