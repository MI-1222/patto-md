// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  AuthUser,
  DocumentListResponse,
  FolderListItem,
} from '@patto-md/shared';
import { DocumentListContainer } from '../DocumentListContainer';
import { DOCUMENT_LIST_URL_CHANGED_EVENT } from '../../../lib/ui/headerNav';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';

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

/** 期限が近い文書だけを持つ一覧。 */
const APPROACHING_LIST: DocumentListResponse = {
  items: [
    {
      id: 'aaaaaaaaaa01',
      title: 'もうすぐ期限の文書',
      description: null,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      visibility: 'public',
      createdAt: '2026-12-15T00:00:00.000Z',
      attachmentCount: 0,
      tags: [],
      folder: null,
    },
  ],
  page: 1,
  limit: 12,
  hasNext: false,
};

/** 自分のフォルダ。 */
const OWNED_FOLDERS: FolderListItem[] = [
  {
    id: 'o',
    slug: 'slug-o',
    title: 'その他',
    description: null,
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 1,
    createdAt: '2026-12-15T00:00:00.000Z',
  },
];

describe('自分の文書の有効期限での絞り込み(`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clearTagCandidates();
    window.history.replaceState(null, '', '/documents?mine=1');
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const body =
        url.pathname === '/api/auth/me'
          ? { user: USER }
          : url.pathname === '/api/folders'
            ? {
                items: OWNED_FOLDERS,
                page: 1,
                limit: 100,
                total: OWNED_FOLDERS.length,
                totalPages: 1,
              }
            : url.pathname === '/api/tags'
              ? { items: [], basis: 'all' }
              : url.searchParams.get('expiry') === 'approaching'
                ? APPROACHING_LIST
                : EMPTY_LIST;
      return new Response(JSON.stringify(body), { status: 200 });
    });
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

  const documentUrls = () =>
    fetchMock.mock.calls
      .map(([input]) => new URL(String(input)))
      .filter((url) => url.pathname === '/api/documents');

  const renderList = async (user: AuthUser | null = USER) => {
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={EMPTY_LIST}
          apiBaseUrl="http://localhost:8787"
          initialUser={user}
        />,
      );
    });
  };

  const button = (label: string) =>
    Array.from(container.querySelectorAll('button')).find((b) =>
      (b.getAttribute('aria-label') ?? b.textContent ?? '').includes(label),
    );

  const click = async (target: HTMLElement | undefined) => {
    await act(async () => {
      target?.click();
    });
  };

  it('ログイン中の自分の文書では、「期限が近い」と「猶予中」の選択肢を出す。', async () => {
    await renderList();

    expect(button('期限が近い')).toBeDefined();
    expect(button('猶予中')).toBeDefined();
  });

  it('全体の一覧と、未ログインの自分の文書では、選択肢を出さない。', async () => {
    window.history.replaceState(null, '', '/documents');
    await renderList();
    expect(button('期限が近い')).toBeUndefined();

    window.history.replaceState(null, '', '/documents?mine=1');
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await renderList(null);
    expect(button('期限が近い')).toBeUndefined();
  });

  it('「期限が近い」を選ぶと、expiry を付けて取り直し、URL に反映して、文書を出す。', async () => {
    await renderList();
    await click(button('期限が近い'));

    expect(documentUrls().at(-1)?.searchParams.get('expiry')).toBe(
      'approaching',
    );
    expect(window.location.search).toBe('?mine=1&expiry=approaching');
    expect(button('期限が近い')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('もうすぐ期限の文書');
  });

  it('同じ選択肢をもう一度押すと、絞り込みを解除する。', async () => {
    await renderList();
    await click(button('猶予中'));
    expect(documentUrls().at(-1)?.searchParams.get('expiry')).toBe('grace');

    await click(button('猶予中'));

    expect(documentUrls().at(-1)?.searchParams.has('expiry')).toBe(false);
    expect(window.location.search).toBe('?mine=1');
  });

  it('別の選択肢へ切り替えると、expiry を置き換える。', async () => {
    await renderList();
    await click(button('期限が近い'));
    await click(button('猶予中'));

    expect(documentUrls().at(-1)?.searchParams.get('expiry')).toBe('grace');
    expect(button('期限が近い')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('URL の expiry で開くと、絞り込んで取得する。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1&expiry=grace');
    await renderList();

    expect(documentUrls().at(-1)?.searchParams.get('expiry')).toBe('grace');
    expect(button('猶予中')?.getAttribute('aria-pressed')).toBe('true');
  });

  it.each([
    ['approaching', '期限が近いドキュメントはありません。'],
    ['grace', '猶予期間中のドキュメントはありません。'],
  ] as const)(
    '%s で該当が無いときは、その旨と解除の導線を出し、投稿を促す案内は出さない。',
    async (expiry, message) => {
      window.history.replaceState(
        null,
        '',
        `/documents?mine=1&expiry=${expiry}`,
      );
      fetchMock.mockImplementation(async (input: string | URL | Request) => {
        const url = new URL(String(input));
        const body =
          url.pathname === '/api/auth/me'
            ? { user: USER }
            : url.pathname === '/api/folders'
              ? { items: [], page: 1, limit: 100, total: 0, totalPages: 0 }
              : EMPTY_LIST;
        return new Response(JSON.stringify(body), { status: 200 });
      });
      await renderList();

      expect(container.textContent).toContain(message);
      expect(container.textContent).not.toContain('アカウントに保存された');
      expect(container.textContent).not.toContain('ドキュメントを公開する');
      await click(button('絞り込みを解除'));
      expect(window.location.search).toBe('?mine=1');
    },
  );

  it('自分の文書のみを外して、また付けても、有効期限の絞り込みは戻らない。', async () => {
    await renderList();
    await click(button('期限が近い'));
    await click(button('自分の文書のみ'));
    expect(window.location.search).toBe('');

    await click(button('自分の文書のみ'));

    expect(window.location.search).toBe('?mine=1');
    expect(documentUrls().at(-1)?.searchParams.has('expiry')).toBe(false);
    expect(button('期限が近い')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('戻る操作で、有効期限の絞り込みのある URL へ戻ると、絞り込みも戻る。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1&expiry=grace');
    await renderList();
    await click(button('期限が近い'));
    expect(button('猶予中')?.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      window.history.replaceState(null, '', '/documents?mine=1&expiry=grace');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(button('猶予中')?.getAttribute('aria-pressed')).toBe('true');
    expect(documentUrls().at(-1)?.searchParams.get('expiry')).toBe('grace');
  });

  it('フォルダを選んでも、有効期限の絞り込みを引き継ぐ。フォルダの絞り込みを外しても同じ。', async () => {
    await renderList();
    await click(button('猶予中'));

    await click(
      Array.from(container.querySelectorAll('nav button')).find(
        (b) =>
          !b.getAttribute('aria-label') && b.textContent?.includes('その他'),
      ) as HTMLElement,
    );
    const last = documentUrls().at(-1);
    expect(last?.searchParams.get('folder')).toBe('slug-o');
    expect(last?.searchParams.get('expiry')).toBe('grace');
    expect(window.location.search).toBe('?mine=1&expiry=grace&folder=slug-o');

    await click(button('フォルダの絞り込みを解除'));
    expect(documentUrls().at(-1)?.searchParams.get('expiry')).toBe('grace');
    expect(window.location.search).toBe('?mine=1&expiry=grace');
  });

  it('タグで絞り込んでも、有効期限の絞り込みと AND で取得する。', async () => {
    window.history.replaceState(
      null,
      '',
      '/documents?mine=1&expiry=approaching&tag=rust',
    );
    await renderList();

    const last = documentUrls().at(-1);
    expect(last?.searchParams.get('tag')).toBe('rust');
    expect(last?.searchParams.get('expiry')).toBe('approaching');
  });

  it('絞り込みを変えると、URL の page を消して 1 ページ目へ戻る。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1&page=3');
    await renderList();

    await click(button('猶予中'));

    expect(window.location.search).toBe('?mine=1&expiry=grace');
    expect(documentUrls().at(-1)?.searchParams.get('page')).toBe('1');
  });

  it('絞り込みの URL を書き換えたら、ヘッダーの強調を合わせさせるイベントを送る。', async () => {
    // 送信の時点で、URL が書き換わった後であることを確かめるため、そのときの検索文字列を控える。
    const searches: string[] = [];
    const listener = () => searches.push(window.location.search);
    window.addEventListener(DOCUMENT_LIST_URL_CHANGED_EVENT, listener);
    try {
      await renderList();

      // 初期の URL は `?mine=1` のため、解除すると検索文字列が空になる。
      await click(button('自分の文書のみ'));
      expect(searches.at(-1)).toBe('');

      await click(button('自分の文書のみ'));
      expect(searches.at(-1)).toBe('?mine=1');
    } finally {
      window.removeEventListener(DOCUMENT_LIST_URL_CHANGED_EVENT, listener);
    }
  });
});
