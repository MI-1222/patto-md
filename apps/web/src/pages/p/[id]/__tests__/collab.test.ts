import { describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import CollabPage from '../collab.astro';

/** テスト用の文書 ID。 */
const DOCUMENT_ID = 'AbCdEf123456';

/** 公開文書の応答の本体。 */
const PUBLIC_DOCUMENT = {
  id: DOCUMENT_ID,
  title: '週次ふりかえり',
  content: '本文',
  visibility: 'public',
  isProtected: false,
  status: 'published',
  expiresAt: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  attachments: [],
};

/** JSON の応答を作る。 */
function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** 指定した応答を返す、API のサービスバインディングのモックを作る。 */
function createApiBinding(response: () => Response) {
  return { fetch: vi.fn(async () => response()) };
}

/** 同時編集のページを描画する。 */
async function renderCollabPage(
  apiBinding: ReturnType<typeof createApiBinding>,
  id: string = DOCUMENT_ID,
) {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  const response = await container.renderToResponse(CollabPage, {
    request: new Request(`https://web.example.test/p/${id}/collab`),
    params: { id },
    locals: { runtime: { env: { API: apiBinding } } } as App.Locals,
  });
  return { response, html: await response.text() };
}

describe('同時編集のページ (/p/:id/collab)', () => {
  it('文書を取得できた場合は、入口の部品を載せ、検索エンジンの索引から外す。', async () => {
    const api = createApiBinding(() => json(PUBLIC_DOCUMENT, 200));

    const { response, html } = await renderCollabPage(api);

    expect(response.status).toBe(200);
    expect(html).toMatch(
      /<astro-island\b[^>]*component-export="CollabContainer"/,
    );
    expect(html).toContain('noindex');
    expect(html).toContain('同時編集: 週次ふりかえり - patto-md');
  });

  it('保護された文書は、題名が伏せられていても、同時編集のページを出す。', async () => {
    const api = createApiBinding(() =>
      json(
        {
          error: {
            message: 'このドキュメントはパスコードで保護されています。',
          },
          document: {
            ...PUBLIC_DOCUMENT,
            title: '',
            content: '',
            isProtected: true,
          },
        },
        401,
      ),
    );

    const { response, html } = await renderCollabPage(api);

    expect(response.status).toBe(200);
    expect(html).toContain('<title>同時編集 - patto-md</title>');
  });

  it('文書が見つからない場合は、404 を返す。', async () => {
    const api = createApiBinding(() =>
      json({ error: { message: '見つかりません。' } }, 404),
    );

    const { response } = await renderCollabPage(api);

    expect(response.status).toBe(404);
  });

  it('文書の ID の形式が不正な場合は、404 のページへ移す。', async () => {
    const api = createApiBinding(() => json({}, 200));

    const { response } = await renderCollabPage(api, 'x');

    expect(response.status).toBe(302);
    expect(response.headers.get('Location')).toBe('/404');
    expect(api.fetch).not.toHaveBeenCalled();
  });
});
