import { describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import ViewerPage from '../index.astro';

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

/** JSON の応答を作る。 */
function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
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
      json(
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
      json(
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
