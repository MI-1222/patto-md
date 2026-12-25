// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MyPageContainer } from '../MyPageContainer';
import type { AuthUser } from '@patto-md/shared';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('MyPageContainer 画面コンテナの動作検証', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.restoreAllMocks();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/auth/me')) {
          return Promise.resolve({
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({ user: null }),
          } as unknown as Response);
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ items: [], tokens: [], clients: [] }),
        } as unknown as Response);
      }),
    );
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('トークン管理だけを表示し、タブとドキュメント一覧は出さない。', async () => {
    window.history.replaceState(null, '', '/my?tab=tokens');

    await act(async () => {
      root.render(
        <MyPageContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={null}
        />,
      );
    });

    expect(container.querySelector('h1')?.textContent).toBe('設定');
    expect(container.textContent).toContain(
      'パーソナルアクセストークン(PAT)の発行・管理',
    );
    expect(container.textContent).not.toContain('作成・投稿したドキュメント');
    expect(container.textContent).not.toContain('マイドキュメント');
  });

  it('静的な画面では、ログイン状態の要求を 1 本だけ送る。', async () => {
    window.history.replaceState(null, '', '/my?tab=tokens');

    await act(async () => {
      root.render(<MyPageContainer apiBaseUrl="http://localhost:8787" />);
    });

    const meRequests = vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url).includes('/api/auth/me'));
    expect(meRequests).toHaveLength(1);
  });

  it('マイ文書への導線を、`?mine=1` の文書一覧へのリンクとして表示する。', async () => {
    window.history.replaceState(null, '', '/my?tab=tokens');

    await act(async () => {
      root.render(
        <MyPageContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={null}
        />,
      );
    });

    const link = Array.from(container.querySelectorAll('a')).find((a) =>
      a.textContent?.includes('マイ文書を開く'),
    );
    expect(link?.getAttribute('href')).toBe('/documents?mine=1');
  });

  it('ログイン済みユーザーの場合にPAT設定一覧ヘッダーが表示される。', async () => {
    window.history.replaceState(null, '', '/my?tab=tokens');

    const mockUser: AuthUser = {
      provider: 'github',
      providerUserId: '999',
      username: 'Logged-in Dev',
      avatarUrl: 'https://example.com/avatar.png',
    };

    await act(async () => {
      root.render(
        <MyPageContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={mockUser}
        />,
      );
    });

    expect(container.textContent).toContain('APIトークン設定 (PAT)');
  });

  it('ログイン中だけ、ログアウトの操作を表示する。', async () => {
    window.history.replaceState(null, '', '/my?tab=tokens');

    const mockUser: AuthUser = {
      provider: 'github',
      providerUserId: '999',
      username: 'Logged-in Dev',
      avatarUrl: 'https://example.com/avatar.png',
    };

    await act(async () => {
      root.render(
        <MyPageContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={mockUser}
        />,
      );
    });
    const hasLogout = () =>
      Array.from(container.querySelectorAll('button')).some(
        (button) => button.textContent === 'ログアウトする',
      );
    expect(hasLogout()).toBe(true);

    await act(async () => {
      root.render(
        <MyPageContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={null}
        />,
      );
    });
    expect(hasLogout()).toBe(false);
  });

  it('initialUser が渡されている場合、マウント時に不要なクライアント側認証API呼び出しが行われない。', async () => {
    window.history.replaceState(null, '', '/my?tab=tokens');

    let authMeCallCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/auth/me')) {
          authMeCallCount += 1;
          return Promise.resolve({
            ok: true,
            status: 200,
            headers: new Headers(),
            json: async () => ({ user: null }),
          } as unknown as Response);
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ tokens: [], clients: [] }),
        } as unknown as Response);
      }),
    );

    const mockUser: AuthUser = {
      provider: 'github',
      providerUserId: '999',
      username: 'Logged-in Dev',
      avatarUrl: 'https://example.com/avatar.png',
    };

    await act(async () => {
      root.render(
        <MyPageContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={mockUser}
        />,
      );
    });

    expect(authMeCallCount).toBe(0);
  });

  /** 画面の欄の見出し (`h2`)。 */
  const headings = () =>
    Array.from(container.querySelectorAll('h2')).map((h2) => h2.textContent);

  it('静的な画面でログイン済みなら、ログイン状態を 1 回だけ取得し、アカウント、トークン、Gemini との連携、表示名、ログアウトの順に出す。', async () => {
    window.history.replaceState(null, '', '/my?tab=tokens');
    const user: AuthUser = {
      provider: 'github',
      providerUserId: '999',
      username: 'Logged-in Dev',
      avatarUrl: 'https://example.com/avatar.png',
    };
    const fetchMock = vi
      .fn()
      .mockImplementation(async (url: unknown) =>
        String(url).includes('/api/auth/me')
          ? new Response(JSON.stringify({ user }), { status: 200 })
          : new Response(
              JSON.stringify({ tokens: [], clients: [], displayName: null }),
              { status: 200 },
            ),
      );
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(<MyPageContainer apiBaseUrl="https://api.example.test" />);
    });

    expect(headings()).toEqual([
      'アカウント',
      'APIトークン設定 (PAT)',
      'Geminiとの連携',
      '表示名',
      'ログアウト',
    ]);
    const account = container.querySelector('section');
    expect(account?.textContent).toContain('Logged-in Dev');
    expect(account?.textContent).toContain('GitHubでログイン中');
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).includes('/api/auth/me'),
      ),
    ).toHaveLength(1);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain(
      'https://api.example.test/api/user/oauth-clients',
    );
  });

  it('Discord で入った場合は、アカウントの欄に Discord と示す。', async () => {
    await act(async () => {
      root.render(
        <MyPageContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={{
            provider: 'discord',
            providerUserId: '1',
            username: 'discord-user',
            avatarUrl: null,
          }}
        />,
      );
    });

    expect(container.querySelector('section')?.textContent).toBe(
      'アカウントdiscord-userDiscordでログイン中',
    );
  });

  it('ログイン状態が分かるまでは、読み込み中の表示だけにする。', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => {
        await held;
        return new Response(JSON.stringify({ user: null }), { status: 200 });
      }),
    );

    await act(async () => {
      root.render(<MyPageContainer apiBaseUrl="http://localhost:8787" />);
    });

    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      '読み込み中です。',
    );
    expect(headings()).toEqual([]);
    expect(container.textContent).not.toContain('でログイン');

    await act(async () => {
      release();
    });
  });

  it('未ログインでは、ログインの案内だけを出し、表示名とログアウトの欄は出さない。', async () => {
    window.history.replaceState(null, '', '/my?tab=tokens');

    await act(async () => {
      root.render(<MyPageContainer apiBaseUrl="http://localhost:8787" />);
    });

    expect(headings()).toEqual(['パーソナルアクセストークン(PAT)の発行・管理']);
    const login = Array.from(container.querySelectorAll('a')).find(
      (a) => a.textContent === 'GitHubでログイン',
    );
    expect(new URL(login!.href).searchParams.get('return_to')).toBe(
      '/my?tab=tokens',
    );
  });

  it('ログイン状態を取得できなければ、ログインを促さず、再試行で取り直す。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let isDown = true;
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockImplementation(async () =>
          isDown
            ? new Response('{}', { status: 503 })
            : new Response(JSON.stringify({ user: null }), { status: 200 }),
        ),
    );

    await act(async () => {
      root.render(<MyPageContainer apiBaseUrl="http://localhost:8787" />);
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'ログイン状態の取得に失敗しました。',
    );
    expect(container.textContent).not.toContain('でログイン');

    isDown = false;
    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent === '再試行')
        ?.click();
    });

    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain('GitHubでログイン');
  });

  describe('旧 /my(マイドキュメント)からの転送', () => {
    /** `window.location.replace` に渡された転送先を集めるスパイ。 */
    let replaceSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      replaceSpy = vi.fn();
    });

    /** 指定のクエリで `/my` を開いた状態にして、描画する。 */
    const renderWithSearch = async (search: string) => {
      vi.spyOn(window, 'location', 'get').mockReturnValue({
        search,
        replace: replaceSpy,
      } as unknown as Location);
      await act(async () => {
        root.render(<MyPageContainer apiBaseUrl="http://localhost:8787" />);
      });
    };

    it('tab の無い /my は、mine=1 の文書一覧へ転送し、何も描画しない。', async () => {
      await renderWithSearch('');

      expect(replaceSpy).toHaveBeenCalledWith('/documents?mine=1');
      expect(container.textContent).toBe('');
      expect(fetch).not.toHaveBeenCalled();
    });

    it('旧 /my の page と tag は、転送先へ引き継ぐ。', async () => {
      await renderWithSearch('?page=2&tag=rust');

      expect(replaceSpy).toHaveBeenCalledWith(
        '/documents?mine=1&page=2&tag=rust',
      );
    });

    it('tab=tokens の /my は、転送せずに描画する。', async () => {
      await renderWithSearch('?tab=tokens');

      expect(replaceSpy).not.toHaveBeenCalled();
      expect(container.querySelector('h1')?.textContent).toBe('設定');
    });
  });
});
