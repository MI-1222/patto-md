import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createShellHtmlResponse,
  fetchShellTemplate,
  isShellRequest,
  resolveRuntimeApiUrl,
  resolveShellApi,
  resolveShellRedirect,
  type ShellEnv,
} from '../shellCommon';

/** 資産の取得を差し替えた、Worker の環境を作る。 */
function createEnv(overrides: Partial<ShellEnv> = {}): ShellEnv {
  return {
    VIEWER_SHELL: '1',
    ASSETS: { fetch: vi.fn(async () => new Response('<html></html>')) },
    ...overrides,
  };
}

describe('殻の処理に共通の部品(src/lib/shell/shellCommon.ts)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('isShellRequest', () => {
    it('経路が有効で GET の場合は、扱う。', () => {
      expect(
        isShellRequest(new Request('https://patto.test/p/abc'), createEnv()),
      ).toBe(true);
    });

    it.each([undefined, '', '0', 'true'])(
      '環境変数が %s の場合は、扱わない。',
      (value) => {
        expect(
          isShellRequest(
            new Request('https://patto.test/p/abc'),
            createEnv({ VIEWER_SHELL: value }),
          ),
        ).toBe(false);
      },
    );

    it.each(['POST', 'HEAD'])('%s の場合は、扱わない。', (method) => {
      expect(
        isShellRequest(
          new Request('https://patto.test/p/abc', { method }),
          createEnv(),
        ),
      ).toBe(false);
    });
  });

  describe('resolveShellRedirect', () => {
    it('workers.dev で受けた場合は、正規のオリジンへ恒久的に転送する応答を返却。', () => {
      const response = resolveShellRedirect(
        new Request('https://patto-md.example.workers.dev/p/abc?x=1'),
        createEnv({ FRONTEND_ORIGIN: 'https://patto.test' }),
      );

      expect(response?.status).toBe(301);
      expect(response?.headers.get('Location')).toBe(
        'https://patto.test/p/abc?x=1',
      );
    });

    it('正規のオリジンで受けた場合は、null を返却。', () => {
      expect(
        resolveShellRedirect(
          new Request('https://patto.test/p/abc'),
          createEnv({ FRONTEND_ORIGIN: 'https://patto.test' }),
        ),
      ).toBeNull();
    });

    it('正規のオリジンが設定されていない場合は、null を返却。', () => {
      expect(
        resolveShellRedirect(
          new Request('https://patto-md.example.workers.dev/p/abc'),
          createEnv(),
        ),
      ).toBeNull();
    });
  });

  describe('resolveShellApi', () => {
    it('Service Binding がある場合は、束縛した fetch で、引数を渡して呼ぶ。', async () => {
      const binding = {
        fetch: vi.fn(async function (this: unknown, _input: unknown) {
          return new Response(String(this === binding));
        }),
      };
      const { fetcher } = resolveShellApi(createEnv({ API: binding }));

      const response = await fetcher('https://api.test/x');

      expect(binding.fetch).toHaveBeenCalledTimes(1);
      expect(binding.fetch.mock.calls[0][0]).toBe('https://api.test/x');
      expect(await response.text()).toBe('true');
    });

    it('本番では、実行時の環境変数の API の URL を、ベース URL にする。', () => {
      vi.stubEnv('DEV', false);

      expect(
        resolveShellApi(createEnv({ PUBLIC_API_URL: 'https://api.test/' }))
          .apiBaseUrl,
      ).toBe('https://api.test');
    });

    it('Service Binding が無い場合は、グローバルの fetch を使う。', () => {
      expect(resolveShellApi(createEnv()).fetcher).toBe(fetch);
    });
  });

  describe('resolveRuntimeApiUrl', () => {
    it('前後の空白と末尾のスラッシュを取り除いて返却。', () => {
      expect(
        resolveRuntimeApiUrl(
          createEnv({ PUBLIC_API_URL: ' https://api.test// ' }),
        ),
      ).toBe('https://api.test');
    });

    it.each([undefined, '', '   '])(
      '値が %j の場合は、undefined を返却。',
      (value) => {
        expect(
          resolveRuntimeApiUrl(createEnv({ PUBLIC_API_URL: value })),
        ).toBeUndefined();
      },
    );
  });

  describe('fetchShellTemplate', () => {
    const url = new URL('https://patto.test/p/abc?x=1');

    it('受けた要求と同じオリジンの、資産のパスから取得して返却。', async () => {
      const env = createEnv();

      const response = await fetchShellTemplate(
        env,
        url,
        '/viewer-shell',
        'ログ',
      );

      expect(await response?.text()).toBe('<html></html>');
      expect(vi.mocked(env.ASSETS.fetch)).toHaveBeenCalledTimes(1);
      expect(String(vi.mocked(env.ASSETS.fetch).mock.calls[0][0])).toBe(
        'https://patto.test/viewer-shell',
      );
    });

    it('成功の状態でない場合は、ログに出さず null を返却。', async () => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const env = createEnv({
        ASSETS: { fetch: vi.fn(async () => new Response('', { status: 404 })) },
      });

      expect(
        await fetchShellTemplate(env, url, '/viewer-shell', 'ログ'),
      ).toBeNull();
      expect(consoleError).not.toHaveBeenCalled();
    });

    it('取得で例外が出た場合は、見出しつきでログに出して null を返却。', async () => {
      const error = new Error('失敗');
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const env = createEnv({
        ASSETS: {
          fetch: vi.fn(async () => {
            throw error;
          }),
        },
      });

      expect(
        await fetchShellTemplate(env, url, '/viewer-shell', '取得に失敗:'),
      ).toBeNull();
      expect(consoleError).toHaveBeenCalledWith('取得に失敗:', error);
    });
  });

  describe('createShellHtmlResponse', () => {
    it('状態 200 の HTML の応答に、API が示した Cache-Control を付けて返却。', async () => {
      const response = createShellHtmlResponse(
        '<p>x</p>',
        'public, max-age=60',
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe(
        'text/html; charset=utf-8',
      );
      expect(response.headers.get('Cache-Control')).toBe('public, max-age=60');
      expect(await response.text()).toBe('<p>x</p>');
    });

    it('Cache-Control が無い場合は、保存させない。', () => {
      expect(
        createShellHtmlResponse('<p>x</p>', null).headers.get('Cache-Control'),
      ).toBe('no-store');
    });
  });
});
