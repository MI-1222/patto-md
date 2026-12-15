// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AuthUser, DocumentListResponse } from '@patto-md/shared';
import { DocumentListContainer } from '../DocumentListContainer';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('ドキュメント一覧のページ送り (`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;

  /** 2 ページ分の文書がある一覧の初期データ。ページ送りの操作部を描画させる。 */
  const twoPageData: DocumentListResponse = {
    items: [],
    page: 1,
    limit: 12,
    hasNext: true,
  };

  /**
   * `matchMedia` を、動きを減らす設定の有無を返すモックに差し替える。
   *
   * @param reduce - `(prefers-reduced-motion: reduce)` に一致させるかどうか。
   */
  const mockReducedMotion = (reduce: boolean) =>
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: reduce && query === '(prefers-reduced-motion: reduce)',
          media: query,
        }) as MediaQueryList,
    );

  /**
   * 一覧を描画して「次へ」を押し、その間の `window.scrollTo` の呼び出しを記録したスパイを返す。
   *
   * @returns `window.scrollTo` のスパイ。
   */
  const clickNextPage = async () => {
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={twoPageData}
          apiBaseUrl="http://localhost:8787"
          initialUser={null}
        />,
      );
    });

    const nextButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === '次へ',
    );
    expect(nextButton).toBeDefined();

    await act(async () => {
      nextButton?.click();
    });

    return scrollSpy;
  };

  beforeEach(() => {
    window.history.replaceState(null, '', '/');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ ...twoPageData, page: 2 }),
    } as unknown as Response);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = originalFetch;
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('動きを減らす設定では、ページ送りで滑らかにせず (`auto`) 先頭へ戻る。', async () => {
    mockReducedMotion(true);

    const scrollSpy = await clickNextPage();

    expect(scrollSpy).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
  });

  it('動きを減らす設定が無ければ、ページ送りで滑らかに (`smooth`) 先頭へ戻る。', async () => {
    mockReducedMotion(false);

    const scrollSpy = await clickNextPage();

    expect(scrollSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });

  /** 一覧のボタンを、表示の文字で探す。 */
  const findButton = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === label,
    );

  it('次のページが無い先頭のページでは、ページ送りの操作部を表示しない。', async () => {
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={{ ...twoPageData, hasNext: false }}
          apiBaseUrl="http://localhost:8787"
          initialUser={null}
        />,
      );
    });

    expect(findButton('次へ')).toBeUndefined();
    expect(container.textContent).not.toContain('ページ目');
  });

  it('次のページがある先頭のページでは、「前へ」を押せず、「次へ」を押せる。', async () => {
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={twoPageData}
          apiBaseUrl="http://localhost:8787"
          initialUser={null}
        />,
      );
    });

    expect(findButton('前へ')?.disabled).toBe(true);
    expect(findButton('次へ')?.disabled).toBe(false);
    expect(container.textContent).toContain('1 ページ目');
    expect(container.textContent).not.toContain('件中');
    expect(findButton('2')).toBeUndefined();
  });

  it('最後のページでは、「次へ」を押せず、現在のページ番号を表示する。', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ ...twoPageData, page: 2, hasNext: false }),
    } as unknown as Response);
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={twoPageData}
          apiBaseUrl="http://localhost:8787"
          initialUser={null}
        />,
      );
    });
    await act(async () => {
      findButton('次へ')?.click();
    });

    expect(findButton('前へ')?.disabled).toBe(false);
    expect(findButton('次へ')?.disabled).toBe(true);
    expect(container.textContent).toContain('2 ページ目');
  });
});

describe('初期ユーザーを渡さない場合の初回の読み込み (`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;

  /** `/api/auth/me` が返すログイン中のユーザー。 */
  const loggedInUser: AuthUser = {
    provider: 'github',
    providerUserId: '1',
    username: 'account-owner',
    avatarUrl: null,
  };

  /** 空の一覧。初期データとして渡す。 */
  const emptyData: DocumentListResponse = {
    items: [],
    page: 1,
    limit: 12,
    hasNext: false,
  };

  /** アカウントに保存した文書だけを持つ一覧。`mine=true` の応答に使う。 */
  const accountData: DocumentListResponse = {
    items: [
      {
        id: 'accountDoc01',
        title: 'アカウントに保存した文書',
        description: null,
        expiresAt: null,
        createdAt: '2026-12-10T00:00:00.000Z',
        visibility: 'public',
        attachmentCount: 0,
      },
    ],
    page: 1,
    limit: 12,
    hasNext: false,
  };

  /**
   * 呼び出された URL に応じて応答を返す `fetch` のモック。
   * `/api/auth/me` はログイン中のユーザーを、`mine=true` の一覧はアカウントの文書を返す。
   */
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = url.includes('/api/auth/me')
      ? { user: loggedInUser }
      : url.includes('mine=true')
        ? accountData
        : emptyData;
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => body,
    } as unknown as Response;
  });

  beforeEach(() => {
    window.history.replaceState(null, '', '/my');
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchMock.mockClear();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = originalFetch;
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('初期ユーザーを渡さない場合、ブラウザでログインを確かめ、アカウントの文書を表示する。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={emptyData}
          apiBaseUrl="http://localhost:8787"
        />,
      );
    });

    expect(container.textContent).toContain('アカウントに保存した文書');
    const authMeCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes('/api/auth/me'),
    );
    expect(authMeCalls).toHaveLength(1);
  });
});

describe('自分の文書のみの切り替えを往復したときのページ送り (`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;

  const loggedInUser: AuthUser = {
    provider: 'github',
    providerUserId: '1',
    username: 'account-owner',
    avatarUrl: null,
  };

  /** 指定したページと、次のページの有無を持つ一覧。 */
  const pageOf = (page: number, hasNext: boolean): DocumentListResponse => ({
    items: [
      {
        id: `mineDoc${page}`.padEnd(12, '0'),
        title: `自分の文書 P${page}`,
        description: null,
        expiresAt: null,
        createdAt: '2026-12-10T00:00:00.000Z',
        visibility: 'public',
        attachmentCount: 0,
      },
    ],
    page,
    limit: 12,
    hasNext,
  });

  /** `mine=true` の URL で要求された `page` の記録。 */
  const minePages: number[] = [];
  /** 公開一覧 (`mine` なし) で要求された `page` の記録。 */
  const allPages: number[] = [];
  /** 値を入れると、`mine=true` の応答を、この Promise が解決するまで待たせる。 */
  let holdMine: Promise<void> | null = null;

  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(
      typeof input === 'string' ? input : input.toString(),
      'http://localhost',
    );
    let body: unknown;
    if (url.pathname === '/api/auth/me') {
      body = { user: loggedInUser };
    } else if (url.pathname === '/api/folders') {
      body = { items: [], page: 1, limit: 100, total: 0, totalPages: 1 };
    } else if (url.searchParams.get('mine') === 'true') {
      const page = Number(url.searchParams.get('page') ?? '1');
      minePages.push(page);
      if (holdMine) await holdMine;
      body = pageOf(page, page < 2);
    } else {
      const page = Number(url.searchParams.get('page') ?? '1');
      allPages.push(page);
      body = pageOf(page, page < 2);
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => body,
    } as unknown as Response;
  });

  const findButton = (label: string) =>
    Array.from(container.querySelectorAll('button')).find((button) =>
      button.textContent?.includes(label),
    );

  beforeEach(() => {
    window.history.replaceState(null, '', '/documents');
    localStorage.clear();
    minePages.length = 0;
    allPages.length = 0;
    holdMine = null;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchMock.mockClear();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = originalFetch;
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('自分の文書の最後のページから、切り替えを往復しても、1 ページ目を取り直して操作部を表示する。', async () => {
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={pageOf(1, false)}
          apiBaseUrl="http://localhost:8787"
          initialUser={loggedInUser}
        />,
      );
    });
    await act(async () => {
      findButton('自分の文書のみ')?.click();
    });
    await act(async () => {
      findButton('次へ')?.click();
    });
    expect(container.textContent).toContain('2 ページ目');
    expect(findButton('次へ')?.disabled).toBe(true);

    await act(async () => {
      findButton('自分の文書のみ')?.click();
    });
    await act(async () => {
      findButton('自分の文書のみ')?.click();
    });

    expect(minePages.at(-1)).toBe(1);
    expect(container.textContent).toContain('自分の文書 P1');
    expect(findButton('次へ')?.disabled).toBe(false);
    expect(container.textContent).toContain('1 ページ目');
  });

  it('全体の最後のページから、切り替えを往復しても、1 ページ目を取り直す。', async () => {
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={pageOf(1, true)}
          apiBaseUrl="http://localhost:8787"
          initialUser={loggedInUser}
        />,
      );
    });
    await act(async () => {
      findButton('次へ')?.click();
    });
    expect(allPages.at(-1)).toBe(2);
    expect(container.textContent).toContain('2 ページ目');

    await act(async () => {
      findButton('自分の文書のみ')?.click();
    });
    await act(async () => {
      findButton('自分の文書のみ')?.click();
    });

    expect(allPages.at(-1)).toBe(1);
    expect(findButton('次へ')?.disabled).toBe(false);
    expect(container.textContent).toContain('1 ページ目');
  });

  it('一覧を読み込んでいる間は、自分の文書のみの切り替えを押せない。', async () => {
    let release: () => void = () => {};
    holdMine = new Promise<void>((resolve) => {
      release = resolve;
    });
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={pageOf(1, false)}
          apiBaseUrl="http://localhost:8787"
          initialUser={loggedInUser}
        />,
      );
    });
    await act(async () => {
      findButton('自分の文書のみ')?.click();
    });

    expect(findButton('自分の文書のみ')?.disabled).toBe(true);

    await act(async () => {
      release();
    });
    expect(findButton('自分の文書のみ')?.disabled).toBe(false);
  });
});
