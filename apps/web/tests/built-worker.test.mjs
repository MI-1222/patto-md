/**
 * ビルドした Worker と静的な HTML (`dist/`) を通した、閲覧ページとフォルダのページの検査。
 *
 * `src/` の単体テストは、手書きの HTML と、モックにしたハンドラを使う。
 * ここでは `astro build` の出力をそのまま読み込み、次を確かめる。
 *
 * - Astro が出力した HTML に、公開範囲と日時に応じたメタタグの差し込みと削除が効くこと
 * - 静的な HTML で返せない要求が、Astro の描画へ渡ること
 *
 * 差し替えるのは、API の応答、静的な資産の配信、Workers だけが持つモジュールとグローバルである。
 * 先に `pnpm run build` を実行する。`dist/` が古いと、古いビルドを検査する。
 *
 * @module
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { beforeEach, describe, it } from 'node:test';

const DIST = new URL('../dist/', import.meta.url);
const WORKER_ENTRY = new URL('_worker.js/index.js', DIST);

const ORIGIN = 'https://example.com';
const API_URL = 'https://api.example.com';
const DOCUMENT_ID = 'doc123456789';
const FOLDER_SLUG = 'team-notes';
const CREATED_AT = '2026-12-17T00:00:00.000Z';
const UPDATED_AT = '2026-12-18T00:00:00.000Z';
const NOINDEX = 'noindex, nofollow';

// `before` の中で失敗させると、理由が表示されずに全件が中断になるため、読み込みの時点で失敗させる。
if (!existsSync(WORKER_ENTRY)) {
  throw new Error(
    'ビルドの出力 (`apps/web/dist/`) がありません。先に `pnpm run build` を実行してください。',
  );
}

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === 'cloudflare:workers'
      ? { url: 'data:text/javascript,export {};', shortCircuit: true }
      : nextResolve(specifier, context),
});
// Astro のアダプターが、描画の前にグローバルの `caches` を参照する。
globalThis.caches ??= {};

/** ビルドした Worker の入口。 */
const { default: worker } = await import(WORKER_ENTRY.href);

/**
 * 文書のメタデータの応答の本体を作る。
 *
 * @param {Record<string, unknown>} [overrides] - 上書きする項目。
 * @returns {Record<string, unknown>} 全体公開の文書のメタデータ。
 */
function createDocument(overrides = {}) {
  return {
    id: DOCUMENT_ID,
    title: '検査の題名',
    content: '',
    description: '検査の説明',
    visibility: 'public',
    status: 'published',
    ownerUserId: null,
    ownerProvider: null,
    expiresAt: null,
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    attachments: [],
    ...overrides,
  };
}

/**
 * フォルダの詳細の応答の本体を作る。
 *
 * @param {Record<string, unknown>} [overrides] - 上書きする項目。
 * @returns {Record<string, unknown>} 全体公開のフォルダの詳細。
 */
function createFolder(overrides = {}) {
  return {
    id: 'folder-1',
    slug: FOLDER_SLUG,
    title: '検査のフォルダ',
    description: 'フォルダの説明',
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    isProtected: false,
    acceptSubmissions: false,
    tagLimit: null,
    ownerUserId: null,
    ownerProvider: null,
    aliases: [],
    createdAt: CREATED_AT,
    updatedAt: UPDATED_AT,
    documentCount: 0,
    ancestors: [],
    children: [],
    ...overrides,
  };
}

/**
 * ビルドした Worker へ GET の要求を送る。
 *
 * @param {string} path - 要求のパス。
 * @param {{ status?: number, body: unknown }} api - API が返す応答。
 * @param {Record<string, string>} [vars] - 上書きする環境変数。
 * @returns {Promise<{ status: number, html: string, apiPaths: string[], assetPaths: string[] }>}
 *   応答と、Worker が API と静的な資産へ送った要求のパス。
 */
async function request(path, api, vars = {}) {
  const apiPaths = [];
  const assetPaths = [];
  const env = {
    VIEWER_SHELL: '1',
    PUBLIC_API_URL: API_URL,
    ...vars,
    API: {
      fetch: async (input) => {
        const url = new URL(input instanceof Request ? input.url : input);
        apiPaths.push(url.pathname + url.search);
        return Response.json(api.body, {
          status: api.status ?? 200,
          headers: { 'Cache-Control': 'public, max-age=60' },
        });
      },
    },
    ASSETS: {
      // 資産の配信と同じく、`/viewer-shell` を `viewer-shell.html` に対応させる。
      fetch: async (input) => {
        const { pathname } = new URL(
          input instanceof Request ? input.url : input,
        );
        assetPaths.push(pathname);
        const file = new URL(`${pathname.slice(1)}.html`, DIST);
        return existsSync(file)
          ? new Response(await readFile(file))
          : new Response(null, { status: 404 });
      },
    },
  };
  const response = await worker.fetch(new Request(`${ORIGIN}${path}`), env, {
    waitUntil() {},
    passThroughOnException() {},
  });
  return {
    status: response.status,
    html: await response.text(),
    apiPaths,
    assetPaths,
  };
}

/**
 * 指定した名前のメタタグの `content` を、出てきた順にすべて集める。
 *
 * タグを消す側の正規表現と同じ前提に立たないよう、属性の順や引用符の種類によらずに読む。
 *
 * @param {string} html - 応答の HTML。
 * @param {string} name - `name` か `property` の値。
 * @returns {string[]} `content` の値の一覧。
 */
function readMeta(html, name) {
  return [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map(([tag]) =>
      Object.fromEntries(
        [
          ...tag.matchAll(
            /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g,
          ),
        ].map(([, key, double, single, bare]) => [
          key.toLowerCase(),
          double ?? single ?? bare,
        ]),
      ),
    )
    .filter((attributes) => (attributes.name ?? attributes.property) === name)
    .map((attributes) => attributes.content);
}

/**
 * ページの題名をすべて集める。
 *
 * @param {string} html - 応答の HTML。
 * @returns {string[]} `<title>` の中身の一覧。
 */
function readTitles(html) {
  return [...html.matchAll(/<title>([^<]*)<\/title>/g)].map(
    ([, title]) => title,
  );
}

/**
 * 差し込み前の目印の文字列が、応答に残っていないことを確かめる。
 *
 * @param {string} html - 応答の HTML。
 */
function assertNoPlaceholder(html) {
  assert.doesNotMatch(html, /PATTO_SHELL|patto-shell\.invalid/);
}

beforeEach((t) => {
  // API の失敗を模したときのログで、結果を読みにくくしない。
  t.mock.method(console, 'error', () => {});
});

describe('ビルドした閲覧ページ', () => {
  it('全体公開の文書を、静的な HTML で返し、`noindex` を外すことに成功。', async () => {
    const result = await request(`/p/${DOCUMENT_ID}`, {
      body: createDocument(),
    });

    assert.equal(result.status, 200);
    // Astro の描画へ渡ると、静的な HTML を取得せず、API の呼び出しも変わる。
    assert.deepEqual(result.assetPaths, ['/viewer-shell']);
    assert.deepEqual(result.apiPaths, [
      `/api/documents/${DOCUMENT_ID}?view=meta`,
    ]);
    assertNoPlaceholder(result.html);
    assert.deepEqual(readTitles(result.html), ['検査の題名 - patto-md']);
    assert.deepEqual(readMeta(result.html, 'description'), ['検査の説明']);
    assert.deepEqual(readMeta(result.html, 'og:url'), [
      `${ORIGIN}/p/${DOCUMENT_ID}`,
    ]);
    assert.deepEqual(readMeta(result.html, 'robots'), []);
    assert.deepEqual(readMeta(result.html, 'article:published_time'), [
      CREATED_AT,
    ]);
    assert.deepEqual(readMeta(result.html, 'article:modified_time'), [
      UPDATED_AT,
    ]);
    assert.ok(
      result.html.includes(`window.__PATTO_API_URL__="${API_URL}"`),
      '実行時の API の URL の埋め込みに失敗。',
    );
  });

  it('限定公開の文書に、`noindex` を 1 つだけ残すことに成功。', async () => {
    const result = await request(`/p/${DOCUMENT_ID}`, {
      body: createDocument({ visibility: 'unlisted' }),
    });

    assert.equal(result.status, 200);
    assert.deepEqual(result.assetPaths, ['/viewer-shell']);
    assert.deepEqual(readMeta(result.html, 'robots'), [NOINDEX]);
  });

  it('パスコード保護の文書で、題名を伏せ、日時のタグを取り除くことに成功。', async () => {
    const result = await request(`/p/${DOCUMENT_ID}`, {
      status: 401,
      body: {
        error: { message: 'この文書はパスコードで保護されています。' },
        document: createDocument({
          visibility: 'protected',
          isProtected: true,
          title: '伏せる題名',
          description: '伏せる説明',
        }),
      },
    });

    assert.equal(result.status, 200);
    assert.deepEqual(result.assetPaths, ['/viewer-shell']);
    assertNoPlaceholder(result.html);
    assert.doesNotMatch(result.html, /伏せる/);
    assert.deepEqual(readMeta(result.html, 'robots'), [NOINDEX]);
    assert.deepEqual(readMeta(result.html, 'article:published_time'), []);
    assert.deepEqual(readMeta(result.html, 'article:modified_time'), []);
  });

  for (const status of [404, 500]) {
    it(`API が ${status} を返した文書を、Astro の描画へ渡し、${status} の画面を返すことに成功。`, async () => {
      const result = await request(`/p/${DOCUMENT_ID}`, {
        status,
        body: { error: { message: '失敗を模した応答。' } },
      });

      assert.equal(result.status, status);
      // 2 回目の呼び出しは、Astro のページが行う。
      assert.deepEqual(result.apiPaths, [
        `/api/documents/${DOCUMENT_ID}?view=meta`,
        `/api/documents/${DOCUMENT_ID}`,
      ]);
      assert.deepEqual(result.assetPaths, [`/${status}`]);
      assert.deepEqual(readMeta(result.html, 'robots'), [NOINDEX]);
    });
  }

  it('`VIEWER_SHELL` が空の場合に、Astro で描画することに成功。', async () => {
    const result = await request(
      `/p/${DOCUMENT_ID}`,
      { body: createDocument() },
      { VIEWER_SHELL: '' },
    );

    assert.equal(result.status, 200);
    assert.deepEqual(result.assetPaths, []);
    assert.deepEqual(result.apiPaths, [`/api/documents/${DOCUMENT_ID}`]);
    assert.deepEqual(readTitles(result.html), ['検査の題名 - patto-md']);
  });

  it('編集ページを、静的な HTML で返さず、Astro で描画することに成功。', async () => {
    const result = await request(`/p/${DOCUMENT_ID}/edit`, {
      body: createDocument(),
    });

    assert.equal(result.status, 200);
    assert.deepEqual(result.assetPaths, []);
    assert.deepEqual(readTitles(result.html), ['編集: 検査の題名 - patto-md']);
  });
});

describe('ビルドしたフォルダのページ', () => {
  it('全体公開のフォルダを、静的な HTML で返し、`noindex` を外すことに成功。', async () => {
    const result = await request(`/f/${FOLDER_SLUG}`, { body: createFolder() });

    assert.equal(result.status, 200);
    assert.deepEqual(result.assetPaths, ['/folder-shell']);
    assert.deepEqual(result.apiPaths, [`/api/folders/${FOLDER_SLUG}`]);
    assertNoPlaceholder(result.html);
    assert.deepEqual(readTitles(result.html), ['検査のフォルダ - patto-md']);
    assert.deepEqual(readMeta(result.html, 'description'), ['フォルダの説明']);
    assert.deepEqual(readMeta(result.html, 'og:url'), [
      `${ORIGIN}/f/${FOLDER_SLUG}`,
    ]);
    assert.deepEqual(readMeta(result.html, 'robots'), []);
    assert.deepEqual(readMeta(result.html, 'article:published_time'), []);
    assert.deepEqual(readMeta(result.html, 'article:modified_time'), []);
  });

  it('限定公開のフォルダに、`noindex` を 1 つだけ残すことに成功。', async () => {
    const result = await request(`/f/${FOLDER_SLUG}`, {
      body: createFolder({ effectiveVisibility: 'unlisted' }),
    });

    assert.equal(result.status, 200);
    assert.deepEqual(result.assetPaths, ['/folder-shell']);
    assert.deepEqual(readMeta(result.html, 'robots'), [NOINDEX]);
  });

  it('パスコード保護のフォルダに、`noindex` を残すことに成功。', async () => {
    const result = await request(`/f/${FOLDER_SLUG}`, {
      status: 401,
      body: {
        error: { message: 'このフォルダはパスコードで保護されています。' },
        folder: {
          id: 'folder-1',
          slug: FOLDER_SLUG,
          title: '保護のフォルダ',
          accessRootId: 'folder-1',
        },
      },
    });

    assert.equal(result.status, 200);
    assert.deepEqual(result.assetPaths, ['/folder-shell']);
    assertNoPlaceholder(result.html);
    assert.deepEqual(readTitles(result.html), ['保護のフォルダ - patto-md']);
    assert.deepEqual(readMeta(result.html, 'robots'), [NOINDEX]);
  });

  it('`VIEWER_SHELL` が空の場合に、Astro で描画することに成功。', async () => {
    const result = await request(
      `/f/${FOLDER_SLUG}`,
      { body: createFolder() },
      { VIEWER_SHELL: '' },
    );

    assert.equal(result.status, 200);
    assert.deepEqual(result.assetPaths, []);
    assert.deepEqual(readTitles(result.html), ['検査のフォルダ - patto-md']);
  });

  it('存在しないフォルダに、静的な 404 のページを返すことに成功。', async () => {
    const result = await request(`/f/${FOLDER_SLUG}`, {
      status: 404,
      body: { error: { message: '失敗を模した応答。' } },
    });

    assert.equal(result.status, 404);
    // Astro の描画へ渡ると、API の呼び出しが増える。
    assert.deepEqual(result.apiPaths, [`/api/folders/${FOLDER_SLUG}`]);
    assert.deepEqual(result.assetPaths, ['/404']);
    assert.deepEqual(readMeta(result.html, 'robots'), [NOINDEX]);
  });

  it('API が 500 を返したフォルダを、Astro の描画へ渡し、500 の画面を返すことに成功。', async () => {
    const result = await request(`/f/${FOLDER_SLUG}`, {
      status: 500,
      body: { error: { message: '失敗を模した応答。' } },
    });

    assert.equal(result.status, 500);
    assert.deepEqual(result.apiPaths, [
      `/api/folders/${FOLDER_SLUG}`,
      `/api/folders/${FOLDER_SLUG}`,
    ]);
    assert.deepEqual(result.assetPaths, ['/500']);
    assert.deepEqual(readMeta(result.html, 'robots'), [NOINDEX]);
  });
});
