/**
 * PAT による公開と更新の、利用者ごとの回数の制限の検査。
 *
 * IP の単位の制限は、複数の IP から送れば回避できる。PAT の要求は、PAT の利用者の単位でも数える。
 * カウンタはプロセス内で共有されるため、テストごとに別の利用者を使う。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { afterEach, describe, mock } from 'node:test';
import {
  generatePat,
  hashPat,
  RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
  RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT,
  RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
  RATE_LIMIT_UPLOAD_SIGN_LIMIT,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { documentsRouter } from '../src/routes/documents.ts';
import { uploadRouter } from '../src/routes/upload.ts';
import type { AppEnv } from '../src/types.ts';

/** 送信元の IP を要求ごとに変えるための連番。 */
let clientNumber = 0;

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、API を呼ぶ手段を返す。
 */
function createApi() {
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
  } as unknown as D1Database;

  const app = new Hono<AppEnv>();
  app.route('/api/upload', uploadRouter);
  app.route('/api/documents', documentsRouter);
  const env = {
    DB: db,
    BUCKET: { head: async () => null },
    CLOUDFLARE_ACCOUNT_ID: 'dummyaccount',
    R2_ACCESS_KEY_ID: 'dummy',
    R2_SECRET_ACCESS_KEY: 'dummy',
    R2_BUCKET_NAME: 'patto-md-r2',
    TURNSTILE_SECRET_KEY: 'dummy',
  };

  /** 指定の利用者の PAT を発行して返す。 */
  const issuePat = async (userId: string) => {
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
        '["documents:write"]',
        new Date().toISOString(),
      );
    return token;
  };

  /** 毎回別の IP から、指定の認証ヘッダーで要求を送る。 */
  const send = (
    method: string,
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) => {
    clientNumber++;
    return app.request(
      path,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `203.0.113.${clientNumber % 250}`,
          'x-turnstile-token': 'dummy',
          ...headers,
        },
        body: JSON.stringify(body),
      },
      env,
    );
  };

  return { issuePat, send };
}

/** Bearer トークンの認証ヘッダーを返す。 */
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** 本文 1 件の署名の要求。 */
const signBody = {
  files: [{ name: 'content.md', size: 1, type: 'text/markdown' }],
};

/** 登録の要求。実体が無いため、制限を超えなければ 400 になる。 */
const commitBody = {
  title: '回数の検査',
  contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
  expiration: '7days',
};

/** 更新の要求。文書が無いため、制限を超えなければ 404 になる。 */
const updateBody = {
  title: '回数の検査',
  contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
  attachments: [],
};

describe('PAT の利用者ごとの回数の制限', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  /** 指定の回数だけ送り、応答の状態の一覧を返す。 */
  const sendTimes = async (
    times: number,
    request: () => Response | Promise<Response>,
  ): Promise<number[]> => {
    const statuses: number[] = [];
    for (let index = 0; index < times; index++) {
      statuses.push((await request()).status);
    }
    return statuses;
  };

  for (const [name, limit, method, path, body] of [
    [
      '署名',
      RATE_LIMIT_UPLOAD_SIGN_LIMIT,
      'POST',
      '/api/upload/sign',
      signBody,
    ],
    [
      '登録',
      RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
      'POST',
      '/api/documents',
      commitBody,
    ],
    [
      '更新',
      RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
      'PUT',
      '/api/documents/AbCdEf123456',
      updateBody,
    ],
    [
      '整理',
      RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT,
      'PATCH',
      '/api/documents/AbCdEf123456/organize',
      { tags: [] },
    ],
  ] as const) {
    test(`同じ PAT の利用者の${name}は、IP を変えても上限を超えると 429。`, async () => {
      mock.method(console, 'error', () => {});
      const api = createApi();
      const token = await api.issuePat(`github:${name}-user`);

      const statuses = await sendTimes(limit + 1, () =>
        api.send(method, path, body, bearer(token)),
      );

      assert.ok(
        statuses.slice(0, limit).every((status) => status !== 429),
        statuses.join(','),
      );
      assert.equal(statuses[limit], 429);
    });

    test(`別の PAT の利用者の${name}は、回数を分けて数える。`, async () => {
      mock.method(console, 'error', () => {});
      const api = createApi();
      const first = await api.issuePat(`github:${name}-first`);
      const second = await api.issuePat(`github:${name}-second`);

      await sendTimes(limit, () => api.send(method, path, body, bearer(first)));
      const res = await api.send(method, path, body, bearer(second));

      assert.notEqual(res.status, 429);
    });
  }

  test('PAT の無い要求は、IP を変えれば利用者の単位では数えない。', async () => {
    const api = createApi();

    const statuses = await sendTimes(RATE_LIMIT_DOCUMENT_COMMIT_LIMIT + 1, () =>
      api.send('POST', '/api/documents', commitBody),
    );

    assert.ok(
      statuses.every((status) => status !== 429),
      statuses.join(','),
    );
  });

  test('無効な PAT の要求は、利用者の単位で数えずに 401 で拒否。', async () => {
    const api = createApi();
    const invalid = generatePat();

    const statuses = await sendTimes(RATE_LIMIT_DOCUMENT_COMMIT_LIMIT + 1, () =>
      api.send('POST', '/api/documents', commitBody, bearer(invalid)),
    );

    assert.ok(
      statuses.every((status) => status === 401),
      statuses.join(','),
    );
  });
});
