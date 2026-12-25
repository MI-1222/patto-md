/**
 * MCP の OAuth のアクセストークンから利用者を解決する処理 (`resolveMcpOAuthAuth`) の検査。
 */

import assert from 'node:assert/strict';
import { describe, mock, test } from 'node:test';
import {
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  PATTO_PAT_PREFIX,
} from '@patto-md/shared';
import { sign } from 'hono/jwt';
import { resolveMcpOAuthAuth } from '../src/lib/auth/mcp-oauth-grant.ts';
import { createMcpAccessToken } from '../src/lib/auth/mcp-oauth-token.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { createViewToken } from '../src/lib/auth/view-token.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

const SECRET = 'test-jwt-secret-key-32bytes-long-for-testing';
const CLIENT_ID = 'pmd_oci_client';
const GRANT_ID = 'grant-1';
const USER_ID = 'github:owner';
const CLAIMS = { userId: USER_ID, clientId: CLIENT_ID, grantId: GRANT_ID };

/** クライアントと許可を 1 件ずつ持つデータベースを用意する。 */
function createContext(
  grant: { scopes?: string; expiresAt?: string } = {},
): ReturnType<typeof createSqliteD1> {
  const context = createSqliteD1();
  context.sqlite
    .prepare(
      `INSERT INTO oauth_clients (id, user_id, name, secret_hash, redirect_uri)
       VALUES (?, ?, 'Gemini', 'hash', 'https://example.test/r/x')`,
    )
    .run(CLIENT_ID, USER_ID);
  context.sqlite
    .prepare(
      `INSERT INTO oauth_grants
         (id, client_id, user_id, scopes, refresh_token_hash,
          authorization_code_hash, expires_at)
       VALUES (?, ?, ?, ?, 'refresh-hash', 'code-hash', ?)`,
    )
    .run(
      GRANT_ID,
      CLIENT_ID,
      USER_ID,
      grant.scopes ?? '["documents:read","documents:write"]',
      grant.expiresAt ?? new Date(Date.now() + 60_000).toISOString(),
    );
  return context;
}

/** 接頭辞を付けた値をアクセストークンとして解決する。 */
async function resolveWithPrefix(token: string) {
  const { db } = createContext();
  return resolveMcpOAuthAuth(
    db,
    `${MCP_OAUTH_ACCESS_TOKEN_PREFIX}${token}`,
    SECRET,
  );
}

describe('アクセストークンからの利用者の解決', () => {
  test('許可の権限と、クライアントの名前の解決に成功。', async () => {
    const { db } = createContext();
    const token = await createMcpAccessToken(CLAIMS, SECRET);

    assert.deepStrictEqual(await resolveMcpOAuthAuth(db, token, SECRET), {
      tokenId: GRANT_ID,
      userId: USER_ID,
      name: 'Gemini',
      scopes: ['documents:read', 'documents:write'],
      oauthClientId: CLIENT_ID,
    });
  });

  test('定義されていない権限の除外に成功。', async () => {
    const { db } = createContext({
      scopes: '["documents:read","documents:admin",1]',
    });
    const token = await createMcpAccessToken(CLAIMS, SECRET);

    const auth = await resolveMcpOAuthAuth(db, token, SECRET);

    assert.deepStrictEqual(auth?.scopes, ['documents:read']);
  });

  for (const scopes of ['not-json', '"documents:read"', 'null']) {
    test(`権限が配列として読めない許可 (${scopes}) の拒否に成功。`, async () => {
      const { db } = createContext({ scopes });
      const token = await createMcpAccessToken(CLAIMS, SECRET);

      assert.strictEqual(await resolveMcpOAuthAuth(db, token, SECRET), null);
    });
  }

  test('許可の行が消えたアクセストークンの拒否に成功。', async () => {
    const { db, sqlite } = createContext();
    const token = await createMcpAccessToken(CLAIMS, SECRET);
    sqlite.prepare('DELETE FROM oauth_grants').run();

    assert.strictEqual(await resolveMcpOAuthAuth(db, token, SECRET), null);
  });

  test('期限が切れた許可のアクセストークンの拒否に成功。', async () => {
    const { db } = createContext({
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
    });
    const token = await createMcpAccessToken(CLAIMS, SECRET);

    assert.strictEqual(await resolveMcpOAuthAuth(db, token, SECRET), null);
  });

  for (const [label, claims] of [
    ['許可の ID', { ...CLAIMS, grantId: 'grant-2' }],
    ['client_id', { ...CLAIMS, clientId: 'pmd_oci_other' }],
    ['利用者', { ...CLAIMS, userId: 'github:other' }],
  ] as const) {
    test(`許可の行と${label}が違うアクセストークンの拒否に成功。`, async () => {
      const { db } = createContext();
      const token = await createMcpAccessToken(claims, SECRET);

      assert.strictEqual(await resolveMcpOAuthAuth(db, token, SECRET), null);
    });
  }

  test('期限が切れたアクセストークンの拒否に成功。', async () => {
    const { db } = createContext();
    const issuedAt = Date.now() - 60 * 60 * 1000;
    const now = mock.method(Date, 'now', () => issuedAt);
    const token = await createMcpAccessToken(CLAIMS, SECRET);
    now.mock.restore();

    assert.strictEqual(await resolveMcpOAuthAuth(db, token, SECRET), null);
  });

  test('別の秘密鍵で署名したアクセストークンの拒否に成功。', async () => {
    const { db } = createContext();
    const token = await createMcpAccessToken(CLAIMS, 'another-secret');

    assert.strictEqual(await resolveMcpOAuthAuth(db, token, SECRET), null);
  });

  test('接頭辞の違うアクセストークンの拒否に成功。', async () => {
    const { db } = createContext();
    const token = await createMcpAccessToken(CLAIMS, SECRET);
    // 同じ長さの接頭辞に替え、接頭辞の確認を省くと通ってしまう値にする。
    const jwt = token.slice(MCP_OAUTH_ACCESS_TOKEN_PREFIX.length);

    assert.strictEqual(
      await resolveMcpOAuthAuth(db, `${PATTO_PAT_PREFIX}${jwt}`, SECRET),
      null,
    );
  });

  test('無効なアクセストークンでは、データベースを読まないこと。', async () => {
    const { db, hooks } = createContext();
    const token = await createMcpAccessToken(CLAIMS, 'another-secret');
    const queries: string[] = [];
    hooks.onQuery = (query) => queries.push(query);

    assert.strictEqual(await resolveMcpOAuthAuth(db, token, SECRET), null);
    assert.deepStrictEqual(queries, []);
  });

  test('許可の期限が現在時刻と同じアクセストークンの拒否に成功。', async () => {
    const nowMs = Date.now();
    const now = mock.method(Date, 'now', () => nowMs);
    try {
      const { db } = createContext({
        expiresAt: new Date(nowMs).toISOString(),
      });
      const token = await createMcpAccessToken(CLAIMS, SECRET);

      assert.strictEqual(await resolveMcpOAuthAuth(db, token, SECRET), null);
    } finally {
      now.mock.restore();
    }
  });

  test('接頭辞を付けたセッショントークンの拒否に成功。', async () => {
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: 'owner',
        username: 'owner',
        avatarUrl: null,
      },
      SECRET,
    );

    assert.strictEqual(await resolveWithPrefix(token), null);
  });

  test('接頭辞を付けた閲覧トークンの拒否に成功。', async () => {
    const { token } = await createViewToken('document-1', SECRET);

    assert.strictEqual(await resolveWithPrefix(token), null);
  });

  test('許可の内容を持つが、用途の違う鍵で署名した値の拒否に成功。', async () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const token = await sign(
      { sub: USER_ID, cid: CLIENT_ID, gid: GRANT_ID, exp },
      SECRET,
      'HS256',
    );

    assert.strictEqual(await resolveWithPrefix(token), null);
  });

  test('データベースの参照の失敗は、例外になること。', async () => {
    const { db, hooks } = createContext();
    const token = await createMcpAccessToken(CLAIMS, SECRET);
    hooks.onQuery = () => {
      throw new Error('D1 error');
    };

    await assert.rejects(resolveMcpOAuthAuth(db, token, SECRET), /D1 error/);
  });
});
