import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock, afterEach } from 'node:test';
import { createReviewApp } from '../scripts/review/app.ts';
import { insertDocumentRow } from './helpers/document-rows.ts';
import { createMemoryR2, type MemoryR2 } from './helpers/memory-r2.ts';
import { createSqliteD1, type SqliteD1 } from './helpers/sqlite-d1.ts';

const HOST = '127.0.0.1:8799';
const ORIGIN = `http://${HOST}`;
const NOW = new Date('2026-12-28T03:00:00.000Z');

let d1: SqliteD1;
let r2: MemoryR2;
let app: ReturnType<typeof createReviewApp>;

/** 文書と本文を 1 件作る。 */
function addDocument(
  id: string,
  columns: Record<string, string | number> = {},
) {
  insertDocumentRow(d1.sqlite, {
    id,
    title: `題名-${id}`,
    content_r2_key: `exp-7d/uploads/${id}/index.md`,
    content_size: 100,
    created_at: '2026-12-27T00:00:00.000Z',
    updated_at: '2026-12-27T00:00:00.000Z',
    ...columns,
  });
  r2.store.set(`exp-7d/uploads/${id}/index.md`, `本文-${id}`);
}

function addAttachment(
  id: string,
  documentId: string,
  r2Key: string,
  size = 10,
) {
  d1.sqlite
    .prepare(
      `INSERT INTO attachments (id, document_id, file_name, file_size, mime_type, r2_key)
       VALUES (?, ?, ?, ?, 'image/png', ?)`,
    )
    .run(id, documentId, `${id}.png`, size, r2Key);
  r2.store.set(r2Key, 'png');
}

function statusOf(id: string): unknown {
  return d1.sqlite.prepare('SELECT status FROM documents WHERE id = ?').get(id)
    ?.status;
}

const get = (path: string) => app.request(`${ORIGIN}${path}`);

/** 一覧や詳細の画面から送る `POST`。 */
function operate(
  fields: [string, string][],
  headers: Record<string, string> = { Origin: ORIGIN },
) {
  return app.request(`${ORIGIN}/operate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      ...headers,
    },
    body: new URLSearchParams(fields).toString(),
  });
}

beforeEach(() => {
  d1 = createSqliteD1();
  r2 = createMemoryR2();
  app = createReviewApp({
    env: { DB: d1.db, BUCKET: r2 as unknown as R2Bucket },
    remote: false,
    allowedHosts: [HOST],
    now: () => NOW,
  });
});

afterEach(() => {
  mock.restoreAll();
});

describe('確認画面の一覧', () => {
  it('削除済みを除いて、大きさと通報の件数を表示する。', async () => {
    addDocument('small');
    addDocument('large', { visibility: 'protected' });
    addDocument('gone', { status: 'deleted' });
    addAttachment('a1', 'large', 'exp-7d/uploads/large/a.png', 5000);
    d1.sqlite
      .prepare(
        `INSERT INTO abuse_reports (document_id, reporter_ip_hash, reason) VALUES ('large', 'h', 'spam')`,
      )
      .run();

    const html = await (await get('/?sort=size')).text();

    assert.ok(html.indexOf('題名-large') < html.indexOf('題名-small'));
    assert.doesNotMatch(html, /題名-gone/);
    assert.match(html, /5\.0 KiB/);
    assert.match(html, /パスコード保護/);
    assert.match(html, /<strong class="danger">1<\/strong>/);
  });

  it('状態と更新日 (日本時間) で絞り込む。', async () => {
    addDocument('inside', { updated_at: '2026-12-26T15:00:00.000Z' });
    addDocument('before', { updated_at: '2026-12-26T14:59:59.000Z' });
    addDocument('after', { updated_at: '2026-12-27T15:00:00.000Z' });
    addDocument('stopped', { status: 'suspended' });

    const html = await (
      await get('/?from=2026-12-27&to=2026-12-27&status=active')
    ).text();
    const stopped = await (await get('/?status=suspended')).text();

    assert.match(html, /題名-inside/);
    assert.doesNotMatch(html, /題名-before|題名-after/);
    assert.match(stopped, /題名-stopped/);
    assert.doesNotMatch(stopped, /題名-inside/);
  });
});

describe('確認画面の詳細', () => {
  it('パスコード保護の文書の本文を、エスケープして表示する。', async () => {
    addDocument('p1', { visibility: 'protected', passcode_hash: 'x' });
    r2.store.set(
      'exp-7d/uploads/p1/index.md',
      '<script>alert(1)</script> [a](http://example.com)',
    );

    const response = await get('/documents/p1');
    const html = await response.text();

    assert.equal(response.status, 200);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>|href="http:\/\/example\.com"/);
    assert.match(
      response.headers.get('Content-Security-Policy') ?? '',
      /default-src 'none'/,
    );
  });

  it('添付の画像を返し、その文書に無い添付は返さない。', async () => {
    addDocument('d1');
    addDocument('d2');
    addAttachment('a1', 'd1', 'exp-7d/uploads/d1/a.png');
    addAttachment('a2', 'd2', 'exp-7d/uploads/d2/b.png');

    const own = await get('/documents/d1/attachment?id=a1');
    const other = await get('/documents/d1/attachment?id=a2');

    assert.equal(own.status, 200);
    assert.equal(own.headers.get('Content-Type'), 'image/png');
    assert.match(own.headers.get('Content-Security-Policy') ?? '', /sandbox/);
    assert.equal(other.status, 404);
  });
});

describe('確認画面の添付', () => {
  it('投稿者が指定した ID が特殊な文字列でも、添付そのものを返す。', async () => {
    addDocument('d1', { ogp_image_key: 'exp-7d/uploads/d1/og.png' });
    r2.store.set('exp-7d/uploads/d1/og.png', 'ogp-image');
    addAttachment('ogp', 'd1', 'exp-7d/uploads/d1/a.png');
    addAttachment('..', 'd1', 'exp-7d/uploads/d1/b.png');
    r2.store.set('exp-7d/uploads/d1/a.png', 'hidden-a');
    r2.store.set('exp-7d/uploads/d1/b.png', 'hidden-b');

    const html = await (await get('/documents/d1')).text();
    const urls = [...html.matchAll(/<img src="([^"]+)"/g)].map(
      ([, url]) => url,
    );
    const bodies = await Promise.all(
      urls.map(async (url) => (await get(url)).text()),
    );

    assert.deepEqual(bodies.toSorted(), ['hidden-a', 'hidden-b', 'ogp-image']);
  });

  it('画像でない添付は、ダウンロードにする。', async () => {
    addDocument('d1');
    addAttachment('h1', 'd1', 'exp-7d/uploads/d1/a.html');
    d1.sqlite.prepare("UPDATE attachments SET mime_type = 'text/html'").run();

    const response = await get('/documents/d1/attachment?id=h1');

    assert.equal(
      response.headers.get('Content-Type'),
      'application/octet-stream',
    );
    assert.equal(response.headers.get('Content-Disposition'), 'attachment');
  });
});

describe('確認画面の合計と共有キー', () => {
  it('条件に合う全件の大きさに、OGP 画像と編集履歴を含める。', async () => {
    addDocument('d1', { ogp_image_size: 200 });
    addDocument('gone', { status: 'deleted' });
    d1.sqlite
      .prepare(
        `INSERT INTO document_revisions (id, document_id, revision_number, title, content_r2_key, content_size, created_at)
         VALUES ('r1', 'd1', 1, 't', 'exp-7d/uploads/d1/rev.md', 724, '2026-12-27T00:00:00.000Z')`,
      )
      .run();

    const html = await (await get('/')).text();

    assert.match(html, /該当 1 件、合計 1\.0 KiB/);
  });

  it('ほかの文書の OGP 画像と編集履歴が参照するキーは、削除しない。', async () => {
    addDocument('d1');
    addDocument('d2', { ogp_image_key: 'exp-7d/uploads/shared/og.png' });
    addAttachment('a1', 'd1', 'exp-7d/uploads/shared/og.png');
    addAttachment('a2', 'd1', 'exp-7d/uploads/shared/rev.md');
    d1.sqlite
      .prepare(
        `INSERT INTO document_revisions (id, document_id, revision_number, title, content_r2_key, created_at)
         VALUES ('r2', 'd2', 1, 't', 'exp-7d/uploads/shared/rev.md', '2026-12-27T00:00:00.000Z')`,
      )
      .run();

    await operate([
      ['action', 'delete'],
      ['id', 'd1'],
      ['confirmed', '1'],
    ]);

    assert.deepEqual(r2.deletedKeys, ['exp-7d/uploads/d1/index.md']);
  });
});

describe('確認画面の操作', () => {
  it('停止と解除は、公開中と停止中の文書だけに適用する。', async () => {
    addDocument('live');
    addDocument('gone', { status: 'deleted' });

    await operate([
      ['action', 'suspend'],
      ['id', 'live'],
      ['id', 'gone'],
    ]);
    assert.equal(statusOf('live'), 'suspended');
    assert.equal(statusOf('gone'), 'deleted');

    await operate([
      ['action', 'unsuspend'],
      ['id', 'live'],
      ['id', 'gone'],
    ]);
    assert.equal(statusOf('live'), 'published');
    assert.equal(statusOf('gone'), 'deleted');
  });

  it('削除は、確認の前には何も変えない。', async () => {
    addDocument('d1');

    const html = await (
      await operate([
        ['action', 'delete'],
        ['id', 'd1'],
      ])
    ).text();

    assert.match(html, /削除の確認/);
    assert.equal(statusOf('d1'), 'published');
    assert.deepEqual(r2.deletedKeys, []);
  });

  it('削除は、本文、添付、OGP 画像、編集履歴のファイルを消し、ほかの文書のファイルを残す。', async () => {
    addDocument('d1', { ogp_image_key: 'exp-7d/uploads/d1/og.png' });
    addDocument('d2');
    addAttachment('a1', 'd1', 'exp-7d/uploads/d1/a.png');
    addAttachment('a2', 'd2', 'exp-7d/uploads/d2/b.png');
    // 別の文書が参照するキーは、削除の対象にしない。
    addAttachment('a3', 'd1', 'exp-7d/uploads/d2/index.md');
    d1.sqlite
      .prepare(
        `INSERT INTO document_revisions (id, document_id, revision_number, title, content_r2_key, created_at)
         VALUES ('r1', 'd1', 1, 't', 'exp-7d/uploads/d1/rev.md', '2026-12-27T00:00:00.000Z')`,
      )
      .run();

    await operate([
      ['action', 'delete'],
      ['id', 'd1'],
      ['confirmed', '1'],
    ]);

    assert.equal(statusOf('d1'), 'deleted');
    assert.equal(statusOf('d2'), 'published');
    assert.deepEqual(r2.deletedKeys.toSorted(), [
      'exp-7d/uploads/d1/a.png',
      'exp-7d/uploads/d1/index.md',
      'exp-7d/uploads/d1/og.png',
      'exp-7d/uploads/d1/rev.md',
    ]);
  });

  it('ファイルの削除に失敗した場合は、件数を知らせ、もう一度の削除で消せる。', async () => {
    mock.method(console, 'error', () => {});
    addDocument('d1');
    r2.hooks.failDelete = () => true;

    const failed = await (
      await operate([
        ['action', 'delete'],
        ['id', 'd1'],
        ['confirmed', '1'],
      ])
    ).text();
    r2.hooks.failDelete = undefined;
    await operate([
      ['action', 'delete'],
      ['id', 'd1'],
      ['confirmed', '1'],
    ]);

    assert.match(failed, /1 件の削除に失敗しました/);
    assert.equal(r2.store.size, 0);
  });

  it('別のサイトからの要求と、許可していない宛先の要求は拒否する。', async () => {
    addDocument('d1');
    const fields: [string, string][] = [
      ['action', 'suspend'],
      ['id', 'd1'],
    ];

    const foreign = await operate(fields, { Origin: 'https://evil.example' });
    const noOrigin = await operate(fields, {});
    const rebound = await app.request('http://evil.example:8799/');

    assert.equal(foreign.status, 403);
    assert.equal(noOrigin.status, 403);
    assert.equal(rebound.status, 403);
    assert.equal(statusOf('d1'), 'published');
  });
});
