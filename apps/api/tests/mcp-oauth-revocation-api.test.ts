/**
 * MCP の OAuth の失効のエンドポイント (`/api/oauth/revoke`) の検査。
 */

import assert from 'node:assert/strict';
import { describe, mock, test } from 'node:test';
import {
  hashToken,
  MCP_OAUTH_REFRESH_TOKEN_PREFIX,
  RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT,
} from '@patto-md/shared';
import { createMcpAccessToken } from '../src/lib/auth/mcp-oauth-token.ts';
import type { AppBindings } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/**
 * 現在時刻。レート制限のウィンドウをまたがないように、ウィンドウ開始の 1 秒後に固定する。
 * ミドルウェアは生成時の `Date.now` を保持するため、アプリの読み込み前に差し替える。
 */
let nowMs = Math.floor(Date.now() / 60_000) * 60_000 + 1_000;
mock.method(Date, 'now', () => nowMs);

const { default: app } = await import('../src/index.ts');

const JWT_SECRET = 'test-jwt-secret-key-32bytes-long-for-testing';
const API_ORIGIN = 'https://api.example.test';
const CLIENT_SECRET = 'pmd_ocs_test-secret';

/** クライアントごとのレート制限のカウンタを共有しないための連番。 */
let clientNumber = 0;

/** 2 つのクライアントと、それぞれの許可を用意する。 */
async function createContext() {
  const { db, sqlite, hooks } = createSqliteD1();
  clientNumber += 1;
  const clientId = `pmd_oci_revoke-${clientNumber}`;
  const otherClientId = `pmd_oci_revoke-other-${clientNumber}`;
  const secretHash = await hashToken(CLIENT_SECRET);

  /** 許可の行と、そのトークンを作る。 */
  const addGrant = async (id: string, owner: string) => {
    const refreshToken = `${MCP_OAUTH_REFRESH_TOKEN_PREFIX}${id}`;
    sqlite
      .prepare(
        `INSERT INTO oauth_grants
           (id, client_id, user_id, scopes, refresh_token_hash,
            authorization_code_hash, expires_at)
         VALUES (?, ?, 'github:owner', '[]', ?, ?, ?)`,
      )
      .run(
        id,
        owner,
        await hashToken(refreshToken),
        `code-of-${id}`,
        new Date(nowMs + 60_000).toISOString(),
      );
    const accessToken = await createMcpAccessToken(
      { userId: 'github:owner', clientId: owner, grantId: id },
      JWT_SECRET,
    );
    return { refreshToken, accessToken };
  };

  for (const id of [clientId, otherClientId]) {
    sqlite
      .prepare(
        `INSERT INTO oauth_clients (id, user_id, name, secret_hash, redirect_uri)
         VALUES (?, 'github:owner', 'Gemini', ?, 'https://example.test/r/1')`,
      )
      .run(id, secretHash);
  }
  const target = await addGrant('target', clientId);
  await addGrant('sibling', clientId);
  const other = await addGrant('other', otherClientId);

  const env = { DB: db, JWT_SECRET } as unknown as AppBindings;

  /** 失効かトークンの要求を送る。 */
  const post = (path: 'revoke' | 'token', body: Record<string, string>) =>
    app.request(
      `${API_ORIGIN}/api/oauth/${path}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: CLIENT_SECRET,
          ...body,
        }).toString(),
      },
      env,
    );
  const revoke = (body: Record<string, string>) => post('revoke', body);

  const grantIds = () =>
    sqlite
      .prepare('SELECT id FROM oauth_grants ORDER BY id')
      .all()
      .map((row) => row.id);

  return { hooks, target, other, otherClientId, post, revoke, grantIds };
}

const ALL_GRANTS = ['other', 'sibling', 'target'];
const WITHOUT_TARGET = ['other', 'sibling'];

describe('トークンの失効', () => {
  test('リフレッシュトークンが指す許可の削除に成功。', async () => {
    const context = await createContext();

    const response = await context.revoke({
      token: context.target.refreshToken,
      // 種類の指定が違っても、接頭辞で判別する。
      token_type_hint: 'access_token',
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    assert.equal(await response.text(), '');
    assert.deepEqual(context.grantIds(), WITHOUT_TARGET);
    // 削除済みのトークンの失効も成功とする。
    const again = await context.revoke({ token: context.target.refreshToken });
    assert.equal(again.status, 200);
  });

  test('失効の後の再取得の拒否に成功。', async () => {
    const context = await createContext();
    const refresh = () =>
      context.post('token', {
        grant_type: 'refresh_token',
        refresh_token: context.target.refreshToken,
      });
    assert.equal((await refresh()).status, 200);

    await context.revoke({ token: context.target.accessToken });

    const response = await refresh();
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid_grant' });
  });

  test('アクセストークンが指す許可の削除に成功。', async () => {
    const context = await createContext();

    const response = await context.revoke({
      token: context.target.accessToken,
    });

    assert.equal(response.status, 200);
    assert.deepEqual(context.grantIds(), WITHOUT_TARGET);
  });

  test('ほかのクライアントの許可を残すことに成功。', async () => {
    const context = await createContext();

    for (const token of [
      context.other.refreshToken,
      context.other.accessToken,
    ]) {
      assert.equal((await context.revoke({ token })).status, 200);
    }

    assert.deepEqual(context.grantIds(), ALL_GRANTS);
  });

  test('知らない値と改変したトークンで、何も削除しないことに成功。', async () => {
    const context = await createContext();

    for (const token of [
      'unknown',
      `${MCP_OAUTH_REFRESH_TOKEN_PREFIX}unknown`,
      `${context.target.accessToken}x`,
    ]) {
      assert.equal((await context.revoke({ token })).status, 200);
    }

    assert.deepEqual(context.grantIds(), ALL_GRANTS);
  });

  test('期限切れのアクセストークンで、何も削除しないことに成功。', async () => {
    const context = await createContext();
    const before = nowMs;
    nowMs += 16 * 60 * 1000;
    try {
      const response = await context.revoke({
        token: context.target.accessToken,
      });
      assert.equal(response.status, 200);
    } finally {
      nowMs = before;
    }

    assert.deepEqual(context.grantIds(), ALL_GRANTS);
  });

  test('token の無い要求の拒否に成功。', async () => {
    const context = await createContext();

    const response = await context.revoke({});

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: 'invalid_request' });
  });

  test('クライアント認証に失敗した要求で、削除しないことに成功。', async () => {
    const context = await createContext();

    const response = await context.revoke({
      token: context.target.refreshToken,
      client_secret: 'wrong',
    });

    assert.equal(response.status, 401);
    assert.deepEqual(context.grantIds(), ALL_GRANTS);
  });

  test('D1 の失敗で、server_error を返すことに成功。', async (t) => {
    t.mock.method(console, 'error', () => undefined);
    const context = await createContext();
    context.hooks.onQuery = (query) => {
      if (query.startsWith('DELETE FROM oauth_grants')) {
        throw new Error('D1 の失敗: テストで注入');
      }
    };

    const response = await context.revoke({
      token: context.target.refreshToken,
    });

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'server_error' });
  });

  test('回数の上限を超える要求の拒否に成功。', async () => {
    const context = await createContext();

    for (let i = 0; i < RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT; i += 1) {
      assert.equal((await context.revoke({ token: 'x' })).status, 200);
    }

    assert.equal((await context.revoke({ token: 'x' })).status, 429);
    // ほかのクライアントの枠は別である。
    const other = await context.revoke({
      token: 'x',
      client_id: context.otherClientId,
    });
    assert.equal(other.status, 200);
  });
});
