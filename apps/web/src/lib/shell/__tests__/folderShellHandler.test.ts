import { afterEach, describe, expect, it, vi } from 'vitest';
import { SHELL_TOKENS } from '../shellTemplate';
import type { ViewerShellEnv } from '../viewerShellHandler';
import {
  FOLDER_SHELL_ASSET_PATH,
  handleFolderShell,
} from '../folderShellHandler';

/** 目印を持つ、殻の代わりの HTML。 */
const TEMPLATE = [
  '<html><head>',
  '<meta name="robots" content="noindex, nofollow">',
  `<title>${SHELL_TOKENS.title}</title>`,
  `<meta name="description" content="${SHELL_TOKENS.description}">`,
  `<link rel="canonical" href="${SHELL_TOKENS.canonicalUrl}">`,
  `<meta property="og:image" content="${SHELL_TOKENS.imageUrl}">`,
  '</head><body></body></html>',
].join('');

/** 静的な 404 のページの代わりの HTML。 */
const NOT_FOUND_PAGE = '<html><body>見つかりません</body></html>';

/** フォルダの詳細の応答の本体。 */
function createDetail(overrides: Record<string, unknown> = {}) {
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

/** API の応答を作る。 */
function jsonResponse(
  body: unknown,
  status = 200,
  cacheControl = 'public, max-age=60',
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': cacheControl,
    },
  });
}

/** 殻の処理の環境を作る。 */
function createEnv(
  options: {
    api?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
    assets?: (path: string) => Promise<Response>;
    shell?: string;
    publicApiUrl?: string;
    frontendOrigin?: string;
  } = {},
) {
  const apiFetch = vi.fn(
    options.api ??
      (async (_input: RequestInfo | URL, _init?: RequestInit) =>
        jsonResponse(createDetail())),
  );
  const assetsFetch = vi.fn(
    async (input: string | URL | Request): Promise<Response> => {
      const path = new URL(String(input)).pathname;
      if (options.assets) {
        return options.assets(path);
      }
      return path === '/404'
        ? new Response(NOT_FOUND_PAGE, { status: 200 })
        : new Response(TEMPLATE, { headers: { 'Content-Type': 'text/html' } });
    },
  );
  const env: ViewerShellEnv = {
    VIEWER_SHELL: options.shell ?? '1',
    API: { fetch: apiFetch as unknown as typeof fetch },
    ASSETS: { fetch: assetsFetch },
    PUBLIC_API_URL: options.publicApiUrl,
    FRONTEND_ORIGIN: options.frontendOrigin,
  };
  return { env, apiFetch, assetsFetch };
}

/** フォルダのページへの要求を作る。 */
function createRequest(
  path = '/f/team-notes',
  method = 'GET',
  headers: Record<string, string> = {},
): Request {
  return new Request(`https://example.com${path}`, { method, headers });
}

describe('フォルダのページの殻の応答', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('`VIEWER_SHELL` が `1` ではない場合は、API を呼ばずに `null` を返す。', async () => {
    for (const shell of ['', '0', 'true']) {
      const { env, apiFetch } = createEnv({ shell });

      expect(await handleFolderShell(createRequest(), env)).toBeNull();
      expect(apiFetch).not.toHaveBeenCalled();
    }
  });

  it('GET 以外と、フォルダのページ以外のパスと、不正な slug は扱わない。', async () => {
    const { env, apiFetch } = createEnv();

    for (const [path, method] of [
      ['/f/team-notes', 'POST'],
      ['/f/team-notes/extra', 'GET'],
      ['/p/team-notes', 'GET'],
      ['/f/', 'GET'],
      ['/f/ab', 'GET'],
      ['/f/Team_Notes', 'GET'],
      ['/', 'GET'],
    ]) {
      expect(
        await handleFolderShell(createRequest(path, method), env),
        `${method} ${path}`,
      ).toBeNull();
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('受けた要求の認証情報を付けずに API を呼び、フォルダの名前と説明を殻へ差し込む。', async () => {
    const { env, apiFetch } = createEnv();

    const response = await handleFolderShell(
      createRequest('/f/team-notes', 'GET', {
        Cookie: 'session=secret',
        Authorization: 'Bearer secret',
      }),
      env,
    );
    const html = await response?.text();

    expect(response?.status).toBe(200);
    expect(response?.headers.get('Content-Type')).toBe(
      'text/html; charset=utf-8',
    );
    expect(response?.headers.get('Cache-Control')).toBe('public, max-age=60');
    const [input, init] = apiFetch.mock.calls[0];
    expect(String(input)).toMatch(/\/api\/folders\/team-notes$/);
    expect(JSON.stringify(init?.headers ?? {})).not.toContain('secret');
    expect(html).toContain('<title>チームのメモ - patto-md</title>');
    expect(html).toContain('content="共有のメモ"');
    expect(html).toContain(
      '<link rel="canonical" href="https://example.com/f/team-notes">',
    );
    expect(html).toContain('content="https://example.com/ogp.jpeg"');
    expect(html).not.toContain('__PATTO_SHELL');
  });

  it('殻の HTML は、フォルダの殻の資産から取得する。', async () => {
    const { env, assetsFetch } = createEnv();

    await handleFolderShell(createRequest(), env);

    expect(String(assetsFetch.mock.calls[0][0])).toBe(
      `https://example.com${FOLDER_SHELL_ASSET_PATH}`,
    );
  });

  it('末尾のスラッシュがあっても、フォルダのページとして扱う。', async () => {
    const { env } = createEnv();

    const response = await handleFolderShell(
      createRequest('/f/team-notes/'),
      env,
    );

    expect(response?.status).toBe(200);
  });

  it('全体公開のフォルダは、`noindex` を取り除く。それ以外は残す。', async () => {
    const open = createEnv();
    const limited = createEnv({
      api: async () =>
        jsonResponse(createDetail({ effectiveVisibility: 'unlisted' })),
    });

    const openHtml = await (
      await handleFolderShell(createRequest(), open.env)
    )?.text();
    const limitedHtml = await (
      await handleFolderShell(createRequest(), limited.env)
    )?.text();

    expect(openHtml).not.toContain('noindex');
    expect(limitedHtml).toContain('noindex');
  });

  it('説明が無いフォルダは、既定の説明を使う。', async () => {
    const { env } = createEnv({
      api: async () => jsonResponse(createDetail({ description: null })),
    });

    const html = await (await handleFolderShell(createRequest(), env))?.text();

    expect(html).toContain('Markdown文書を階層で整理して公開します。');
  });

  it('名前と説明の HTML は、エスケープして差し込む。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse(
          createDetail({ title: '<script>x</script>', description: '"a" & b' }),
        ),
    });

    const html = await (await handleFolderShell(createRequest(), env))?.text();

    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt; - patto-md');
    expect(html).toContain('&quot;a&quot; &amp; b');
  });

  it('パスコードが必要なフォルダは、名前だけを差し込み、`noindex` を残し、保存させない。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse(
          {
            error: { message: '認証が必要です。' },
            folder: {
              id: 'folder-1',
              slug: 'team-notes',
              title: '秘密',
              isProtected: true,
            },
          },
          401,
        ),
    });

    const response = await handleFolderShell(createRequest(), env);
    const html = await response?.text();

    expect(response?.status).toBe(200);
    expect(response?.headers.get('Cache-Control')).toBe('private, no-store');
    expect(html).toContain('<title>秘密 - patto-md</title>');
    expect(html).toContain('noindex');
    expect(html).not.toContain('共有のメモ');
  });

  it('別名で開かれたときは、検索条件を保って、正規の slug へ恒久的に転送する。', async () => {
    const { env, assetsFetch } = createEnv({
      api: async () => jsonResponse(createDetail({ slug: 'team-notes' })),
    });

    const response = await handleFolderShell(
      createRequest('/f/old-name?tag=rust'),
      env,
    );

    expect(response?.status).toBe(301);
    expect(response?.headers.get('Location')).toBe('/f/team-notes?tag=rust');
    expect(response?.headers.get('Cache-Control')).toBe('public, max-age=300');
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('パスコードが必要なフォルダを別名で開いたときも、正規の slug へ転送する。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse(
          {
            error: { message: '認証が必要です。' },
            folder: {
              id: 'folder-1',
              slug: 'team-notes',
              title: '秘密',
              isProtected: true,
            },
          },
          401,
        ),
    });

    const response = await handleFolderShell(
      createRequest('/f/old-name?view=settings'),
      env,
    );

    expect(response?.status).toBe(301);
    expect(response?.headers.get('Location')).toBe(
      '/f/team-notes?view=settings',
    );
  });

  it('存在しないフォルダは、静的な 404 のページを、状態 404 で返す。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse({ error: { message: '見つかりません。' } }, 404),
    });

    const response = await handleFolderShell(createRequest(), env);

    expect(response?.status).toBe(404);
    expect(await response?.text()).toBe(NOT_FOUND_PAGE);
  });

  it('存在しないフォルダで、静的な 404 のページを取得できない場合は、`null` を返す。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse({ error: { message: '見つかりません。' } }, 404),
      assets: async () => new Response('', { status: 404 }),
    });

    expect(await handleFolderShell(createRequest(), env)).toBeNull();
  });

  it('存在しない以外の理由で取得に失敗した場合は、`null` を返し、従来の SSR へ渡す。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failed = createEnv({
      api: async () => jsonResponse({ error: { message: '失敗' } }, 500),
    });
    const thrown = createEnv({
      api: async () => {
        throw new Error('接続に失敗');
      },
    });

    expect(await handleFolderShell(createRequest(), failed.env)).toBeNull();
    expect(await handleFolderShell(createRequest(), thrown.env)).toBeNull();
  });

  it('殻の HTML を取得できない場合は、`null` を返す。', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const missing = createEnv({
      assets: async () => new Response('', { status: 404 }),
    });
    const thrown = createEnv({
      assets: async () => {
        throw new Error('資産の取得に失敗');
      },
    });

    expect(await handleFolderShell(createRequest(), missing.env)).toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
    expect(await handleFolderShell(createRequest(), thrown.env)).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(
      'フォルダの殻の HTML の取得に失敗:',
      expect.any(Error),
    );
  });

  it('実行時の API の URL がある場合は、ブラウザの接続先として埋め込む。', async () => {
    const { env } = createEnv({ publicApiUrl: 'https://api.example.com/' });

    const html = await (await handleFolderShell(createRequest(), env))?.text();

    expect(html).toContain(
      '<script>window.__PATTO_API_URL__="https://api.example.com";</script>',
    );
  });

  it('workers.dev で受けた要求は、API を呼ばずに正規のオリジンへ転送する。', async () => {
    const { env, apiFetch } = createEnv({
      frontendOrigin: 'https://docs.example.com',
    });

    const response = await handleFolderShell(
      new Request('https://web.example.workers.dev/f/team-notes?tag=a'),
      env,
    );

    expect(response?.status).toBe(301);
    expect(response?.headers.get('Location')).toBe(
      'https://docs.example.com/f/team-notes?tag=a',
    );
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('workers.dev で受けた要求でも、殻を扱わない設定では転送せず `null` を返す。', async () => {
    const { env } = createEnv({ frontendOrigin: 'https://docs.example.com' });

    const response = await handleFolderShell(
      new Request('https://web.example.workers.dev/f/team-notes'),
      { ...env, VIEWER_SHELL: '0' },
    );

    expect(response).toBeNull();
  });
});
