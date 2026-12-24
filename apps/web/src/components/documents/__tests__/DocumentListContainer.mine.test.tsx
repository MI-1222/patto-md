// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import type { AuthUser, DocumentListResponse } from '@patto-md/shared';
import { DocumentListContainer } from '../DocumentListContainer';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';
import { addMyDocumentId } from '../../../lib/storage/myDocuments';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** 空の一覧の初期データ。 */
const EMPTY_LIST: DocumentListResponse = {
  items: [],
  page: 1,
  limit: 12,
  hasNext: false,
};

/** テスト用のログイン中ユーザー。 */
const USER: AuthUser = {
  provider: 'github',
  providerUserId: '1',
  username: 'tester',
  avatarUrl: null,
};

describe('自分の文書の一覧 (`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearTagCandidates();
    window.history.replaceState(null, '', '/documents');
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchMock = vi.fn(
      async () => new Response(JSON.stringify(EMPTY_LIST), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  /** 一覧の取得 (`/api/documents`) の URL を、呼ばれた順に返す。 */
  const documentUrls = (): URL[] =>
    fetchMock.mock.calls
      .map(([input]) => new URL(String(input)))
      .filter((url) => url.pathname === '/api/documents');

  const renderList = async () => {
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={EMPTY_LIST}
          apiBaseUrl="http://localhost:8787"
          initialUser={USER}
        />,
      );
    });
  };

  it('ページの中には、公開一覧と自分の文書の切り替えを置かない。', async () => {
    await renderList();

    expect(container.textContent).not.toContain('すべての公開ドキュメント');
    expect(container.textContent).not.toContain('自分の投稿');
    expect(container.textContent).not.toContain('自分の文書のみ');
    expect(container.querySelector('h1')?.textContent).toBe(
      '公開ドキュメント一覧',
    );
    expect(document.title).toBe('公開ドキュメント一覧 - patto-md');
  });

  it.each([
    ['/documents', '?page=2'],
    ['/documents?mine=1', '?mine=1&page=2'],
  ])(
    '%s で「次へ」を押すと、次のページを要求して URL に反映する。',
    async (path, expectedSearch) => {
      const firstPage: DocumentListResponse = {
        items: [
          {
            id: 'AbCdEf123456',
            title: '1 ページ目の文書',
            description: null,
            expiresAt: null,
            createdAt: '2026-12-01T00:00:00.000Z',
            attachmentCount: 0,
          },
        ],
        page: 1,
        limit: 12,
        hasNext: true,
      };
      fetchMock.mockImplementation(async (input: string | URL | Request) => {
        const { pathname } = new URL(String(input));
        const body =
          pathname === '/api/auth/me'
            ? { user: USER }
            : pathname === '/api/folders'
              ? EMPTY_LIST
              : firstPage;
        return new Response(JSON.stringify(body), { status: 200 });
      });
      vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
      window.history.replaceState(null, '', path);
      await act(async () => {
        root.render(
          <DocumentListContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={USER}
          />,
        );
      });

      await act(async () => {
        Array.from(container.querySelectorAll('button'))
          .find((button) => button.textContent?.includes('次へ'))
          ?.click();
      });

      expect(documentUrls().at(-1)?.searchParams.get('page')).toBe('2');
      expect(window.location.search).toBe(expectedSearch);
    },
  );

  it('ログイン中に自分の文書が無い場合は、このブラウザに限った表現を使わない。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList();

    expect(container.textContent).toContain('あなたの文書はありません。');
    expect(container.textContent).toContain(
      'アカウントに保存した文書が表示されます。',
    );
    expect(container.textContent).not.toContain('このブラウザ');
  });

  it('未ログインで自分の文書が無い場合は、このブラウザから公開した文書が無いと示す。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await act(async () => {
      root.render(
        <DocumentListContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={null}
        />,
      );
    });

    expect(container.textContent).toContain(
      'このブラウザから公開された文書はありません。',
    );
  });

  it.each([
    ['/documents', true],
    ['/documents?mine=1', false],
  ])(
    '%s では、このブラウザで公開した文書の「あなたの投稿」の有無を %s にする。',
    async (path, isShown) => {
      const list: DocumentListResponse = {
        ...EMPTY_LIST,
        items: [
          {
            id: 'AbCdEf123456',
            title: '自分の文書',
            description: null,
            expiresAt: null,
            createdAt: '2026-12-01T00:00:00.000Z',
            attachmentCount: 0,
          },
        ],
      };
      addMyDocumentId('AbCdEf123456');
      fetchMock.mockImplementation(
        async () => new Response(JSON.stringify(list), { status: 200 }),
      );
      window.history.replaceState(null, '', path);
      await act(async () => {
        root.render(
          <DocumentListContainer
            apiBaseUrl="http://localhost:8787"
            initialUser={USER}
          />,
        );
      });

      expect(container.textContent).toContain('自分の文書');
      expect(container.textContent?.includes('あなたの投稿')).toBe(isShown);
    },
  );

  it('検索の入力欄で、表示中のページだけの絞り込みであることを示す。', async () => {
    await renderList();

    expect(
      container
        .querySelector('input[type="search"]')
        ?.getAttribute('placeholder'),
    ).toBe('このページ内を絞り込み...');
  });

  it('mine=1 の URL で開くと、自分の文書を取得し、見出しとタブの題名をマイ文書にする。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList();

    expect(documentUrls().at(-1)?.searchParams.get('mine')).toBe('true');
    expect(container.querySelector('h1')?.textContent).toBe('マイ文書');
    expect(document.title).toBe('マイ文書 - patto-md');
  });

  it('初期データが無いとき、URL が mine=1 なら最初の描画から自分の文書の見出しと読み込み中の表示にし、マウント後に取得する。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await act(async () => {
      root.render(
        <DocumentListContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={USER}
        />,
      );
    });

    expect(container.querySelector('h1')?.textContent).toBe('マイ文書');
    expect(documentUrls().at(-1)?.searchParams.get('mine')).toBe('true');
  });

  it('初期データが無いとき、URL に絞り込みが無くても全体の一覧をマウント後に取得する。', async () => {
    await act(async () => {
      root.render(
        <DocumentListContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={null}
        />,
      );
    });

    expect(documentUrls()).toHaveLength(1);
    expect(documentUrls()[0].searchParams.get('mine')).toBeNull();
    expect(container.querySelector('h1')?.textContent).toBe(
      '公開ドキュメント一覧',
    );
  });

  it('initialMine を渡すと、サーバー側の描画から自分の文書の見出しと読み込み中の表示にする。', () => {
    const html = renderToString(
      <DocumentListContainer
        initialData={EMPTY_LIST}
        apiBaseUrl="http://localhost:8787"
        initialMine
        initialUser={USER}
      />,
    );

    expect(html).toContain('マイ文書');
    expect(html).toContain('animate-pulse');
    expect(html).not.toContain('現在公開されているドキュメントはありません。');
  });

  it('旧形式の tab=mine の URL も自分の文書として開き、URL を mine=1 へ書き換える。', async () => {
    window.history.replaceState(null, '', '/documents?tab=mine&tag=rust');
    const historyLength = window.history.length;
    await renderList();

    expect(documentUrls().at(-1)?.searchParams.get('mine')).toBe('true');
    expect(window.location.search).toBe('?tag=rust&mine=1');
    expect(window.history.length).toBe(historyLength);
  });

  /** このブラウザの記録にある文書 1 件の一覧。 */
  const LOCAL_LIST: DocumentListResponse = {
    ...EMPTY_LIST,
    items: [
      {
        id: 'AbCdEf123456',
        title: 'このブラウザの文書',
        description: null,
        expiresAt: null,
        createdAt: '2026-12-01T00:00:00.000Z',
        attachmentCount: 0,
      },
    ],
  };

  /** 案内の本文。 */
  const SIGNED_OUT_NOTICE = '端末やブラウザを変更すると表示されません。';

  /** 文書 1 件を返す API で、指定のパスの一覧を、本番と同じく初期ユーザーなしで開く。 */
  const renderWithLocalDocument = async (
    path: string,
    user: AuthUser | null,
    list: DocumentListResponse = LOCAL_LIST,
  ) => {
    addMyDocumentId('AbCdEf123456');
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      const { pathname } = new URL(String(input));
      const body =
        pathname === '/api/auth/me'
          ? { user }
          : pathname === '/api/folders'
            ? EMPTY_LIST
            : list;
      return new Response(JSON.stringify(body), { status: 200 });
    });
    window.history.replaceState(null, '', path);
    await act(async () => {
      root.render(<DocumentListContainer apiBaseUrl="http://localhost:8787" />);
    });
  };

  it.each(['/documents?mine=1', '/documents?mine=1&page=2'])(
    '未ログインの %s に文書があるときも、端末の注意を出し、ログインの後はこの URL へ戻る。',
    async (path) => {
      await renderWithLocalDocument(path, null);

      expect(container.textContent).toContain('このブラウザの文書');
      expect(container.textContent).toContain(SIGNED_OUT_NOTICE);
      const links = Array.from(container.querySelectorAll('a')).filter((a) =>
        a.textContent?.endsWith('でログイン'),
      );
      expect(links.map((a) => a.textContent)).toEqual([
        'GitHubでログイン',
        'Discordでログイン',
      ]);
      for (const link of links) {
        expect(new URL(link.href).searchParams.get('return_to')).toBe(path);
      }
    },
  );

  it.each([
    ['ログイン中の自分の文書', '/documents?mine=1', USER],
    ['未ログインの公開一覧', '/documents', null],
  ])('%s には、端末の注意を出さない。', async (_label, path, user) => {
    await renderWithLocalDocument(path, user);

    expect(container.textContent).toContain('このブラウザの文書');
    expect(container.textContent).not.toContain(SIGNED_OUT_NOTICE);
  });

  it('ページを移る読み込みの間も、端末の注意を出し続ける。', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    await renderWithLocalDocument('/documents?mine=1', null, {
      ...LOCAL_LIST,
      hasNext: true,
    });
    // 解決しない取得を残すと、後続のテストが同じ要求を使い回すため、最後に解決する。
    const releases: Array<() => void> = [];
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          releases.push(() =>
            resolve(
              new Response(JSON.stringify({ user: null }), { status: 200 }),
            ),
          );
        }),
    );

    await act(async () => {
      Array.from(container.querySelectorAll('button'))
        .find((button) => button.textContent?.includes('次へ'))
        ?.click();
    });

    expect(container.textContent).not.toContain('このブラウザの文書');
    expect(container.textContent).toContain(SIGNED_OUT_NOTICE);

    fetchMock.mockImplementation(
      async () => new Response(JSON.stringify(EMPTY_LIST), { status: 200 }),
    );
    await act(async () => {
      releases.forEach((release) => release());
    });
  });

  it('絞り込んだ一覧の取得に失敗して一覧を出せないときは、端末の注意を出さない。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await renderWithLocalDocument('/documents?mine=1', null);
    fetchMock.mockImplementation(async (input: string | URL | Request) =>
      new URL(String(input)).pathname === '/api/auth/me'
        ? new Response(JSON.stringify({ user: null }), { status: 200 })
        : new Response(JSON.stringify({ error: '取得に失敗' }), {
            status: 400,
          }),
    );

    await act(async () => {
      window.history.replaceState(null, '', '/documents?mine=1&tag=rust');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(container.textContent).toContain('取得に失敗');
    expect(container.textContent).not.toContain(SIGNED_OUT_NOTICE);
  });
});
