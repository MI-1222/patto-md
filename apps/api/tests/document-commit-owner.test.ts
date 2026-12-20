/**
 * 登録 (`POST /api/documents`) が、要求の利用者を所有者に結び付け、
 * 無期限の公開をログインした利用者に限ることの検査。
 * 環境変数で匿名の登録を禁止した場合の拒否も検査する。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe, mock } from 'node:test';
import {
  ANONYMOUS_UPLOAD_DISABLED_MESSAGE,
  AUTH_SESSION_COOKIE_NAME,
  type DocumentCommitResponse,
  type ExpirationPreset,
  getExpirationPrefix,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { hashPat } from '../src/lib/auth/pat.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

/** セッションの署名に使う秘密鍵。 */
const JWT_SECRET = 'test-jwt-secret';

/** PAT の利用者の PAT。 */
const PAT = `pmd_pat_${'b'.repeat(43)}`;

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、登録を要求する手段を返す。
 *
 * R2 は、すべてのキーに本文が存在するものとして扱い、確認した回数を `headCount` で数える。
 */
function createApi(extraEnv: Record<string, string> = {}) {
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
      return statements.map((statement) => statement.runSync());
    },
  } as unknown as D1Database;

  const state = { headCount: 0 };
  const bucket = {
    head: async () => {
      state.headCount++;
      return { size: 100, httpMetadata: { contentType: 'text/markdown' } };
    },
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET, ...extraEnv };

  /** 指定の有効期限とヘッダーで、本文だけの文書を登録する。 */
  const commit = (
    expiration: ExpirationPreset,
    headers: Record<string, string> = {},
  ) => {
    clientNumber++;
    return app.request(
      '/api/documents',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `192.0.2.${clientNumber}`,
          ...headers,
        },
        body: JSON.stringify({
          title: '所有者の検査',
          contentR2Key: `${getExpirationPrefix(expiration)}uploads/${crypto.randomUUID()}/content.md`,
          expiration,
        }),
      },
      env,
    );
  };

  /** 登録した文書の所有者を返す。 */
  const ownerOf = (id: string) =>
    sqlite
      .prepare(
        'SELECT owner_provider, owner_user_id FROM documents WHERE id = ?',
      )
      .get(id);

  /** 登録した文書の件数を返す。 */
  const documentCount = () =>
    Number(sqlite.prepare('SELECT COUNT(*) AS n FROM documents').get()?.n);

  return { sqlite, state, commit, ownerOf, documentCount };
}

/** 指定の利用者のセッションの Cookie を返す。 */
async function sessionCookie(
  providerUserId: string,
): Promise<Record<string, string>> {
  const { token } = await createSessionToken(
    {
      provider: 'github',
      providerUserId,
      username: providerUserId,
      avatarUrl: null,
    },
    JWT_SECRET,
  );
  return { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` };
}

/** 登録の応答から文書 ID を返す。 */
async function idOf(res: Response): Promise<string> {
  return ((await res.json()) as DocumentCommitResponse).id;
}

describe('登録の所有者', () => {
  test('セッションの Cookie 付きの登録は、その利用者が所有者。', async () => {
    const api = createApi();

    const res = await api.commit('7days', await sessionCookie('owner'));

    assert.equal(res.status, 201);
    assert.deepEqual(
      { ...api.ownerOf(await idOf(res)) },
      { owner_provider: 'github', owner_user_id: 'owner' },
    );
  });

  test('PAT とセッションの両方がある登録は、PAT の利用者が所有者。', async () => {
    const api = createApi();
    api.sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'pat-user',
        'github:pat-user',
        'テスト',
        await hashPat(PAT),
        PAT.slice(-4),
        '["documents:write"]',
        new Date().toISOString(),
      );

    const res = await api.commit('7days', {
      ...(await sessionCookie('session-user')),
      Authorization: `Bearer ${PAT}`,
    });

    assert.equal(res.status, 201);
    assert.equal(api.ownerOf(await idOf(res))?.owner_user_id, 'pat-user');
  });

  test('匿名の登録は、所有者が無い。', async () => {
    const api = createApi();

    const res = await api.commit('7days');

    assert.equal(res.status, 201);
    assert.equal(api.ownerOf(await idOf(res))?.owner_user_id, null);
  });
});

describe('無期限の登録', () => {
  // 匿名の文書は R2 のライフサイクルで消えるようにし、無期限の保存を利用者に結び付ける。
  test('匿名の無期限の登録は 403 で拒否し、R2 も D1 も触らない。', async () => {
    const api = createApi();

    const res = await api.commit('never');

    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: { message: string } };
    assert.match(body.error.message, /ログインが必要/);
    assert.equal(api.state.headCount, 0);
    assert.equal(api.documentCount(), 0);
  });

  test('検証できないセッションの Cookie による無期限の登録は 403 で拒否。', async () => {
    const api = createApi();

    const res = await api.commit('never', {
      Cookie: `${AUTH_SESSION_COOKIE_NAME}=invalid`,
    });

    assert.equal(res.status, 403);
    assert.equal(api.documentCount(), 0);
  });

  test('ログイン中の無期限の登録は、所有者付きの無期限の文書の作成に成功。', async () => {
    const api = createApi();

    const res = await api.commit('never', await sessionCookie('owner'));

    assert.equal(res.status, 201);
    const body = (await res.json()) as DocumentCommitResponse;
    assert.equal(body.expiresAt, null);
    assert.equal(api.ownerOf(body.id)?.owner_user_id, 'owner');
  });
});

describe('匿名の登録の禁止', () => {
  /** 匿名の登録を禁止する環境変数。 */
  const disabled = { ALLOW_ANONYMOUS_UPLOAD: 'false' };

  test('禁止した場合、匿名の有期の登録は 403 で拒否し、R2 も D1 も触らない。', async () => {
    const api = createApi(disabled);

    const res = await api.commit('7days');

    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: { message: string } };
    assert.equal(body.error.message, ANONYMOUS_UPLOAD_DISABLED_MESSAGE);
    assert.equal(api.state.headCount, 0);
    assert.equal(api.documentCount(), 0);
  });

  test('禁止した場合、セッションの利用者の登録に成功。', async () => {
    const api = createApi(disabled);

    const res = await api.commit('7days', await sessionCookie('owner'));

    assert.equal(res.status, 201);
    assert.equal(api.ownerOf(await idOf(res))?.owner_user_id, 'owner');
  });

  test('禁止した場合、PAT の利用者の登録に成功。', async () => {
    const api = createApi(disabled);
    api.sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'pat-user',
        'github:pat-user',
        'テスト',
        await hashPat(PAT),
        PAT.slice(-4),
        '["documents:write"]',
        new Date().toISOString(),
      );

    const res = await api.commit('7days', { Authorization: `Bearer ${PAT}` });

    assert.equal(res.status, 201);
    assert.equal(api.ownerOf(await idOf(res))?.owner_user_id, 'pat-user');
  });

  test('`true` を明示した場合は、匿名の登録に成功。', async () => {
    const api = createApi({ ALLOW_ANONYMOUS_UPLOAD: 'true' });

    const res = await api.commit('7days');

    assert.equal(res.status, 201);
  });

  test('設定の値が不正な場合は、許可に倒さず 500 で拒否し、R2 も D1 も触らない。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi({ ALLOW_ANONYMOUS_UPLOAD: 'no' });

    const res = await api.commit('7days');

    assert.equal(res.status, 500);
    assert.equal(api.state.headCount, 0);
    assert.equal(api.documentCount(), 0);
  });
});
