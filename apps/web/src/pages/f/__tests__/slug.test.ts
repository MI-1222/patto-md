import { describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import FolderPage from '../[slug].astro';

/** リクエストに付ける Cookie。SSR が API への呼び出しへ引き継ぐことを確かめる。 */
const REQUEST_COOKIE = 'patto_folder_view=token';

/** テスト用のフォルダの詳細の応答。 */
function detailBody(overrides: Record<string, unknown> = {}) {
  return {
    id: 'folder-1',
    slug: 'team-notes',
    title: 'チームのメモ',
    description: '共有のメモ',
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    isProtected: false,
    acceptSubmissions: false,
    ancestors: [],
    children: [],
    ...overrides,
  };
}

/** 指定した応答を返す、API のサービスバインディングのモックを作る。 */
function createApiBinding(response: () => Response) {
  return {
    fetch: vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      response(),
    ),
  };
}

/** JSON の応答を作る。 */
function json(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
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

/** 描画した HTML から island の props の JSON を取り出し、型の記号を外して値にする。 */
function extractProps(html: string): Record<string, unknown> {
  const island =
    /<astro-island\b[^>]*component-export="FolderPageContainer"[^>]*>/.exec(
      html,
    )?.[0];
  if (!island)
    throw new Error('FolderPageContainer の island が見つかりません。');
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

/** フォルダのページを描画する。 */
async function renderFolderPage(
  slug: string,
  apiBinding: ReturnType<typeof createApiBinding>,
  search = '',
) {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  const response = await container.renderToResponse(FolderPage, {
    request: new Request(`https://web.example.test/f/${slug}${search}`, {
      headers: { cookie: REQUEST_COOKIE },
    }),
    params: { slug },
    locals: { runtime: { env: { API: apiBinding } } } as App.Locals,
  });
  return response;
}

describe('フォルダのページ (/f/:slug) の SSR', () => {
  it('取得できたフォルダの詳細を、island の初期データとして渡し、Cookie を API へ引き継ぐ。', async () => {
    const api = createApiBinding(() =>
      json(detailBody(), 200, { 'Cache-Control': 'public, s-maxage=30' }),
    );
    const response = await renderFolderPage('team-notes', api);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('public, s-maxage=30');

    const [input, init] = api.fetch.mock.calls[0];
    expect(String(input)).toMatch(/\/api\/folders\/team-notes$/);
    expect((init?.headers as Record<string, string>).Cookie).toBe(
      REQUEST_COOKIE,
    );

    const html = await response.text();
    const props = extractProps(html);
    expect(props.slug).toBe('team-notes');
    expect((props.initialDetail as { title: string }).title).toBe(
      'チームのメモ',
    );
    expect(props.protectedFolder).toBeUndefined();
    expect(html).toContain('<title>チームのメモ - patto-md</title>');
    expect(html).not.toContain('noindex');
  });

  it('URL の tag を、絞り込みの初期値として island へ渡す。', async () => {
    const api = createApiBinding(() => json(detailBody()));
    const html = await (
      await renderFolderPage('team-notes', api, '?tag=go+rust')
    ).text();
    expect(extractProps(html).initialTag).toBe('go rust');
    const plain = await (await renderFolderPage('team-notes', api)).text();
    expect(extractProps(plain).initialTag).toBe('');
  });

  it('全体公開ではないフォルダは、検索エンジンの対象から外す。', async () => {
    const api = createApiBinding(() =>
      json(detailBody({ effectiveVisibility: 'unlisted' })),
    );
    const html = await (await renderFolderPage('team-notes', api)).text();
    expect(html).toContain('noindex');
  });

  it('別名で開かれたときは、検索条件を保って、正規の slug へ恒久的に転送する。', async () => {
    const api = createApiBinding(() =>
      json(detailBody({ slug: 'team-notes' })),
    );
    const response = await renderFolderPage('old-name', api, '?tag=go');
    expect(response.status).toBe(301);
    expect(response.headers.get('Location')).toBe('/f/team-notes?tag=go');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300');
  });

  it('パスコードが必要なときは、名前だけを渡し、キャッシュさせない。', async () => {
    const api = createApiBinding(() =>
      json(
        {
          error: { message: '認証が必要です。' },
          folder: {
            id: 'folder-1',
            slug: 'team-notes',
            title: '秘密の場所',
            isProtected: true,
          },
        },
        401,
      ),
    );
    const response = await renderFolderPage('team-notes', api);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const html = await response.text();
    const props = extractProps(html);
    expect(props.initialDetail).toBeUndefined();
    expect((props.protectedFolder as { title: string }).title).toBe(
      '秘密の場所',
    );
    expect(html).toContain('noindex');
  });

  it('存在しないフォルダは 404、取得の失敗は 500 を返す。', async () => {
    const notFound = createApiBinding(() =>
      json({ error: { message: 'なし' } }, 404),
    );
    expect((await renderFolderPage('team-notes', notFound)).status).toBe(404);
    const failed = createApiBinding(() =>
      json({ error: { message: '失敗' } }, 500),
    );
    expect((await renderFolderPage('team-notes', failed)).status).toBe(500);
  });

  it.each(['ab', 'Team-Notes', 'team--notes', '-team', 'a'.repeat(41)])(
    '形式に合わない slug (%s) は、API を呼ばずに 404 のページへ転送する。',
    async (slug) => {
      const api = createApiBinding(() => json(detailBody()));
      const response = await renderFolderPage(slug, api);
      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toBe('/404');
      expect(api.fetch).not.toHaveBeenCalled();
    },
  );
});
