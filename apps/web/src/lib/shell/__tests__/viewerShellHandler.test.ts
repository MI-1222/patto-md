import { afterEach, describe, expect, it, vi } from 'vitest';
import { MASKED_OGP_TITLE } from '../../ogp';
import { SHELL_TOKENS } from '../shellTemplate';
import {
  handleViewerShell,
  VIEWER_SHELL_ASSET_PATH,
  type ViewerShellEnv,
} from '../viewerShellHandler';

/** 目印を持つ、殻の代わりの HTML。 */
const TEMPLATE = [
  '<html><head>',
  '<meta name="robots" content="noindex, nofollow">',
  `<title>${SHELL_TOKENS.title}</title>`,
  `<meta name="description" content="${SHELL_TOKENS.description}">`,
  `<meta property="og:image" content="${SHELL_TOKENS.imageUrl}">`,
  '</head><body></body></html>',
].join('');

/** テスト用の文書の ID。 */
const DOCUMENT_ID = 'doc123456789';

/** 文書のメタデータの応答の本体。 */
function createMeta(overrides: Record<string, unknown> = {}) {
  return {
    id: DOCUMENT_ID,
    title: '検査の題名',
    content: '',
    visibility: 'public',
    status: 'published',
    ownerUserId: null,
    ownerProvider: null,
    expiresAt: null,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    attachments: [],
    description: '保存した説明',
    ogpImageKey: 'exp-7d/uploads/doc/og.png',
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
    api?: () => Promise<Response>;
    template?: () => Promise<Response>;
    shell?: string;
    publicApiUrl?: string;
    frontendOrigin?: string;
  } = {},
) {
  const apiFetch = vi.fn(
    options.api ?? (async () => jsonResponse(createMeta())),
  );
  const assetsFetch = vi.fn(
    async (_input: string | URL | Request): Promise<Response> =>
      options.template
        ? options.template()
        : new Response(TEMPLATE, { headers: { 'Content-Type': 'text/html' } }),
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

/** 閲覧ページへの要求を作る。 */
function createRequest(path = `/p/${DOCUMENT_ID}`, method = 'GET'): Request {
  return new Request(`https://example.com${path}`, { method });
}

describe('閲覧ページの殻の応答', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('`VIEWER_SHELL` が `1` ではない場合は、API を呼ばずに `null` を返す。', async () => {
    for (const shell of ['', '0', 'true']) {
      const { env, apiFetch } = createEnv({ shell });

      expect(await handleViewerShell(createRequest(), env)).toBeNull();
      expect(apiFetch).not.toHaveBeenCalled();
    }
  });

  it('GET 以外と、閲覧ページ以外のパスと、不正な ID は扱わない。', async () => {
    const { env, apiFetch } = createEnv();

    for (const [path, method] of [
      [`/p/${DOCUMENT_ID}`, 'POST'],
      [`/p/${DOCUMENT_ID}/edit`, 'GET'],
      [`/f/${DOCUMENT_ID}`, 'GET'],
      ['/p/', 'GET'],
      ['/p/..%2Fadmin', 'GET'],
      ['/', 'GET'],
    ]) {
      expect(
        await handleViewerShell(createRequest(path, method), env),
        `${method} ${path}`,
      ).toBeNull();
    }
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('末尾のスラッシュがあっても、閲覧ページとして扱う。', async () => {
    const { env } = createEnv();

    const response = await handleViewerShell(
      createRequest(`/p/${DOCUMENT_ID}/`),
      env,
    );

    expect(response?.status).toBe(200);
  });

  it('メタデータだけを求め、受けた要求の認証情報を付けずに API を呼ぶ。', async () => {
    const { env, apiFetch } = createEnv();
    const request = new Request(`https://example.com/p/${DOCUMENT_ID}`, {
      headers: { Cookie: 'session=secret', Authorization: 'Bearer secret' },
    });

    await handleViewerShell(request, env);

    const [url, init] = apiFetch.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toMatch(
      new RegExp(`/api/documents/${DOCUMENT_ID}\\?view=meta$`),
    );
    expect(init.headers).toEqual({});
  });

  it('公開の文書は、文書ごとのメタタグを差し込んだ HTML を返し、`noindex` のタグを外す。', async () => {
    const { env, assetsFetch } = createEnv();

    const response = await handleViewerShell(createRequest(), env);
    const html = await response!.text();

    expect(response!.status).toBe(200);
    expect(response!.headers.get('Content-Type')).toBe(
      'text/html; charset=utf-8',
    );
    expect(response!.headers.get('Cache-Control')).toBe('public, max-age=60');
    expect(html).toContain('<title>検査の題名 - patto-md</title>');
    expect(html).toContain('content="保存した説明"');
    expect(html).toContain('/api/assets/exp-7d/uploads/doc/og.png"');
    expect(html).not.toContain('name="robots"');
    expect(String(assetsFetch.mock.calls[0][0])).toBe(
      `https://example.com${VIEWER_SHELL_ASSET_PATH}`,
    );
  });

  it('限定公開の文書は、`noindex` のタグを残す。', async () => {
    const { env } = createEnv({
      api: async () => jsonResponse(createMeta({ visibility: 'unlisted' })),
    });

    const html = await (await handleViewerShell(createRequest(), env))!.text();

    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
  });

  it('説明が保存されていない文書は、本文の先頭から説明を作る。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse(
          createMeta({
            description: undefined,
            excerpt: '# 見出し\n\n先頭の段落の本文。',
          }),
        ),
    });

    const html = await (await handleViewerShell(createRequest(), env))!.text();

    expect(html).toContain('先頭の段落の本文。');
  });

  it('パスコード保護の文書は、題名と説明を伏せ、保存させない応答にする。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse(
          {
            error: {
              message: 'このドキュメントはパスコードで保護されています。',
            },
            document: createMeta({
              visibility: 'protected',
              isProtected: true,
              title: '伏せる題名',
              description: undefined,
              ogpImageKey: undefined,
            }),
          },
          401,
          'private, no-cache, no-store',
        ),
    });

    const response = await handleViewerShell(createRequest(), env);
    const html = await response!.text();

    expect(response!.status).toBe(200);
    expect(response!.headers.get('Cache-Control')).toBe(
      'private, no-cache, no-store',
    );
    expect(html).not.toContain('伏せる題名');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
  });

  it('`workers.dev` で受けた要求は、正規のオリジンへ転送し、API を呼ばない。', async () => {
    const { env, apiFetch } = createEnv({
      frontendOrigin: 'https://docs.example.com',
    });
    const request = new Request(
      `https://patto-md-web.account.workers.dev/p/${DOCUMENT_ID}?x=1`,
    );

    const response = await handleViewerShell(request, env);

    expect(response?.status).toBe(301);
    expect(response?.headers.get('Location')).toBe(
      `https://docs.example.com/p/${DOCUMENT_ID}?x=1`,
    );
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('API が `Cache-Control` を返さない場合は、保存させない。', async () => {
    const { env } = createEnv({
      api: async () =>
        new Response(JSON.stringify(createMeta()), {
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    const response = await handleViewerShell(createRequest(), env);

    expect(response?.headers.get('Cache-Control')).toBe('no-store');
  });

  it('保護のフォルダの文書も、題名を伏せ、保存させない応答にする。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse(
          {
            error: { message: 'パスコードで保護されたフォルダにあります。' },
            document: createMeta({
              visibility: 'public',
              isProtected: true,
              title: '',
              description: undefined,
              ogpImageKey: undefined,
            }),
            folder: {
              id: 'child-1',
              slug: 'child',
              title: '子',
              accessRootId: 'parent-1',
            },
          },
          401,
          'private, no-cache, no-store',
        ),
    });

    const response = await handleViewerShell(createRequest(), env);
    const html = await response!.text();

    expect(response!.headers.get('Cache-Control')).toBe(
      'private, no-cache, no-store',
    );
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
  });

  it('クエリ付きの URL も、閲覧ページとして扱い、HEAD は扱わない。', async () => {
    const { env } = createEnv();

    expect(
      (await handleViewerShell(createRequest(`/p/${DOCUMENT_ID}?a=1`), env))
        ?.status,
    ).toBe(200);
    expect(
      await handleViewerShell(createRequest(`/p/${DOCUMENT_ID}`, 'HEAD'), env),
    ).toBeNull();
  });

  it('API が文書を見つけられない場合は、従来の画面へ渡すため `null` を返す。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { env, assetsFetch } = createEnv({
      api: async () =>
        jsonResponse(
          { error: { message: '見つかりません。' } },
          404,
          'no-store',
        ),
    });

    expect(await handleViewerShell(createRequest(), env)).toBeNull();
    expect(assetsFetch).not.toHaveBeenCalled();
  });

  it('API への接続に失敗した場合は、`null` を返す。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { env } = createEnv({
      api: async () => {
        throw new Error('接続の失敗を模した例外。');
      },
    });

    expect(await handleViewerShell(createRequest(), env)).toBeNull();
  });

  it('殻の HTML を取得できない場合は、`null` を返す。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const template of [
      async () => new Response('', { status: 404 }),
      async () => {
        throw new Error('取得の失敗を模した例外。');
      },
    ]) {
      const { env } = createEnv({ template });

      expect(await handleViewerShell(createRequest(), env)).toBeNull();
    }
  });

  it('殻の組み立てで例外が出た場合は、`null` を返して従来の画面へ渡す。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { env } = createEnv({
      template: async () =>
        ({
          ok: true,
          text: async () => {
            throw new Error('読み込みの失敗を模した例外。');
          },
        }) as unknown as Response,
    });

    expect(await handleViewerShell(createRequest(), env)).toBeNull();
  });

  it('OGP 画像が無い文書は、本文の先頭の画像を使わず、既定の画像を `og:image` にする。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse(
          createMeta({
            ogpImageKey: undefined,
            excerpt: '# 見出し\n\n![図](/api/assets/exp-7d/uploads/doc/a.png)',
          }),
        ),
    });

    const html = await (await handleViewerShell(createRequest(), env))!.text();

    expect(html).not.toContain('/api/assets/exp-7d/uploads/doc/a.png');
    expect(html).toContain('/ogp.jpeg');
  });

  it('保護の文書は、共通の伏せた題名を入れる。', async () => {
    const { env } = createEnv({
      api: async () =>
        jsonResponse(
          {
            document: createMeta({
              visibility: 'protected',
              isProtected: true,
            }),
          },
          401,
          'private, no-cache, no-store',
        ),
    });

    const html = await (await handleViewerShell(createRequest(), env))!.text();

    expect(html).toContain(`<title>${MASKED_OGP_TITLE}</title>`);
  });

  it('実行時の API の URL がある場合だけ、その値でブラウザの接続先を上書きする。', async () => {
    const withUrl = createEnv({ publicApiUrl: ' https://api.example.com/ ' });
    const withoutUrl = createEnv();

    const overridden = await (await handleViewerShell(
      createRequest(),
      withUrl.env,
    ))!.text();
    const plain = await (await handleViewerShell(
      createRequest(),
      withoutUrl.env,
    ))!.text();

    expect(overridden).toContain(
      '<script>window.__PATTO_API_URL__="https://api.example.com";</script>',
    );
    expect(plain).not.toContain('window.__PATTO_API_URL__');
  });

  it('本番の設定では、OGP 画像の URL に、実行時の API の URL を使う。', async () => {
    vi.stubEnv('DEV', false);
    const { env } = createEnv({ publicApiUrl: 'https://api.example.com' });

    const html = await (await handleViewerShell(createRequest(), env))!.text();

    expect(html).toContain(
      'content="https://api.example.com/api/assets/exp-7d/uploads/doc/og.png"',
    );
    vi.unstubAllEnvs();
  });
});
