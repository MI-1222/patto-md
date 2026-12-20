/**
 * 文書の一覧 (`GET /api/documents`) における、保護文書の概要の扱いの検査。
 *
 * 概要 (`description`) は本文の冒頭を含むため、
 * パスコードを確認しない一覧では保護文書の分を返さない。
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  type DocumentListResponse,
  type DocumentVisibility,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';

const JWT_SECRET = 'test-jwt-secret-for-document-list-12345';
const OWNER_ID = '1000';

/** 全マイグレーションを適用した SQLite を D1 の形で包み、一覧の API を呼ぶ手段を返す。 */
function createApi() {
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
          return sqlite.prepare(query).get(...params) ?? null;
        },
        async all() {
          return { results: sqlite.prepare(query).all(...params) };
        },
      };
    },
  } as unknown as D1Database;

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, JWT_SECRET };

  /** 概要を持つ公開中の文書を 1 件登録する。所有者は固定とする。 */
  const insertDocument = (id: string, visibility: DocumentVisibility) => {
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, description, visibility, content_r2_key,
            owner_user_id, owner_provider, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'github', ?)`,
      )
      .run(
        id,
        `${visibility} の文書`,
        `${visibility} の概要`,
        visibility,
        `permanent/uploads/${id}/content.md`,
        OWNER_ID,
        new Date(Date.UTC(2026, 0, 1)).toISOString(),
      );
  };

  /** 一覧を取得する。 */
  const list = (query: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents?${query}`, { headers }, env);

  return { insertDocument, list };
}

/** 一覧の応答を、ID から概要を引ける形に変換する。 */
async function descriptionsById(response: Response) {
  const body = (await response.json()) as DocumentListResponse;
  return Object.fromEntries(
    body.items.map((item) => [item.id, item.description]),
  );
}

const PUBLIC_ID = 'publicdoc001';
const UNLISTED_ID = 'unlisteddoc1';
const PROTECTED_ID = 'protecteddoc';

describe('一覧における保護文書の概要', () => {
  test('ids を指定した一覧が保護文書の概要を返さず、共有キャッシュを禁止することを確認。', async () => {
    const api = createApi();
    api.insertDocument(PUBLIC_ID, 'public');
    api.insertDocument(UNLISTED_ID, 'unlisted');
    api.insertDocument(PROTECTED_ID, 'protected');

    const response = await api.list(
      `ids=${PUBLIC_ID},${UNLISTED_ID},${PROTECTED_ID}`,
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await descriptionsById(response), {
      [PUBLIC_ID]: 'public の概要',
      [UNLISTED_ID]: 'unlisted の概要',
      [PROTECTED_ID]: null,
    });
    assert.equal(
      response.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
  });

  test('保護文書を含まない ids の一覧は、共有キャッシュを許可することを確認。', async () => {
    const api = createApi();
    api.insertDocument(PUBLIC_ID, 'public');
    api.insertDocument(UNLISTED_ID, 'unlisted');
    api.insertDocument(PROTECTED_ID, 'protected');

    const response = await api.list(`ids=${PUBLIC_ID},${UNLISTED_ID}`);

    assert.equal(response.status, 200);
    assert.equal(
      response.headers.get('Cache-Control'),
      'public, max-age=10, s-maxage=30',
    );
  });

  test('所有者の一覧 (mine=true) は保護文書の概要を返すことを確認。', async () => {
    const api = createApi();
    api.insertDocument(PROTECTED_ID, 'protected');
    const { token } = await createSessionToken(
      {
        provider: 'github',
        providerUserId: OWNER_ID,
        username: 'owner',
        avatarUrl: null,
      },
      JWT_SECRET,
    );

    const response = await api.list('mine=true', {
      Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}`,
    });

    assert.equal(response.status, 200);
    assert.deepEqual(await descriptionsById(response), {
      [PROTECTED_ID]: 'protected の概要',
    });
  });
});
