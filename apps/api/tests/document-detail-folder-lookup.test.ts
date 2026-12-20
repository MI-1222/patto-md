/**
 * 文書の詳細 (`GET /api/documents/:id`) が発行する、フォルダの問い合わせの検査。
 *
 * フォルダの実効の公開範囲は、文書の取得と同じ問い合わせで引く。
 * フォルダの行を全列で引き直すのは、パスコード保護のフォルダに所属する文書だけである。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { generateCapabilityToken, hashToken } from '@patto-md/shared';
import { Hono } from 'hono';
import { documentsRouter } from '../src/routes/documents/index.ts';
import type { AppEnv } from '../src/types.ts';
import { insertDocumentRow } from './helpers/document-rows.ts';
import { insertTopLevelFolder } from './helpers/folder-rows.ts';
import { nextClientIp } from './helpers/request.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 試験用の文書の ID。 */
const DOCUMENT_ID = 'abc123456789';

/** 試験用のフォルダの ID。 */
const FOLDER_ID = 'folder-1';

/** 文書とフォルダを登録した環境を作る。 */
async function createApi(options: {
  /** フォルダの公開範囲。`null` の場合は、フォルダに所属しない文書にする。 */
  folderVisibility: 'public' | 'unlisted' | 'protected' | null;
  /** `true` の場合、存在しないフォルダに所属する文書にする。 */
  missingFolder?: boolean;
}) {
  /** 発行した D1 の問い合わせの文。 */
  const queries: string[] = [];
  const { db, sqlite } = createSqliteD1({
    onQuery: (query) => {
      queries.push(query);
    },
  });
  if (options.folderVisibility !== null) {
    insertTopLevelFolder(sqlite, {
      id: FOLDER_ID,
      slug: 'folder-1',
      title: 'フォルダ',
      visibility: options.folderVisibility,
      passcodeHash: options.folderVisibility === 'protected' ? 'a:b' : null,
      ownerUserId: 'owner-a',
      ownerProvider: 'github',
      editTokenHash: await hashToken(generateCapabilityToken('edit')),
    });
  }
  if (options.missingFolder) {
    sqlite.exec('PRAGMA foreign_keys = OFF');
  }
  insertDocumentRow(sqlite, {
    id: DOCUMENT_ID,
    title: '題名',
    content_r2_key: 'exp-7d/uploads/doc/index.md',
    status: 'published',
    folder_id: options.missingFolder
      ? 'folder-missing'
      : options.folderVisibility === null
        ? null
        : FOLDER_ID,
  });

  const bytes = new TextEncoder().encode('# 本文');
  const bucket = {
    get: async () => ({
      size: bytes.byteLength,
      text: async () => '# 本文',
      arrayBuffer: async () => bytes.buffer,
    }),
  };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET: 'test-jwt-secret' };

  const read = async () => {
    queries.length = 0;
    return app.request(
      `/api/documents/${DOCUMENT_ID}`,
      { headers: { 'cf-connecting-ip': nextClientIp() } },
      env,
    );
  };
  /** フォルダの行を全列で引いた回数を返す。 */
  const folderLookupCount = () =>
    queries.filter((query) => /FROM folders WHERE id = \?/.test(query)).length;
  return { read, queries, folderLookupCount };
}

describe('文書の詳細のフォルダの問い合わせ', () => {
  for (const visibility of ['public', 'unlisted'] as const) {
    test(`${visibility} のフォルダの文書は、フォルダの行を引き直さずに取得すること。`, async () => {
      const { read, folderLookupCount } = await createApi({
        folderVisibility: visibility,
      });

      const res = await read();

      assert.strictEqual(res.status, 200);
      assert.strictEqual(folderLookupCount(), 0);
    });
  }

  test('パスコード保護のフォルダの文書は、フォルダの行を引き直して認可を判定すること。', async () => {
    const { read, folderLookupCount } = await createApi({
      folderVisibility: 'protected',
    });

    const res = await read();

    assert.strictEqual(res.status, 401);
    assert.strictEqual(folderLookupCount(), 1);
  });

  test('フォルダに所属しない文書は、フォルダを問い合わせずに取得すること。', async () => {
    const { read, folderLookupCount } = await createApi({
      folderVisibility: null,
    });

    const res = await read();

    assert.strictEqual(res.status, 200);
    assert.strictEqual(folderLookupCount(), 0);
  });

  test('所属するフォルダの行が無い文書は、存在しない文書として 404 を返すこと。', async () => {
    const { read } = await createApi({
      folderVisibility: null,
      missingFolder: true,
    });

    const res = await read();

    assert.strictEqual(res.status, 404);
  });
});
