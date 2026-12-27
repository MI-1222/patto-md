/**
 * 一覧 (`GET /api/documents`) の、ページを取り出す問い合わせの実行計画と、並び順の検査。
 *
 * 実際に発行した SQL と束縛値を記録し、SQLite の `EXPLAIN QUERY PLAN` で、
 * 公開一覧が作成日時の索引で先頭だけを読み、一時的な並べ替えを使わないこと、
 * フォルダを指定した一覧が、公開一覧の索引ではなくフォルダの索引を使うことを確かめる。
 * タグを指定した公開一覧は、タグの索引から先頭だけを読み、文書の全件走査も一時的な並べ替えも使わないこと、
 * 駆動に使わない経路 (OR の式、フォルダ、ID の指定) が従来の問い合わせのままであることも確かめる。
 * 所有文書の一覧 (`mine=true` と MCP) が、所有者の索引を使うことも確かめる。
 * 総件数は数えず、次のページの有無 (`hasNext`) を、1 件多く読んで判定することも確かめる。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { DocumentListResponse } from '@patto-md/shared';
import { Hono } from 'hono';
import { listManagedDocuments } from '../src/lib/documents/managed-documents.ts';
import { documentsRouter } from '../src/routes/documents/index.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';
import { insertTopLevelFolder } from './helpers/folder-rows.ts';
import { createSessionCookie } from './helpers/session.ts';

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
    insertTopLevelFolder(sqlite, {
      id,
      slug: `slug-${id}`,
      title: `フォルダ ${id}`,
      ownerUserId: 'owner',
      ownerProvider: 'github',
    });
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

  const seedTags = (documentId: string, tags: string[]) => {
    for (const tag of tags) {
      const result = sqlite
        .prepare(
          `INSERT INTO document_tags (document_id, tag, doc_created_at)
           SELECT ?, ?, created_at FROM documents WHERE id = ?`,
        )
        .run(documentId, tag, documentId);
      assert.equal(Number(result.changes), 1, '文書が存在しません。');
    }
  };

  const list = (query: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents?${query}`, { headers }, env);

  /** 直前の一覧の、ページを取り出す問い合わせの実行計画を返す。 */
  const pagePlan = () => {
    const page = recorded.queries.findLast((query) =>
      query.sql.includes('LIMIT ? OFFSET ?'),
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
    seedTags,
    sqlite,
    db: recorded.db,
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

describe('所有文書の一覧の実行計画', () => {
  /** 所有者の索引で引き、文書の表を全件走査しないことを確かめる。 */
  const assertOwnerIndex = (plan: string[]) => {
    assert.ok(
      plan.some((detail) =>
        detail.includes(
          'idx_documents_owner_status_expiry (owner_provider=? AND owner_user_id=?',
        ),
      ),
      plan.join('\n'),
    );
    assert.ok(
      !plan.some((detail) => /^SCAN d\b/.test(detail)),
      plan.join('\n'),
    );
  };

  test('自分の文書の一覧 (mine=true) は、所有者の索引を使う。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01');

    const res = await api.list(
      'mine=true',
      await createSessionCookie('plan-test')('owner'),
    );

    assert.equal(res.status, 200);
    const { items } = (await res.json()) as DocumentListResponse;
    assert.deepEqual(
      items.map((item) => item.id),
      ['docAaaaaaa01'],
    );
    assertOwnerIndex(api.pagePlan());
  });

  test('MCP の文書の一覧は、所有者の索引を使う。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01');

    const { rows } = await listManagedDocuments(api.db, {
      owner: { ownerProvider: 'github', ownerUserId: 'owner' },
      now: new Date(),
      page: 1,
      limit: 20,
    });

    assert.deepEqual(
      rows.map((row) => row.id),
      ['docAaaaaaa01'],
    );
    assertOwnerIndex(api.pagePlan());
  });
});

describe('題名の検索 (q) の実行計画', () => {
  test('フォルダを指定した検索は、フォルダの索引で範囲を絞ってから題名を照合する。', async () => {
    const api = createApi();
    api.seedFolder('fld000000001');
    api.seedDocument('docAaaaaaa01', { folderId: 'fld000000001' });
    api.seedDocument('docAaaaaaa02', { folderId: 'fld000000001' });
    // 題名は「題名 <id>」。末尾の ID で、片方だけに一致させる。
    const res = await api.list('folder=slug-fld000000001&q=aaaaaa01');
    assert.equal(res.status, 200);
    const body = (await res.json()) as DocumentListResponse;
    assert.deepEqual(
      body.items.map((item) => item.id),
      ['docAaaaaaa01'],
    );
    const plan = api.pagePlan();
    assert.ok(
      plan.some((detail) => detail.includes('idx_documents_folder')),
      `フォルダの索引を使っていません: ${plan.join(' / ')}`,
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
    assert.equal(first.hasNext, true);
    assert.equal(second.hasNext, true);
  });

  test('存在しないフォルダと、形式が不正な ids だけの指定は、空の一覧と、次のページが無いことを返す。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01');
    for (const query of ['folder=no-such-folder', 'ids=invalid-id,x']) {
      const body = (await (
        await api.list(query)
      ).json()) as DocumentListResponse;
      assert.deepEqual(body.items, [], query);
      assert.equal(body.hasNext, false, query);
      assert.equal(body.page, 1, query);
    }
  });

  test('次のページの有無を、1 件多く読んで判定し、総件数は数えない。', async () => {
    const api = createApi();
    for (let index = 1; index <= 4; index++) {
      api.seedDocument(`docAaaaaaa0${index}`);
    }
    const exact = (await (
      await api.list('limit=4')
    ).json()) as DocumentListResponse;
    assert.equal(exact.items.length, 4);
    assert.equal(exact.hasNext, false, '件数がちょうどでも、次は無い。');
    const page = api.queries.findLast((query) =>
      query.sql.includes('LIMIT ? OFFSET ?'),
    );
    assert.ok(page);
    assert.deepEqual(page.params.slice(-2), [5, 0], '1 件多く読んでいません。');
    assert.ok(
      !api.queries.some((query) => query.sql.includes('COUNT(*) AS total')),
      '総件数を数えています。',
    );
    const more = (await (
      await api.list('limit=3')
    ).json()) as DocumentListResponse;
    assert.equal(more.items.length, 3);
    assert.equal(more.hasNext, true);
    const beyond = (await (
      await api.list('limit=3&page=3')
    ).json()) as DocumentListResponse;
    assert.deepEqual(beyond.items, []);
    assert.equal(beyond.hasNext, false);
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

describe('タグを指定した公開一覧の実行計画', () => {
  /** 多くの文書に付くタグ `other` と、1 件だけに付く `memo design` を用意する。 */
  function seedCrowd() {
    const api = createApi();
    for (let index = 1; index <= 30; index++) {
      const id = `docOther${String(index).padStart(4, '0')}`;
      api.seedDocument(id);
      api.seedTags(id, ['other']);
    }
    api.seedDocument('docMemo000001', {
      createdAt: '2025-01-01T00:00:00.000Z',
    });
    api.seedTags('docMemo000001', ['memo', 'design']);
    return api;
  }

  for (const [name, query] of [
    ['稀なタグ 1 件', 'memo'],
    ['多くの文書に付くタグ 1 件', 'other'],
    ['AND の式', 'memo design'],
    ['AND と除外の式', 'memo -draft'],
  ] as const) {
    test(`${name}は、タグの索引から先頭だけを読み、文書の全件走査も一時的な並べ替えもしない。`, async () => {
      const api = seedCrowd();
      const res = await api.list(`tag=${encodeURIComponent(query)}`);
      assert.equal(res.status, 200);
      const plan = api.pagePlan();
      assert.ok(
        plan.some((detail) =>
          /^SEARCH dt USING (COVERING )?INDEX idx_document_tags_tag \(tag=\?\)/.test(
            detail,
          ),
        ),
        `タグの索引でタグを指定して読んでいません: ${plan.join(' / ')}`,
      );
      assert.ok(
        !plan.some((detail) => /SCAN d(\s|$)/.test(detail)),
        `文書を全件走査しています: ${plan.join(' / ')}`,
      );
      assert.ok(
        !plan.some((detail) => detail.includes('TEMP B-TREE')),
        `一時的な並べ替えを使っています: ${plan.join(' / ')}`,
      );
    });
  }

  test('OR の式は、タグの索引を駆動にしない。', async () => {
    const api = seedCrowd();
    const res = await api.list(`tag=${encodeURIComponent('memo|other')}`);
    assert.equal(res.status, 200);
    const plan = api.pagePlan();
    assert.ok(
      plan.some((detail) => detail.includes('idx_documents_public_feed')),
      `公開一覧の索引を使っていません: ${plan.join(' / ')}`,
    );
  });

  test('フォルダを指定した一覧は、タグの索引を駆動にしない。', async () => {
    const api = createApi();
    api.seedFolder('fld000000001');
    api.seedDocument('docAaaaaaa01', { folderId: 'fld000000001' });
    api.seedTags('docAaaaaaa01', ['memo']);
    const res = await api.list('folder=slug-fld000000001&tag=memo');
    assert.equal(res.status, 200);
    const page = api.queries.findLast((query) =>
      query.sql.includes('LIMIT ? OFFSET ?'),
    );
    assert.ok(page);
    assert.ok(!page.sql.includes('dt.tag'), '駆動の結合を使っています。');
  });
});

describe('タグを指定した公開一覧の結果', () => {
  test('駆動のタグの索引を通しても、新着順で、除外と公開状態の条件を守る。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { createdAt: '2026-01-01T00:00:00.000Z' });
    api.seedDocument('docAaaaaaa02', { createdAt: '2026-01-02T00:00:00.000Z' });
    api.seedDocument('docAaaaaaa03', { createdAt: '2026-01-03T00:00:00.000Z' });
    api.seedDocument('docAaaaaaa04', {
      createdAt: '2026-01-04T00:00:00.000Z',
      visibility: 'protected',
    });
    api.seedDocument('docAaaaaaa05', { createdAt: '2026-01-05T00:00:00.000Z' });
    api.seedTags('docAaaaaaa01', ['memo']);
    api.seedTags('docAaaaaaa02', ['memo', 'draft']);
    api.seedTags('docAaaaaaa03', ['memo']);
    api.seedTags('docAaaaaaa04', ['memo']);
    api.seedTags('docAaaaaaa05', ['other']);
    const body = (await (
      await api.list(`tag=${encodeURIComponent('memo -draft')}`)
    ).json()) as DocumentListResponse;
    assert.deepEqual(
      body.items.map((item) => item.id),
      ['docAaaaaaa03', 'docAaaaaaa01'],
    );
    assert.equal(body.hasNext, false);
  });

  test('期限切れの文書と、削除済みの文書は含めない。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01');
    api.seedDocument('docAaaaaaa02');
    api.seedDocument('docAaaaaaa03');
    api.seedTags('docAaaaaaa01', ['memo']);
    api.seedTags('docAaaaaaa02', ['memo']);
    api.seedTags('docAaaaaaa03', ['memo']);
    api.sqlite
      .prepare(
        "UPDATE documents SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = ?",
      )
      .run('docAaaaaaa01');
    api.sqlite
      .prepare("UPDATE documents SET status = 'deleted' WHERE id = ?")
      .run('docAaaaaaa02');
    const body = (await (
      await api.list('tag=memo')
    ).json()) as DocumentListResponse;
    assert.deepEqual(
      body.items.map((item) => item.id),
      ['docAaaaaaa03'],
    );
  });

  test('多くの文書に付くタグでも、ページを送ると重複も欠落も無く続きを返す。', async () => {
    const api = createApi();
    for (let index = 1; index <= 5; index++) {
      api.seedDocument(`docAaaaaaa0${index}`);
      api.seedTags(`docAaaaaaa0${index}`, ['memo']);
    }
    const ids: string[] = [];
    const hasNexts: boolean[] = [];
    for (const page of [1, 2, 3]) {
      const body = (await (
        await api.list(`tag=memo&limit=2&page=${page}`)
      ).json()) as DocumentListResponse;
      ids.push(...body.items.map((item) => item.id));
      hasNexts.push(body.hasNext);
    }
    assert.deepEqual(hasNexts, [true, true, false]);
    assert.deepEqual(ids, [
      'docAaaaaaa05',
      'docAaaaaaa04',
      'docAaaaaaa03',
      'docAaaaaaa02',
      'docAaaaaaa01',
    ]);
  });
});

describe('タグを指定した公開一覧の絞り込み', () => {
  test('限定公開の文書と、公開でないフォルダの文書は、タグが付いていても含めない。', async () => {
    const api = createApi();
    api.seedFolder('fld000000001');
    api.sqlite
      .prepare(
        "UPDATE folders SET visibility = 'unlisted', effective_visibility = 'unlisted' WHERE id = ?",
      )
      .run('fld000000001');
    api.seedDocument('docAaaaaaa01');
    api.seedDocument('docAaaaaaa02', { visibility: 'unlisted' });
    api.seedDocument('docAaaaaaa03', { folderId: 'fld000000001' });
    for (const id of ['docAaaaaaa01', 'docAaaaaaa02', 'docAaaaaaa03']) {
      api.seedTags(id, ['memo']);
    }
    const body = (await (
      await api.list('tag=memo')
    ).json()) as DocumentListResponse;
    assert.deepEqual(
      body.items.map((item) => item.id),
      ['docAaaaaaa01'],
    );
  });

  test('除外される文書を挟んでも、ページの境目で重複も欠落も無く、同時刻は ID の昇順に並ぶ。', async () => {
    const api = createApi();
    const sameTime = '2026-02-01T00:00:00.000Z';
    const expected: string[] = [];
    for (const [id, visibility] of [
      ['docCccccccc3', 'public'],
      ['docAaaaaaaa1', 'public'],
      ['docXxxxxxxx9', 'unlisted'],
      ['docBbbbbbbb2', 'public'],
      ['docDddddddd4', 'public'],
    ] as const) {
      api.seedDocument(id, { createdAt: sameTime, visibility });
      api.seedTags(id, ['memo']);
      if (visibility === 'public') expected.push(id);
    }
    expected.sort();
    const ids: string[] = [];
    for (const page of [1, 2, 3]) {
      const body = (await (
        await api.list(`tag=memo&limit=2&page=${page}`)
      ).json()) as DocumentListResponse;
      ids.push(...body.items.map((item) => item.id));
    }
    assert.deepEqual(ids, expected);
  });

  test('ID を指定した一覧は、タグの索引を駆動にせず、ID とタグの両方で絞る。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01');
    api.seedDocument('docAaaaaaa02');
    api.seedDocument('docAaaaaaa03');
    api.seedTags('docAaaaaaa01', ['memo']);
    api.seedTags('docAaaaaaa03', ['memo']);
    const res = await api.list('ids=docAaaaaaa01,docAaaaaaa02&tag=memo');
    assert.equal(res.status, 200);
    const body = (await res.json()) as DocumentListResponse;
    assert.deepEqual(
      body.items.map((item) => item.id),
      ['docAaaaaaa01'],
    );
    const page = api.queries.findLast((query) =>
      query.sql.includes('LIMIT ? OFFSET ?'),
    );
    assert.ok(page);
    assert.ok(!page.sql.includes('dt.tag'), '駆動の結合を使っています。');
  });
});
