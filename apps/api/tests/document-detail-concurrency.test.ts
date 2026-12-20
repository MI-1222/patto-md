/**
 * 文書の詳細 (`GET /api/documents/:id`) の、添付の一覧と本文の取得の並行の検査。
 *
 * 添付の一覧の取得と、R2 の本文の取得は独立しているため、並行して始める。
 * 両方が失敗した場合は、取得の順序によらず、添付の失敗を先に返す。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { Hono } from 'hono';
import { documentsRouter } from '../src/routes/documents/index.ts';
import type { AppEnv } from '../src/types.ts';
import { insertDocumentRow } from './helpers/document-rows.ts';
import { nextClientIp } from './helpers/request.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 試験用の文書の ID。 */
const DOCUMENT_ID = 'abc123456789';

/** 取得の失敗を起こす対象。 */
interface Failures {
  /** `true` の場合、添付の一覧の取得を失敗させる。 */
  attachments?: boolean;
  /** `true` の場合、R2 の本文の読み込みを失敗させる。 */
  content?: boolean;
}

/** 文書を 1 件登録した環境を作り、詳細の取得と、取得の開始の記録を返す。 */
function createApi(failures: Failures = {}) {
  /** 取得を始めた順の記録。 */
  const events: string[] = [];
  const { db, sqlite } = createSqliteD1({
    latencyMs: 10,
    onQuery: (query) => {
      if (query.includes('FROM attachments')) {
        events.push('attachments');
        if (failures.attachments) {
          throw new Error('添付の取得の失敗を模した例外。');
        }
      }
    },
  });
  insertDocumentRow(sqlite, {
    id: DOCUMENT_ID,
    title: '題名',
    content_r2_key: 'exp-7d/uploads/doc/index.md',
    status: 'published',
  });

  const encoder = new TextEncoder();
  const bucket = {
    get: async () => {
      events.push('r2');
      const bytes = encoder.encode('# 本文');
      return {
        size: bytes.byteLength,
        text: async () => {
          if (failures.content) {
            throw new Error('本文の読み込みの失敗を模した例外。');
          }
          return '# 本文';
        },
        arrayBuffer: async () => bytes.buffer,
      };
    },
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET: 'test-jwt-secret' };

  const read = () =>
    app.request(
      `/api/documents/${DOCUMENT_ID}`,
      { headers: { 'cf-connecting-ip': nextClientIp() } },
      env,
    );
  return { read, events };
}

describe('文書の詳細の取得の並行', () => {
  test('添付の一覧の取得が実行される前に、本文の取得を始めること。', async () => {
    const { read, events } = createApi();

    const res = await read();

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(events, ['r2', 'attachments']);
  });

  test('本文の取得だけが失敗した場合は、本文の失敗の応答を返すこと。', async () => {
    const { read } = createApi({ content: true });

    const res = await read();

    assert.strictEqual(res.status, 500);
    assert.deepStrictEqual(await res.json(), {
      error: { message: 'ドキュメント本文の読み込みに失敗しました。' },
    });
  });

  test('添付の取得だけが失敗した場合は、添付の失敗の応答を返すこと。', async () => {
    const { read } = createApi({ attachments: true });

    const res = await read();

    assert.strictEqual(res.status, 500);
    assert.deepStrictEqual(await res.json(), {
      error: { message: '添付ファイルの参照に失敗しました。' },
    });
  });

  test('添付と本文の両方が失敗した場合は、添付の失敗の応答を先に返すこと。', async () => {
    const { read } = createApi({ attachments: true, content: true });

    const res = await read();

    assert.strictEqual(res.status, 500);
    assert.deepStrictEqual(await res.json(), {
      error: { message: '添付ファイルの参照に失敗しました。' },
    });
  });
});
