/**
 * `ids` を指定した文書の一覧 (`GET /api/documents?ids=`) の件数の境界の検査。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe } from 'node:test';
import type { DocumentListResponse } from '@patto-md/shared';
import { Hono } from 'hono';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

/** D1 が 1 つのクエリで受け付ける bind 変数の上限。 */
const D1_MAX_BOUND_PARAMETERS = 100;

/**
 * 全マイグレーションを適用した SQLite を D1 の形で包み、一覧の API を呼ぶ手段を返す。
 *
 * D1 と同じく、bind 変数が上限を超えるクエリは実行時に失敗させる。
 * SQLite の既定の上限は D1 よりはるかに大きく、そのままでは境界を再現できないためである。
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
      const statement = () => {
        if (params.length > D1_MAX_BOUND_PARAMETERS) {
          throw new Error('D1_ERROR: too many SQL variables: SQLITE_ERROR');
        }
        return sqlite.prepare(query);
      };
      return {
        bind(...values: SQLInputValue[]) {
          params = values;
          return this;
        },
        async first() {
          return statement().get(...params) ?? null;
        },
        async all() {
          return { results: statement().all(...params) };
        },
      };
    },
  } as unknown as D1Database;

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db };

  /** 公開中の文書を 1 件登録する。作成日時は番号の順に新しくする。 */
  const insertDocument = (id: string, index: number) => {
    sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(
        id,
        `文書 ${index}`,
        `permanent/uploads/${id}/content.md`,
        new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      );
  };

  /** `ids` を指定して一覧を取得する。 */
  const list = (ids: string[], query = '') =>
    app.request(`/api/documents?ids=${ids.join(',')}${query}`, {}, env);

  return { insertDocument, list };
}

/** 番号から Slug の形式 (英数字 12 文字) の ID を作る。 */
function slugOf(index: number): string {
  return `doc${String(index).padStart(9, '0')}`;
}

describe('ids を指定した一覧の件数の境界', () => {
  test('ids を 100 件指定した一覧が 200 で、該当する文書を新しい順に返すことを確認。', async () => {
    const api = createApi();
    const ids = Array.from({ length: 100 }, (_, index) => slugOf(index));
    ids.forEach((id, index) => api.insertDocument(id, index));
    api.insertDocument(slugOf(100), 100);

    const response = await api.list(ids, '&limit=50&page=2');

    assert.equal(response.status, 200);
    const body = (await response.json()) as DocumentListResponse;
    assert.equal(body.hasNext, false);
    assert.equal(body.page, 2);
    assert.deepEqual(
      body.items.map((item) => item.id),
      ids.slice(0, 50).reverse(),
    );
  });

  test('ids を 101 件指定した一覧が 400 を返すことを確認。', async () => {
    const api = createApi();
    const ids = Array.from({ length: 101 }, (_, index) => slugOf(index));

    const response = await api.list(ids);

    assert.equal(response.status, 400);
    const body = (await response.json()) as { error: { message: string } };
    assert.equal(
      body.error.message,
      '一度に指定できるドキュメントIDは100件までです。',
    );
  });

  test('形式の不正な ID は上限の件数に含めないことを確認。', async () => {
    const api = createApi();
    const ids = Array.from({ length: 100 }, (_, index) => slugOf(index));
    ids.forEach((id, index) => api.insertDocument(id, index));

    const response = await api.list([...ids, 'invalid-id'], '&limit=50');

    assert.equal(response.status, 200);
    const body = (await response.json()) as DocumentListResponse;
    assert.equal(body.items.length, 50);
    assert.equal(body.hasNext, true);
  });

  test('重複を除いて 100 件以内の ids は上限を超えないものとして扱うことを確認。', async () => {
    const api = createApi();
    const ids = Array.from({ length: 100 }, (_, index) => slugOf(index));
    ids.forEach((id, index) => api.insertDocument(id, index));

    const response = await api.list([...ids, ids[0]], '&limit=50');

    assert.equal(response.status, 200);
    const body = (await response.json()) as DocumentListResponse;
    assert.equal(body.items.length, 50);
    assert.equal(body.hasNext, true);
  });
});
