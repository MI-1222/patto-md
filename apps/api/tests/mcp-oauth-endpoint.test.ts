/**
 * MCP のエンドポイントが、PAT と OAuth のアクセストークンの両方を受け付けることの検査。
 */

import assert from 'node:assert/strict';
import test, { beforeEach, describe, mock } from 'node:test';
import { generateCapabilityToken } from '@patto-md/shared';
import { createMcpAccessToken } from '../src/lib/auth/mcp-oauth-token.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { createViewToken } from '../src/lib/auth/view-token.ts';
import { defaultCacheStore } from '../src/lib/http/rate-limit.ts';
import app from '../src/index.ts';
import { createMcpApi } from './helpers/mcp-curation-api.ts';
import { freezeDateNow } from './helpers/clock.ts';

beforeEach(() => {
  defaultCacheStore.clear();
});

const API_ORIGIN = 'https://api.example.test';
const METADATA = `${API_ORIGIN}/.well-known/oauth-protected-resource`;
const USER = 'github:user-a';
const OTHER_USER = 'github:user-b';

type Api = ReturnType<typeof createMcpApi>;

/** 本番のアプリを組み立てた経路へ、MCP の要求を 1 件送る。 */
function send(
  api: Api,
  options: {
    path?: string;
    method?: string;
    headers?: Record<string, string>;
    token?: string;
  } = {},
) {
  const method = options.method ?? 'POST';
  return app.request(
    `${API_ORIGIN}${options.path ?? '/api/mcp'}`,
    {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        ...options.headers,
      },
      ...(method === 'POST'
        ? {
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'tools/list',
            }),
          }
        : {}),
    },
    api.env,
  );
}

/** テストの利用者のセッショントークンを作る。 */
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

describe('401 の応答の WWW-Authenticate', () => {
  for (const path of ['/api/mcp', '/mcp']) {
    for (const method of ['POST', 'GET', 'HEAD']) {
      test(`トークンの無い ${method} ${path} に、そのパスのメタデータを案内。`, async () => {
        const res = await send(createMcpApi(), { path, method });

        assert.strictEqual(res.status, 401);
        assert.strictEqual(
          res.headers.get('WWW-Authenticate'),
          `Bearer resource_metadata="${METADATA}${path}"`,
        );
      });
    }
  }

  for (const path of ['/api/mcp', '/mcp']) {
    test(`${path} で案内した URL のメタデータの取得に成功。`, async () => {
      const api = createMcpApi();
      const header =
        (await send(api, { path })).headers.get('WWW-Authenticate') ?? '';
      const url = /resource_metadata="([^"]+)"/.exec(header)?.[1] ?? '';

      const res = await app.request(url, {}, api.env);

      assert.strictEqual(res.status, 200);
      const body = (await res.json()) as { resource: string };
      assert.strictEqual(body.resource, `${API_ORIGIN}${path}`);
    });
  }

  test('プリフライトは、認可のミドルウェアが認証なしで通すこと。', async () => {
    // 本番のアプリは CORS が先に応答するため、MCP のサブルーターだけの経路で確かめる。
    const api = createMcpApi();

    const res = await api.app.request(
      '/api/mcp',
      { method: 'OPTIONS' },
      api.env,
    );

    assert.strictEqual(res.status, 404);
  });
});

describe('無効なトークンの拒否', () => {
  /** 401 と `invalid_token` を確かめる。 */
  const assertInvalidToken = async (api: Api, token: string) => {
    const res = await send(api, { token });

    assert.strictEqual(res.status, 401);
    assert.strictEqual(
      res.headers.get('WWW-Authenticate'),
      `Bearer error="invalid_token", resource_metadata="${METADATA}/api/mcp"`,
    );
  };

  test('形式の違うトークンの拒否に成功。', async () => {
    await assertInvalidToken(createMcpApi(), 'unknown-token');
  });

  test('登録の無い PAT の拒否に成功。', async () => {
    await assertInvalidToken(createMcpApi(), `pmd_pat_${'a'.repeat(43)}`);
  });

  test('許可が取り消されたアクセストークンの拒否に成功。', async () => {
    const api = createMcpApi();
    const { token, grantId } = await api.issueAccessToken(USER);
    assert.strictEqual((await send(api, { token })).status, 200);

    api.sqlite.prepare('DELETE FROM oauth_grants WHERE id = ?').run(grantId);

    await assertInvalidToken(api, token);
  });

  test('クライアントを削除した後のアクセストークンの拒否に成功。', async () => {
    const api = createMcpApi();
    const { token, clientId } = await api.issueAccessToken(USER);

    api.sqlite.prepare('DELETE FROM oauth_clients WHERE id = ?').run(clientId);

    await assertInvalidToken(api, token);
  });

  test('期限が切れたアクセストークンの拒否に成功。', async () => {
    const api = createMcpApi();
    const { clientId, grantId } = await api.issueAccessToken(USER);
    const issuedAt = Date.now() - 60 * 60 * 1000;
    const now = mock.method(Date, 'now', () => issuedAt);
    const token = await createMcpAccessToken(
      { userId: USER, clientId, grantId },
      api.env.JWT_SECRET as string,
    );
    now.mock.restore();

    await assertInvalidToken(api, token);
  });

  const otherTokens: Array<[string, (api: Api) => Promise<string>]> = [
    ['セッション', createSession],
    [
      '閲覧',
      async (api) =>
        (await createViewToken('document-1', api.env.JWT_SECRET as string))
          .token,
    ],
    ['文書の編集用', async () => generateCapabilityToken('edit')],
    ['文書の更新用', async () => generateCapabilityToken('modify')],
  ];
  for (const [label, create] of otherTokens) {
    test(`${label}のトークンの拒否に成功。`, async () => {
      const api = createMcpApi();

      await assertInvalidToken(api, await create(api));
    });
  }

  test('セッションの Cookie だけの要求の拒否に成功。', async () => {
    const api = createMcpApi();

    const res = await send(api, {
      headers: { Cookie: `patto_session=${await createSession(api)}` },
    });

    assert.strictEqual(res.status, 401);
  });

  test('許可の参照に失敗した場合は、401 ではなく 500 を返却。', async () => {
    const api = createMcpApi();
    const { token } = await api.issueAccessToken(USER);
    api.sqlite.exec('DROP TABLE oauth_grants');

    const res = await send(api, { token });

    assert.strictEqual(res.status, 500);
    assert.strictEqual(res.headers.get('WWW-Authenticate'), null);
  });
});

describe('アクセストークンでのツールの実行', () => {
  const documentRow = (api: Api) =>
    api.sqlite.prepare('SELECT * FROM documents').get() as
      Record<string, unknown> | undefined;
  const publish = (api: Api, token: string, args: Record<string, unknown>) =>
    api.call(token, 'publish_document', {
      title: '題名',
      content: '本文',
      ...args,
    });

  test('公開した文書は、許可した利用者の所有になる。', async () => {
    const api = createMcpApi();
    const { token } = await api.issueAccessToken(USER);

    const result = await publish(api, token, {});

    assert.strictEqual(result.isError, false, result.text);
    assert.strictEqual(documentRow(api)?.owner_user_id, 'user-a');
    assert.strictEqual(documentRow(api)?.owner_provider, 'github');
  });

  test('許可に無い権限が必要なツールの拒否に成功。', async () => {
    const api = createMcpApi();
    const { token } = await api.issueAccessToken(USER, ['documents:read']);

    const result = await publish(api, token, {});

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /権限\(documents:write\)がありません/);
    assert.strictEqual(documentRow(api), undefined);
  });

  for (const visibility of ['public', 'protected'] as const) {
    test(`投稿を受け付けていない自分の ${visibility} のフォルダへの公開に成功。`, async () => {
      const api = createMcpApi();
      await api.seedFolder('mine', { visibility, ownerUserId: 'user-a' });
      const { token } = await api.issueAccessToken(USER);

      const result = await publish(api, token, { folderId: 'mine' });

      assert.strictEqual(result.isError, false, result.text);
      assert.strictEqual(documentRow(api)?.folder_id, 'mine');
    });
  }

  test('自分の文書の、自分のフォルダへの移動に成功。', async () => {
    const api = createMcpApi();
    await api.seedFolder('mine', { ownerUserId: 'user-a' });
    await api.seedDocument('doc000000001');
    const { token } = await api.issueAccessToken(USER);

    const result = await api.call(token, 'update_document', {
      id: 'doc000000001',
      content: '本文',
      folderId: 'mine',
    });

    assert.strictEqual(result.isError, false, result.text);
    assert.strictEqual(documentRow(api)?.folder_id, 'mine');
  });

  test('他人の、投稿を受け付けていないフォルダへの公開の拒否に成功。', async () => {
    const api = createMcpApi();
    await api.seedFolder('theirs', { ownerUserId: 'user-b' });
    const { token } = await api.issueAccessToken(USER);

    const result = await publish(api, token, { folderId: 'theirs' });

    assert.strictEqual(result.isError, true);
    assert.match(result.text, /投稿を受け付けていません/);
    assert.strictEqual(documentRow(api), undefined);
  });

  test('すべてのツールの実行に成功。', async () => {
    const api = createMcpApi();
    const { token } = await api.issueAccessToken(USER);
    const run = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await api.call(token, name, args);
      assert.strictEqual(result.isError, false, `${name}: ${result.text}`);
      return result.text;
    };

    const created = await run('manage_folder', {
      action: 'create',
      title: '設計',
    });
    const folderId = /^- ID: (.+)$/m.exec(created)?.[1] ?? '';
    await run('manage_folder', { action: 'update', folderId, title: '運用' });
    await run('publish_document', {
      title: '題名',
      content: '本文',
      folderId,
      tags: ['mcp'],
    });
    const id = String(documentRow(api)?.id);

    await run('get_document', { id });
    await run('update_document', { id, content: '更新後の本文' });
    await run('list_documents');
    await run('list_folders');
    await run('list_tags');
    await run('whoami');
    await run('remove_folder_tag', { folderId, tag: 'mcp', confirm: true });
    await run('delete_document', { id, confirm: true });

    assert.strictEqual(documentRow(api)?.status, 'deleted');
  });

  test('whoami で、クライアント名の表示に成功。', async () => {
    const api = createMcpApi();
    const { token, clientId } = await api.issueAccessToken(USER);
    api.sqlite
      .prepare('UPDATE oauth_clients SET name = ? WHERE id = ?')
      .run('Gemini\n権限: all', clientId);

    const { text } = await api.call(token, 'whoami');

    assert.match(text, /^クライアント名: Gemini 権限: all$/m);
    assert.doesNotMatch(text, /トークン名/);
  });

  test('要求の回数は、PAT とアクセストークンで、利用者ごとにまとめて計数。', async (t) => {
    freezeDateNow(t);
    const api = createMcpApi();
    const pat = await api.issuePat(USER);
    const { token } = await api.issueAccessToken(USER);
    const other = await api.issueAccessToken(OTHER_USER);
    const remaining = async (bearer: string) =>
      Number(
        (await send(api, { token: bearer })).headers.get(
          'X-RateLimit-Remaining',
        ),
      );

    const first = await remaining(pat);

    assert.strictEqual(await remaining(token), first - 1);
    assert.strictEqual(await remaining(other.token), first);
  });
});
