import { afterEach, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import ViewerPage from '../index.astro';
import { renderMarkdown } from '../../../../lib/markdown';
import { jsonResponse } from '../../../../test-utils/fetch';

// 描画の例外をテストで差し込むため、本物の描画を呼ぶ関数に差し替える。
vi.mock('../../../../lib/markdown', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../../../lib/markdown')>();
  return { ...original, renderMarkdown: vi.fn(original.renderMarkdown) };
});

/** テスト用の文書 ID。 */
const DOCUMENT_ID = 'AbCdEf123456';

/** 本文を伏せた文書の応答。 */
const MASKED_DOCUMENT = {
  id: DOCUMENT_ID,
  title: '',
  content: '',
  visibility: 'public',
  isProtected: true,
  status: 'published',
  expiresAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  attachments: [],
};

/** 指定した応答を返す、API のサービスバインディングのモックを作る。 */
function createApiBinding(response: () => Response) {
  return {
    fetch: vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      response(),
    ),
  };
}

/** HTML の属性値のエスケープを戻す。 */
const unescapeAttribute = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** 描画した HTML に、指定した部品の island があるかを返す。 */
function hasIsland(html: string, componentExport: string): boolean {
  return new RegExp(
    `<astro-island\\b[^>]*component-export="${componentExport}"`,
  ).test(html);
}

/** 描画した HTML から、指定した部品の island の props を取り出し、型の記号を外して値にする。 */
function extractProps(
  html: string,
  componentExport: string,
): Record<string, unknown> {
  const island = new RegExp(
    `<astro-island\\b[^>]*component-export="${componentExport}"[^>]*>`,
  ).exec(html)?.[0];
  if (!island)
    throw new Error(`${componentExport} の island が見つかりません。`);
  const raw = /\sprops="([^"]*)"/.exec(island)?.[1];
  if (raw === undefined) throw new Error('island の props が見つかりません。');
  const decode = ([type, value]: [number, unknown]): unknown => {
    if (type === 1) return (value as [number, unknown][]).map(decode);
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, [number, unknown]>).map(
          ([k, v]) => [k, decode(v)],
        ),
      );
    }
    return value;
  };
  return decode([0, JSON.parse(unescapeAttribute(raw))]) as Record<
    string,
    unknown
  >;
}

/** 閲覧ページを描画する。 */
async function renderViewerPage(
  apiBinding: ReturnType<typeof createApiBinding>,
) {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  const response = await container.renderToResponse(ViewerPage, {
    request: new Request(`https://web.example.test/p/${DOCUMENT_ID}`),
    params: { id: DOCUMENT_ID },
    locals: { runtime: { env: { API: apiBinding } } } as App.Locals,
  });
  return { response, html: await response.text() };
}

describe('文書の閲覧ページ (/p/:id) の保護された文書の解錠画面', () => {
  it('パスコード保護のフォルダが原因の 401 は、フォルダのパスコードを求める画面を出す。', async () => {
    const api = createApiBinding(() =>
      jsonResponse(
        {
          error: {
            message:
              'このドキュメントはパスコードで保護されたフォルダにあります。',
          },
          document: MASKED_DOCUMENT,
          folder: { id: 'folder-1', slug: 'secret-room', title: '秘密の場所' },
        },
        401,
      ),
    );

    const { response, html } = await renderViewerPage(api);

    expect(response.status).toBe(200);
    expect(hasIsland(html, 'FolderUnlockCard')).toBe(true);
    expect(hasIsland(html, 'PasscodeUnlockCard')).toBe(false);
    const props = extractProps(html, 'FolderUnlockCard');
    expect(props.folderSlug).toBe('secret-room');
    expect(props.folderTitle).toBe('秘密の場所');
    expect(html).toContain('noindex');
  });

  it('文書自身の保護が原因の 401 は、文書のパスコードを求める画面を出す。', async () => {
    const api = createApiBinding(() =>
      jsonResponse(
        {
          error: {
            message: 'このドキュメントはパスコードで保護されています。',
          },
          document: {
            ...MASKED_DOCUMENT,
            title: '保護された文書',
            visibility: 'protected',
          },
        },
        401,
      ),
    );

    const { html } = await renderViewerPage(api);

    expect(hasIsland(html, 'PasscodeUnlockCard')).toBe(true);
    expect(hasIsland(html, 'FolderUnlockCard')).toBe(false);
    const props = extractProps(html, 'PasscodeUnlockCard');
    expect(props.documentId).toBe(DOCUMENT_ID);
    expect(props.title).toBe('保護された文書');
  });
});

/** 本文を持つ、公開された文書の応答。 */
function publicDocument(content: string) {
  return {
    id: DOCUMENT_ID,
    title: '確認用の文書',
    content,
    visibility: 'public',
    isProtected: false,
    status: 'published',
    expiresAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    attachments: [],
    tags: [],
    folder: null,
  };
}

/** ブラウザで描画する本文の `<article>` を示す属性。 */
const BROWSER_RENDER_MARKER = 'data-render-placement="browser"';

/** 原文を持つ `<pre>` の内容を、属性とエスケープを除いて取り出す。 */
function extractRenderSource(html: string): string {
  const pre = /<pre\b[^>]*data-render-source[^>]*>([\s\S]*?)<\/pre>/.exec(html);
  if (!pre) throw new Error('原文の要素が見つかりません。');
  return unescapeAttribute(pre[1]);
}

describe('文書の閲覧ページ (/p/:id) の本文の描画の置き場所', () => {
  afterEach(() => {
    vi.mocked(renderMarkdown).mockClear();
  });

  it('上限以内の本文は、サーバーで描画し、ブラウザでの描画の印を付けない。', async () => {
    const api = createApiBinding(() =>
      jsonResponse(publicDocument('# 題\n\n## 見出し\n\n本文。'), 200),
    );

    const { response, html } = await renderViewerPage(api);

    expect(response.status).toBe(200);
    expect(html).toContain('<h2');
    expect(html).not.toContain(BROWSER_RENDER_MARKER);
    expect(html).not.toContain('data-render-source');
    expect(renderMarkdown).toHaveBeenCalledTimes(1);
  });

  it('区切りの無い長い題名を、カードの幅で折り返す。', async () => {
    const api = createApiBinding(() =>
      jsonResponse(publicDocument('本文。'), 200),
    );

    const { html } = await renderViewerPage(api);

    expect(html).toMatch(/<h1\b[^>]*class="[^"]*\bwrap-anywhere\b/);
  });

  it('大きい本文は、サーバーで描画せず、原文を返してブラウザでの描画の印を付ける。', async () => {
    const content = `\n# 題\n\n${'段落の本文。\n\n'.repeat(1000)}`;
    const api = createApiBinding(() =>
      jsonResponse(publicDocument(content), 200),
    );

    const { response, html } = await renderViewerPage(api);

    expect(response.status).toBe(200);
    expect(html).toContain(BROWSER_RENDER_MARKER);
    expect(html).toContain('原文を表示しています。');
    expect(renderMarkdown).not.toHaveBeenCalled();
  });

  it('ブラウザで描画する本文の原文が、先頭の改行を含めて本文と一致する。', async () => {
    const content = `\n\n# 題 <b>&</b>\n\n${'段落の本文。\n\n'.repeat(1000)}`;
    const api = createApiBinding(() =>
      jsonResponse(publicDocument(content), 200),
    );

    const { html } = await renderViewerPage(api);

    // `<pre>` は開始タグの直後の改行を 1 つ読み捨てるため、その分を除いて比べる。
    expect(extractRenderSource(html).replace(/^\n/, '')).toBe(content);
  });

  it('ブラウザで描画する本文の原文は、タグを含んでいても、エスケープして返す。', async () => {
    const content = `</pre><script>alert(1)</script>\n\n${'段落の本文。\n\n'.repeat(1000)}`;
    const api = createApiBinding(() =>
      jsonResponse(publicDocument(content), 200),
    );

    const { html } = await renderViewerPage(api);

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;/pre&gt;&lt;script&gt;alert(1)');
  });

  it('ブラウザで描画する場合も、画像の基準の URL とメタタグを出す。', async () => {
    const content = `# 題\n\n${'段落の本文。\n\n'.repeat(1000)}`;
    const api = createApiBinding(() =>
      jsonResponse(publicDocument(content), 200),
    );

    const { html } = await renderViewerPage(api);

    expect(html).toMatch(/data-asset-base-url="https?:\/\/[^"]+"/);
    expect(html).toContain('property="og:title" content="確認用の文書');
    expect(html).toContain('property="og:url"');
  });

  it('入れ子が深い本文は、小さくてもサーバーで描画せず、ブラウザでの描画の印を付ける。', async () => {
    const api = createApiBinding(() =>
      jsonResponse(publicDocument('> '.repeat(200) + '最深部'), 200),
    );

    const { response, html } = await renderViewerPage(api);

    expect(response.status).toBe(200);
    expect(html).toContain(BROWSER_RENDER_MARKER);
    expect(renderMarkdown).not.toHaveBeenCalled();
  });

  it('サーバーの描画が例外になった場合は、500 にせず、ブラウザでの描画に切り替える。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(renderMarkdown).mockRejectedValueOnce(
      new RangeError('Maximum call stack size exceeded'),
    );
    const api = createApiBinding(() =>
      jsonResponse(publicDocument('# 題\n\n本文。'), 200),
    );

    const { response, html } = await renderViewerPage(api);

    expect(response.status).toBe(200);
    expect(html).toContain(BROWSER_RENDER_MARKER);
    expect(extractRenderSource(html).replace(/^\n/, '')).toBe('# 題\n\n本文。');
    vi.restoreAllMocks();
  });

  it('保護された文書は、本文が含まれて返っても、描画せず、原文も返さない。', async () => {
    const secret = '# 秘密\n\n秘密の本文。';
    const api = createApiBinding(() =>
      jsonResponse(
        {
          error: {
            message: 'このドキュメントはパスコードで保護されています。',
          },
          document: {
            ...MASKED_DOCUMENT,
            visibility: 'protected',
            content: secret,
          },
        },
        401,
      ),
    );

    const { html } = await renderViewerPage(api);

    expect(html).not.toContain(BROWSER_RENDER_MARKER);
    expect(html).not.toContain('data-render-source');
    expect(html).not.toContain('秘密の本文。');
    expect(renderMarkdown).not.toHaveBeenCalled();
  });
});
