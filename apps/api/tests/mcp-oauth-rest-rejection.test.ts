/**
 * MCP の OAuth のアクセストークンが、REST の API とほかのトークンの代わりに使えないことの検査。
 *
 * 拒否する経路では、同じ利用者の PAT、セッション、閲覧トークンなら認可を通ることも確かめ、
 * 拒否がトークンの種類によることを示す。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  PASSCODE_AUTH_COOKIE_PREFIX,
} from '@patto-md/shared';
import { hashPasscode } from '../src/lib/auth/passcode.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import {
  createViewToken,
  resolveViewTokenSecret,
} from '../src/lib/auth/view-token.ts';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import app from '../src/index.ts';
import { createMcpApi } from './helpers/mcp-curation-api.ts';

beforeEach(() => {
  defaultCacheStore.clear();
});

const API_ORIGIN = 'https://api.example.test';
const WEB_ORIGIN = 'https://test.patto-md.com';
const USER = 'github:user-a';
const DOCUMENT_ID = 'doc000000001';
const FOLDER_ID = 'mine';
const FOLDER_SLUG = `slug-${FOLDER_ID}`;

type Api = ReturnType<typeof createMcpApi>;

/** 利用者の所有する保護の文書とフォルダ、その利用者の PAT とアクセストークンを用意する。 */
async function createContext() {
  const api = createMcpApi();
  await api.seedFolder(FOLDER_ID, { ownerUserId: 'user-a' });
  await api.seedDocument(DOCUMENT_ID, { visibility: 'protected' });
  await api.bucket.put(`exp-7d/uploads/${DOCUMENT_ID}/content.md`, '本文');
  const pat = await api.issuePat(USER);
  const { token } = await api.issueAccessToken(USER);
  return { api, pat, accessToken: token };
}

/** 本番のアプリを組み立てた経路へ、REST の要求を送る。 */
function send(
  api: Api,
  route: { method: string; path: string; body?: unknown },
  headers: Record<string, string>,
) {
  return app.request(
    `${API_ORIGIN}${route.path}`,
    {
      method: route.method,
      headers: {
        Origin: WEB_ORIGIN,
        ...(route.body === undefined
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...headers,
      },
      ...(route.body === undefined ? {} : { body: JSON.stringify(route.body) }),
    },
    api.env,
  );
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** 利用者のセッショントークンを作る。 */
async function createSession(api: Api): Promise<string> {
  const { token } = await createSessionToken(
    {
      provider: 'github',
      providerUserId: 'user-a',
      username: 'user-a',
      avatarUrl: null,
    },
    api.env.JWT_SECRET as string,
  );
  return token;
}

/** PAT を受け付ける経路。`patStatus` は、PAT の要求が認可を通った場合の応答の状態コード。 */
const PAT_ROUTES = [
  { method: 'GET', path: '/api/documents?mine=true', patStatus: 200 },
  { method: 'GET', path: '/api/folders?mine=true', patStatus: 200 },
  { method: 'GET', path: '/api/tags?mine=true', patStatus: 200 },
  {
    method: 'GET',
    path: `/api/documents/${DOCUMENT_ID}/revisions`,
    patStatus: 200,
  },
  // 本文の指定が空のため、認可を通った要求は入力の誤りになる。
  {
    method: 'PUT',
    path: `/api/documents/${DOCUMENT_ID}`,
    body: {},
    patStatus: 400,
  },
  {
    method: 'PATCH',
    path: `/api/documents/${DOCUMENT_ID}/organize`,
    body: { tags: ['rest'] },
    patStatus: 200,
  },
  { method: 'DELETE', path: `/api/documents/${DOCUMENT_ID}`, patStatus: 200 },
  {
    method: 'POST',
    path: `/api/documents/${DOCUMENT_ID}/renew`,
    body: {},
    patStatus: 400,
  },
  {
    method: 'PATCH',
    path: `/api/documents/${DOCUMENT_ID}/revisions`,
    body: {},
    patStatus: 400,
  },
  {
    method: 'POST',
    path: `/api/documents/${DOCUMENT_ID}/collab/ticket`,
    body: {},
    patStatus: 200,
  },
  {
    method: 'POST',
    path: `/api/folders/${FOLDER_SLUG}/move`,
    body: {},
    patStatus: 400,
  },
  {
    method: 'POST',
    path: `/api/folders/${FOLDER_SLUG}/aliases`,
    body: {},
    patStatus: 400,
  },
  {
    method: 'POST',
    path: '/api/folders',
    body: { title: '新規' },
    patStatus: 201,
  },
  {
    method: 'PUT',
    path: `/api/folders/${FOLDER_SLUG}`,
    body: { title: '変更' },
    patStatus: 200,
  },
  {
    method: 'POST',
    path: `/api/folders/${FOLDER_SLUG}/tags/remove`,
    body: { tag: 'rest' },
    patStatus: 200,
  },
  { method: 'DELETE', path: `/api/folders/${FOLDER_SLUG}`, patStatus: 200 },
];

describe('REST の API でのアクセストークンの拒否', () => {
  for (const route of PAT_ROUTES) {
    test(`${route.method} ${route.path} でのアクセストークンの拒否に成功。`, async () => {
      const { api, pat, accessToken } = await createContext();

      const rejected = await send(api, route, bearer(accessToken));
      const accepted = await send(api, route, bearer(pat));

      assert.strictEqual(rejected.status, 401);
      assert.strictEqual(accepted.status, route.patStatus);
    });
  }

  test('保護の文書の取得で、アクセストークンを匿名と同じに扱うことに成功。', async () => {
    const { api, pat, accessToken } = await createContext();
    const route = { method: 'GET', path: `/api/documents/${DOCUMENT_ID}` };
    const read = async (headers: Record<string, string>) => {
      const res = await send(api, route, headers);
      return { status: res.status, body: await res.text() };
    };

    const anonymous = await read({});

    assert.deepStrictEqual(await read(bearer(accessToken)), anonymous);
    assert.notDeepStrictEqual(await read(bearer(pat)), anonymous);
    assert.ok(!anonymous.body.includes('本文'));
  });

  test('ログインの状態の確認で、アクセストークンを利用者にしないことに成功。', async () => {
    const { api, pat, accessToken } = await createContext();
    const route = { method: 'GET', path: '/api/auth/me' };
    const me = async (headers: Record<string, string>) =>
      (await (await send(api, route, headers)).json()) as {
        user: { providerUserId: string } | null;
      };

    assert.strictEqual((await me(bearer(accessToken))).user, null);
    assert.strictEqual((await me(bearer(pat))).user?.providerUserId, 'user-a');
  });

  for (const [label, extra] of [
    ['フォルダの指定なし', {}],
    ['自分のフォルダの指定あり', { folderId: FOLDER_ID }],
  ] as const) {
    test(`文書の登録 (${label}) でのアクセストークンの拒否に成功。`, async () => {
      const { api, pat, accessToken } = await createContext();
      const contentR2Key =
        'exp-7d/uploads/11111111-1111-4111-8111-111111111111/content.md';
      await api.bucket.put(contentR2Key, '本文');
      const route = {
        method: 'POST',
        path: '/api/documents',
        body: {
          title: '登録',
          contentR2Key,
          expiration: '7days',
          ...extra,
        },
      };
      const owners = () =>
        api.sqlite
          .prepare("SELECT owner_user_id FROM documents WHERE title = '登録'")
          .all()
          .map((row) => row.owner_user_id);

      const rejected = await send(api, route, bearer(accessToken));
      assert.strictEqual(rejected.status, 401);
      assert.deepStrictEqual(owners(), []);

      const accepted = await send(api, route, bearer(pat));
      assert.strictEqual(accepted.status, 201);
      assert.deepStrictEqual(owners(), ['user-a']);
    });
  }

  test('OAuth の同意の API でのアクセストークンの拒否に成功。', async () => {
    const { api, accessToken } = await createContext();
    const jwt = accessToken.slice(MCP_OAUTH_ACCESS_TOKEN_PREFIX.length);
    const session = await createSession(api);
    for (const route of [
      { method: 'GET', path: '/api/oauth/authorize?client_id=unknown' },
      {
        method: 'POST',
        path: '/api/oauth/authorize',
        body: { query: 'client_id=unknown', decision: 'deny', scopes: [] },
      },
    ]) {
      for (const headers of [
        bearer(accessToken),
        { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${jwt}` },
      ]) {
        assert.strictEqual((await send(api, route, headers)).status, 401);
      }
      // ログインしていれば、認可を通った後で、登録の無いクライアントの誤りになる。
      const loggedIn = await send(api, route, {
        Cookie: `${AUTH_SESSION_COOKIE_NAME}=${session}`,
      });
      assert.strictEqual(loggedIn.status, 400);
    }
  });

  test('アップロードの署名でのアクセストークンの拒否に成功。', async () => {
    const { api, pat, accessToken } = await createContext();
    const route = {
      method: 'POST',
      path: '/api/upload/sign',
      body: { files: [] },
    };

    const res = await send(api, route, bearer(accessToken));
    const accepted = await send(api, route, bearer(pat));

    assert.strictEqual(res.status, 401);
    const body = (await res.json()) as { error: { message: string } };
    assert.strictEqual(body.error.message, '無効な認証トークン形式です。');
    // ファイルの指定が空のため、認可を通った要求は入力の誤りになる。
    assert.strictEqual(accepted.status, 400);
  });

  for (const path of [
    '/api/user/tokens',
    '/api/user/oauth-clients',
    '/api/user/profile',
  ]) {
    test(`GET ${path} でのアクセストークンの拒否に成功。`, async () => {
      const { api, accessToken } = await createContext();
      const route = { method: 'GET', path };
      const cookie = (value: string) => ({
        Cookie: `${AUTH_SESSION_COOKIE_NAME}=${value}`,
      });

      const asBearer = await send(api, route, bearer(accessToken));
      const asSession = await send(
        api,
        route,
        cookie(accessToken.slice(MCP_OAUTH_ACCESS_TOKEN_PREFIX.length)),
      );
      const session = await send(api, route, cookie(await createSession(api)));

      assert.strictEqual(asBearer.status, 401);
      assert.strictEqual(asSession.status, 401);
      assert.strictEqual(session.status, 200);
    });
  }

  test('文書の閲覧トークンの代わりのアクセストークンの拒否に成功。', async () => {
    const { api, accessToken } = await createContext();
    const route = { method: 'GET', path: `/api/documents/${DOCUMENT_ID}` };
    const passcodeHash = await hashPasscode('document-pass-1234');
    api.sqlite
      .prepare('UPDATE documents SET passcode_hash = ? WHERE id = ?')
      .run(passcodeHash, DOCUMENT_ID);
    const jwt = accessToken.slice(MCP_OAUTH_ACCESS_TOKEN_PREFIX.length);
    const read = async (headers: Record<string, string>) => {
      const res = await send(api, route, headers);
      return { status: res.status, body: await res.text() };
    };
    const cookie = (value: string) => ({
      Cookie: `${PASSCODE_AUTH_COOKIE_PREFIX}${DOCUMENT_ID}=${value}`,
    });

    const anonymous = await read({});
    for (const token of [accessToken, jwt]) {
      assert.deepStrictEqual(await read(bearer(token)), anonymous);
      assert.deepStrictEqual(await read(cookie(token)), anonymous);
    }

    // 閲覧トークンなら本文の情報を読めることを確かめ、上の拒否が空振りでないことを示す。
    const viewToken = await createViewToken(
      DOCUMENT_ID,
      resolveViewTokenSecret(api.env as never, passcodeHash),
    );
    assert.notDeepStrictEqual(await read(cookie(viewToken.token)), anonymous);
    assert.notDeepStrictEqual(await read(bearer(viewToken.token)), anonymous);
  });

  test('保護のフォルダの取得で、アクセストークンを匿名と同じに扱うことに成功。', async () => {
    const { api, pat, accessToken } = await createContext();
    await api.seedFolder('locked', {
      visibility: 'protected',
      ownerUserId: 'user-a',
    });
    const jwt = accessToken.slice(MCP_OAUTH_ACCESS_TOKEN_PREFIX.length);
    for (const path of [
      '/api/folders/slug-locked',
      '/api/documents?folder=slug-locked',
    ]) {
      const read = async (headers: Record<string, string>) => {
        const res = await send(api, { method: 'GET', path }, headers);
        return { status: res.status, body: await res.text() };
      };

      const anonymous = await read({});

      for (const headers of [
        bearer(accessToken),
        bearer(jwt),
        { Cookie: `${PASSCODE_AUTH_COOKIE_PREFIX}folder_locked=${jwt}` },
      ]) {
        const { status } = await read(headers);
        assert.ok(status === 401 || status === anonymous.status, path);
      }
      assert.notDeepStrictEqual(await read(bearer(pat)), anonymous);
    }
  });
});
