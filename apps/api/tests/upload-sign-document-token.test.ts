/**
 * 無期限の文書を、ログインせずに編集用・更新用のトークンで更新するための署名の検査。
 *
 * 署名は、文書の ID とトークンが無期限の公開中の文書に一致する場合に限り、匿名でも無期限のキーを発行する。
 * 環境変数で匿名の作成を禁止した場合は、文書の ID とトークンが公開中で有効期限内の文書に一致する要求に限り、
 * 既存の文書の更新として匿名でも署名する。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { afterEach, describe, mock } from 'node:test';
import {
  ANONYMOUS_UPLOAD_DISABLED_MESSAGE,
  type ExpirationPreset,
  generateCapabilityToken,
  hashToken,
  TURNSTILE_TOKEN_HEADER,
  type UploadSignResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { uploadRouter } from '../src/routes/upload.ts';
import type { AppEnv } from '../src/types.ts';

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

/** 文書の状態。 */
interface DocumentState {
  /** 有効期限。無期限は `null`。 */
  expiresAt: string | null;
  /** 公開の状態。 */
  status: 'published' | 'expired' | 'deleted' | 'suspended';
}

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、文書を 1 件登録して、署名を要求する手段を返す。
 */
async function createApi(
  state: Partial<DocumentState> = {},
  options: { failQuery?: boolean; env?: Record<string, string> } = {},
) {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

  const db = {
    prepare(query: string) {
      let params: SQLInputValue[] = [];
      return {
        bind(...values: SQLInputValue[]) {
          params = values;
          return this;
        },
        async first() {
          if (options.failQuery) {
            throw new Error('D1 の参照に失敗。');
          }
          return sqlite.prepare(query).get(...params) ?? null;
        },
      };
    },
  } as unknown as D1Database;

  const id = 'AbCdEf123456';
  const editToken = generateCapabilityToken('edit');
  const modifyToken = generateCapabilityToken('modify');
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO documents
         (id, title, content_r2_key, status, expires_at,
          edit_token_hash, modify_token_hash, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      '無期限の文書',
      `permanent/uploads/${crypto.randomUUID()}/content.md`,
      state.status ?? 'published',
      state.expiresAt ?? null,
      await hashToken(editToken),
      await hashToken(modifyToken),
      now,
      now,
    );

  const app = new Hono<AppEnv>();
  app.route('/api/upload', uploadRouter);
  const env = {
    DB: db,
    CLOUDFLARE_ACCOUNT_ID: 'dummyaccount',
    R2_ACCESS_KEY_ID: 'dummy',
    R2_SECRET_ACCESS_KEY: 'dummy',
    R2_BUCKET_NAME: 'patto-md-r2',
    TURNSTILE_SECRET_KEY: 'dummy',
    JWT_SECRET: 'test-jwt-secret',
    ...options.env,
  };

  /** 指定の有効期限、文書の ID、ヘッダーで、本文 1 件の署名を要求する。 */
  const sign = (
    expiration: ExpirationPreset,
    documentId: string | undefined,
    headers: Record<string, string> = {},
  ) => {
    clientNumber++;
    return app.request(
      '/api/upload/sign',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `198.51.100.${clientNumber}`,
          [TURNSTILE_TOKEN_HEADER]: 'dummy',
          ...headers,
        },
        body: JSON.stringify({
          files: [{ name: 'content.md', size: 1, type: 'text/markdown' }],
          expiration,
          documentId,
        }),
      },
      env,
    );
  };

  return { id, editToken, modifyToken, sign };
}

/** Bearer トークンの認証ヘッダーを返す。 */
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('文書のトークンによる無期限の署名', () => {
  /** ボット検証の通信の回数。 */
  let turnstileCalls = 0;

  afterEach(() => {
    mock.restoreAll();
  });

  /** ボット検証の通信を差し替える。外部へは送らない。 */
  const mockTurnstile = (success = true) => {
    turnstileCalls = 0;
    mock.method(globalThis, 'fetch', async () => {
      turnstileCalls++;
      return Response.json({ success });
    });
  };

  for (const role of ['edit', 'modify'] as const) {
    test(`無期限の文書の ID と ${role} トークンによる匿名の無期限の署名に成功。`, async () => {
      mockTurnstile();
      const api = await createApi();
      const token = role === 'edit' ? api.editToken : api.modifyToken;

      const res = await api.sign('never', api.id, bearer(token));

      assert.equal(res.status, 200);
      const body = (await res.json()) as UploadSignResponse;
      assert.match(body.files[0].r2Key, /^permanent\/uploads\//);
      // トークンがあっても、ボット検証は省かない。
      assert.equal(turnstileCalls, 1);
    });
  }

  test('トークンがあっても、ボット検証に失敗した署名は 403 で拒否。', async () => {
    mockTurnstile(false);
    const api = await createApi();

    const res = await api.sign('never', api.id, bearer(api.editToken));

    assert.equal(res.status, 403);
  });

  test('文書の ID を付けずにトークンだけを付けた無期限の署名は 403 で拒否。', async () => {
    mockTurnstile();
    const api = await createApi();

    const res = await api.sign('never', undefined, bearer(api.editToken));

    assert.equal(res.status, 403);
  });

  test('トークンを付けずに文書の ID だけを付けた無期限の署名は 403 で拒否。', async () => {
    mockTurnstile();
    const api = await createApi();

    const res = await api.sign('never', api.id);

    assert.equal(res.status, 403);
  });

  test('文書に一致しないトークンによる無期限の署名は 403 で拒否。', async () => {
    mockTurnstile();
    const api = await createApi();
    const other = await createApi();

    const res = await api.sign('never', api.id, bearer(other.editToken));

    assert.equal(res.status, 403);
  });

  test('存在しない文書の ID による無期限の署名は 403 で拒否。', async () => {
    mockTurnstile();
    const api = await createApi();

    const res = await api.sign('never', 'ZzZzZz999999', bearer(api.editToken));

    assert.equal(res.status, 403);
  });

  // 有期の文書のトークンで無期限のキーを得ると、ライフサイクルで消えないオブジェクトを置ける。
  test('有期の文書のトークンによる無期限の署名は 403 で拒否。', async () => {
    mockTurnstile();
    const api = await createApi({ expiresAt: '2030-01-01T00:00:00.000Z' });

    const res = await api.sign('never', api.id, bearer(api.editToken));

    assert.equal(res.status, 403);
  });

  for (const status of ['deleted', 'suspended', 'expired'] as const) {
    test(`公開中でない (${status}) 文書のトークンによる無期限の署名は 403 で拒否。`, async () => {
      mockTurnstile();
      const api = await createApi({ status });

      const res = await api.sign('never', api.id, bearer(api.editToken));

      assert.equal(res.status, 403);
    });
  }

  test('文書の照合で D1 の参照に失敗した場合は 500 で、URL を発行しない。', async () => {
    mockTurnstile();
    mock.method(console, 'error', () => {});
    const api = await createApi({}, { failQuery: true });

    const res = await api.sign('never', api.id, bearer(api.editToken));

    assert.equal(res.status, 500);
    const body = (await res.json()) as { files?: unknown };
    assert.equal(body.files, undefined);
  });

  test('有期の署名に文書のトークンを付けても、署名に成功。', async () => {
    mockTurnstile();
    const api = await createApi();

    const res = await api.sign('7days', api.id, bearer(api.editToken));

    assert.equal(res.status, 200);
  });

  test('能力トークンでも PAT でもない Bearer トークンは 401 で拒否。', async () => {
    mockTurnstile();
    const api = await createApi();

    const res = await api.sign('never', api.id, bearer('invalid-token'));

    assert.equal(res.status, 401);
  });
});

describe('匿名の作成を禁止した場合の署名', () => {
  /** 匿名の作成を禁止する環境変数。 */
  const disabled = { ALLOW_ANONYMOUS_UPLOAD: 'false' };

  afterEach(() => {
    mock.restoreAll();
  });

  /** ボット検証の通信を差し替える。外部へは送らない。 */
  const mockTurnstile = () => {
    mock.method(globalThis, 'fetch', async () =>
      Response.json({ success: true }),
    );
  };

  test('文書のトークンが無い匿名の有期の署名は 403 で拒否。', async () => {
    mockTurnstile();
    const api = await createApi({}, { env: disabled });

    const res = await api.sign('7days', undefined);

    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: { message: string } };
    assert.equal(body.error.message, ANONYMOUS_UPLOAD_DISABLED_MESSAGE);
  });

  test('匿名の無期限の署名は、禁止の文言で 403 に拒否。', async () => {
    mockTurnstile();
    const api = await createApi({}, { env: disabled });

    const res = await api.sign('never', undefined);

    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: { message: string } };
    assert.equal(body.error.message, ANONYMOUS_UPLOAD_DISABLED_MESSAGE);
  });

  for (const role of ['edit', 'modify'] as const) {
    test(`有期の文書の ID と ${role} トークンによる、既存の文書の更新の署名に成功。`, async () => {
      mockTurnstile();
      const api = await createApi(
        { expiresAt: '2999-01-01T00:00:00.000Z' },
        { env: disabled },
      );
      const token = role === 'edit' ? api.editToken : api.modifyToken;

      const res = await api.sign('7days', api.id, bearer(token));

      assert.equal(res.status, 200);
    });
  }

  test('文書に一致しないトークンによる有期の署名は 403 で拒否。', async () => {
    mockTurnstile();
    const api = await createApi({}, { env: disabled });
    const other = await createApi();

    const res = await api.sign('7days', api.id, bearer(other.editToken));

    assert.equal(res.status, 403);
  });

  test('有効期限を過ぎた文書のトークンによる有期の署名は 403 で拒否。', async () => {
    mockTurnstile();
    const api = await createApi(
      { expiresAt: '2000-01-01T00:00:00.000Z' },
      { env: disabled },
    );

    const res = await api.sign('7days', api.id, bearer(api.editToken));

    assert.equal(res.status, 403);
  });

  for (const status of ['deleted', 'suspended', 'expired'] as const) {
    test(`公開中でない (${status}) 文書のトークンによる有期の署名は 403 で拒否。`, async () => {
      mockTurnstile();
      const api = await createApi({ status }, { env: disabled });

      const res = await api.sign('7days', api.id, bearer(api.editToken));

      assert.equal(res.status, 403);
    });
  }

  test('文書の照合で D1 の参照に失敗した場合は 500 で、URL を発行しない。', async () => {
    mockTurnstile();
    mock.method(console, 'error', () => {});
    const api = await createApi({}, { env: disabled, failQuery: true });

    const res = await api.sign('7days', api.id, bearer(api.editToken));

    assert.equal(res.status, 500);
  });

  test('設定の値が不正な場合は、許可に倒さず 500 で拒否。', async () => {
    mockTurnstile();
    mock.method(console, 'error', () => {});
    const api = await createApi({}, { env: { ALLOW_ANONYMOUS_UPLOAD: 'no' } });

    const res = await api.sign('7days', undefined);

    assert.equal(res.status, 500);
  });

  test('未設定の場合は、従来どおり匿名の有期の署名に成功。', async () => {
    mockTurnstile();
    const api = await createApi();

    const res = await api.sign('7days', undefined);

    assert.equal(res.status, 200);
  });
});
