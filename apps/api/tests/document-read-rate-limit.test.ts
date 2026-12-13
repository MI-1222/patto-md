/**
 * 文書の閲覧と一覧の取得に掛ける、IP 単位のレート制限の検査。
 *
 * Web の SSR は Service Binding で API を呼び、クライアントの IP を渡さない。
 * そのため、`cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
 */

import assert from 'node:assert/strict';
import test, { afterEach, describe, mock } from 'node:test';
import {
  RATE_LIMIT_DOCUMENT_LIST_LIMIT,
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

/** 形式が正しく、存在しない文書の ID。 */
const MISSING_ID = 'AbCdEf123456';

/** 何も返さない D1。ハンドラーまで届いた要求は、404 か 500 で終わる。 */
const emptyDb = {
  prepare: () => {
    const statement = {
      bind: () => statement,
      first: async () => null,
      all: async () => ({ results: [] }),
    };
    return statement;
  },
} as unknown as D1Database;

/** 試験ごとに IP が重ならないようにするための連番。 */
let testNumber = 0;

/**
 * 文書のルーターを呼ぶ手段と、試験専用の IP を返す。
 *
 * @returns 要求を送る関数と、その試験で使う IP。
 */
function createClient() {
  testNumber += 1;
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const ip = `198.51.100.${testNumber}`;

  return {
    ip,
    get: (path: string, clientIp: string | null = ip) =>
      app.request(
        `/api/documents${path}`,
        { headers: clientIp ? { 'cf-connecting-ip': clientIp } : {} },
        { DB: emptyDb } as unknown as AppEnv['Bindings'],
      ),
  };
}

describe('文書の閲覧と一覧のレート制限', () => {
  afterEach(() => {
    mock.restoreAll();
  });

  test('閲覧は、上限までは通し、超えた要求を 429 で拒否。', async () => {
    const { get } = createClient();

    for (let count = 0; count < RATE_LIMIT_DOCUMENT_VIEW_LIMIT; count++) {
      const res = await get(`/${MISSING_ID}`);
      assert.strictEqual(res.status, 404, `${count + 1} 回目`);
    }

    const rejected = await get(`/${MISSING_ID}`);
    assert.strictEqual(rejected.status, 429);
    assert.ok(rejected.headers.get('Retry-After'));
  });

  test('一覧は、上限までは通し、超えた要求を 429 で拒否。', async () => {
    mock.method(console, 'error', () => {});
    const { get } = createClient();

    for (let count = 0; count < RATE_LIMIT_DOCUMENT_LIST_LIMIT; count++) {
      const res = await get('');
      assert.notStrictEqual(res.status, 429, `${count + 1} 回目`);
    }

    const rejected = await get('');
    assert.strictEqual(rejected.status, 429);
  });

  test('閲覧と一覧は、別々に数える。', async () => {
    mock.method(console, 'error', () => {});
    const { get } = createClient();

    for (let count = 0; count < RATE_LIMIT_DOCUMENT_LIST_LIMIT + 1; count++) {
      await get('');
    }

    const view = await get(`/${MISSING_ID}`);
    assert.strictEqual(view.status, 404);
  });

  test('IP が異なる要求は、別々に数える。', async () => {
    const { get, ip } = createClient();

    for (let count = 0; count <= RATE_LIMIT_DOCUMENT_VIEW_LIMIT; count++) {
      await get(`/${MISSING_ID}`, ip);
    }

    const other = await get(`/${MISSING_ID}`, `${ip}0`);
    assert.strictEqual(other.status, 404);
  });

  test('`cf-connecting-ip` が無い要求 (Service Binding 経由) は、数えない。', async () => {
    mock.method(console, 'error', () => {});
    const { get } = createClient();
    const attempts =
      Math.max(RATE_LIMIT_DOCUMENT_VIEW_LIMIT, RATE_LIMIT_DOCUMENT_LIST_LIMIT) +
      10;

    for (let count = 0; count < attempts; count++) {
      const view = await get(`/${MISSING_ID}`, null);
      assert.strictEqual(view.status, 404, `閲覧 ${count + 1} 回目`);
      const list = await get('', null);
      assert.notStrictEqual(list.status, 429, `一覧 ${count + 1} 回目`);
    }
  });
});
