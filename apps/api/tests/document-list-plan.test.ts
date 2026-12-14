/**
 * 一覧 (`GET /api/documents`) の、ページを取り出す問い合わせの実行計画と、並び順の検査。
 *
 * 実際に発行した SQL と束縛値を記録し、SQLite の `EXPLAIN QUERY PLAN` で、
 * 公開一覧が作成日時の索引で先頭だけを読み、一時的な並べ替えを使わないこと、
 * フォルダを指定した一覧が、公開一覧の索引ではなくフォルダの索引を使うことを確かめる。
 * 総件数の問い合わせは対象にしない。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { DocumentListResponse } from '@patto-md/shared';
import { Hono } from 'hono';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 発行した問い合わせの記録。 */
interface RecordedQuery {
  sql: string;
  params: unknown[];
}

/** `prepare` と `bind` を通った問い合わせを記録する D1 の包み。 */
function recordQueries(db: D1Database) {
  const queries: RecordedQuery[] = [];
  const wrapped = {
    prepare(sql: string) {
      const statement = db.prepare(sql);
      return {
        bind(...params: unknown[]) {
          queries.push({ sql, params });
          return statement.bind(...params);
        },
        first: () => statement.first(),
        all: () => statement.all(),
        run: () => statement.run(),
      };
    },
    batch: (statements: D1PreparedStatement[]) => db.batch(statements),
  } as unknown as D1Database;
  return { db: wrapped, queries };
}

function createApi() {
  const { db, sqlite } = createSqliteD1();
  const recorded = recordQueries(db);
  const bucket = { get: async () => ({ text: async () => '# 本文' }) };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: recorded.db, BUCKET: bucket, JWT_SECRET: 'plan-test' };

  let sequence = 0;
  const seedFolder = (id: string) => {
    sqlite
      .prepare(
        `INSERT INTO folders (id, slug, title, visibility, owner_user_id, owner_provider)
         VALUES (?, ?, ?, 'public', 'owner', 'github')`,
      )
      .run(id, `slug-${id}`, `フォルダ ${id}`);
  };
  const seedDocument = (
    id: string,
    options: {
      visibility?: string;
      folderId?: string | null;
      createdAt?: string;
    } = {},
  ) => {
    sequence++;
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, visibility, content_r2_key, owner_user_id, owner_provider, folder_id, created_at)
         VALUES (?, ?, ?, ?, 'owner', 'github', ?, ?)`,
      )
      .run(
        id,
        `題名 ${id}`,
        options.visibility ?? 'public',
        `exp-7d/uploads/${id}/content.md`,
        options.folderId ?? null,
        options.createdAt ??
          new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
      );
  };
  const seedAttachments = (documentId: string, count: number) => {
    for (let index = 0; index < count; index++) {
      sqlite
        .prepare(
          `INSERT INTO attachments (id, document_id, file_name, r2_key, file_size, mime_type)
           VALUES (?, ?, ?, ?, 1, 'image/png')`,
        )
        .run(
          `${documentId}-a${index}`,
          documentId,
          `a${index}.png`,
          `exp-7d/uploads/${documentId}/a${index}.png`,
        );
    }
  };

  const list = (query: string) =>
    app.request(`/api/documents?${query}`, {}, env);

  /** 直前の一覧の、ページを取り出す問い合わせの実行計画を返す。 */
  const pagePlan = () => {
    const page = recorded.queries.findLast((query) =>
      query.sql.includes('ORDER BY d.created_at DESC'),
    );
    assert.ok(page, 'ページを取り出す問い合わせが記録されていません。');
    return sqlite
      .prepare(`EXPLAIN QUERY PLAN ${page.sql}`)
      .all(...(page.params as never[]))
      .map((row) => String(row.detail));
  };

  return {
    seedDocument,
    seedFolder,
    seedAttachments,
    list,
    pagePlan,
    queries: recorded.queries,
  };
}

describe('公開一覧の実行計画', () => {
  test('作成日時の索引で先頭だけを読み、一時的な並べ替えを使わない。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01');
    const res = await api.list('');
    assert.equal(res.status, 200);
    const plan = api.pagePlan();
    assert.ok(
      plan.some((detail) => detail.includes('idx_documents_public_feed')),
      `作成日時の索引を使っていません: ${plan.join(' / ')}`,
    );
    assert.ok(
      !plan.some((detail) => detail.includes('TEMP B-TREE')),
      `一時的な並べ替えを使っています: ${plan.join(' / ')}`,
    );
    assert.ok(
      plan.some((detail) => detail.includes('idx_attachments_document')),
      `添付の索引を使っていません: ${plan.join(' / ')}`,
    );
  });

  test('フォルダを指定した一覧は、フォルダの索引を使い、公開一覧の索引を使わない。', async () => {
    const api = createApi();
    api.seedFolder('fld000000001');
    api.seedDocument('docAaaaaaa01', { folderId: 'fld000000001' });
    const res = await api.list('folder=slug-fld000000001');
    assert.equal(res.status, 200);
    const plan = api.pagePlan();
    assert.ok(
      plan.some((detail) => detail.includes('idx_documents_folder')),
      `フォルダの索引を使っていません: ${plan.join(' / ')}`,
    );
    assert.ok(
      !plan.some((detail) => detail.includes('idx_documents_public_feed')),
      `公開一覧の索引を使っています: ${plan.join(' / ')}`,
    );
  });
});

describe('公開一覧の項目', () => {
  test('添付の件数を、文書ごとに数える。添付の無い文書は 0 件。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01');
    api.seedDocument('docAaaaaaa02');
    api.seedDocument('docAaaaaaa03');
    api.seedAttachments('docAaaaaaa01', 3);
    api.seedAttachments('docAaaaaaa03', 1);
    const body = (await (await api.list('')).json()) as DocumentListResponse;
    const counts = Object.fromEntries(
      body.items.map((item) => [item.id, item.attachmentCount]),
    );
    assert.deepEqual(counts, {
      docAaaaaaa01: 3,
      docAaaaaaa02: 0,
      docAaaaaaa03: 1,
    });
  });

  test('新着順に返し、ページを送ると続きを返す。', async () => {
    const api = createApi();
    for (let index = 1; index <= 5; index++) {
      api.seedDocument(`docAaaaaaa0${index}`);
    }
    const first = (await (
      await api.list('limit=2&page=1')
    ).json()) as DocumentListResponse;
    const second = (await (
      await api.list('limit=2&page=2')
    ).json()) as DocumentListResponse;
    assert.deepEqual(
      first.items.map((item) => item.id),
      ['docAaaaaaa05', 'docAaaaaaa04'],
    );
    assert.deepEqual(
      second.items.map((item) => item.id),
      ['docAaaaaaa03', 'docAaaaaaa02'],
    );
    assert.equal(first.total, 5);
    assert.equal(first.totalPages, 3);
  });

  test('作成日時が同じ文書は ID の昇順に並べ、ページをまたいでも重複と欠落が無い。', async () => {
    const api = createApi();
    const sameTime = '2026-02-01T00:00:00.000Z';
    for (const id of [
      'docCccccccc3',
      'docAaaaaaaa1',
      'docEeeeeeee5',
      'docBbbbbbbb2',
      'docDddddddd4',
    ]) {
      api.seedDocument(id, { createdAt: sameTime });
    }
    api.seedDocument('docNewest0001', {
      createdAt: '2026-03-01T00:00:00.000Z',
    });
    const ids: string[] = [];
    for (const page of [1, 2, 3]) {
      const body = (await (
        await api.list(`limit=2&page=${page}`)
      ).json()) as DocumentListResponse;
      ids.push(...body.items.map((item) => item.id));
    }
    assert.deepEqual(ids, [
      'docNewest0001',
      'docAaaaaaaa1',
      'docBbbbbbbb2',
      'docCccccccc3',
      'docDddddddd4',
      'docEeeeeeee5',
    ]);
  });
});
