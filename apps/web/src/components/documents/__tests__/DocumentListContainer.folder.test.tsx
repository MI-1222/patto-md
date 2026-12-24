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

/** テスト用のフォルダを作る。 */
const folder = (
  id: string,
  title: string,
  parentId: string | null = null,
  documentCount = 0,
): FolderListItem => ({
  id,
  slug: `slug-${id}`,
  title,
  description: null,
  parentId,
  depth: parentId ? 1 : 0,
  visibility: 'public',
  effectiveVisibility: 'public',
  acceptSubmissions: false,
  documentCount,
  createdAt: '2026-12-15T00:00:00.000Z',
});

/** 「その他」フォルダの文書だけを持つ一覧。 */
const OTHER_FOLDER_LIST: DocumentListResponse = {
  items: [
    {
      id: 'aaaaaaaaaa01',
      title: 'その他の文書',
      description: null,
      expiresAt: null,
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

/** 自分のフォルダ。親「議事録」の下に子「第 1 四半期」がある。 */
const OWNED_FOLDERS: FolderListItem[] = [
  folder('p', '議事録', null, 2),
  folder('c', '第 1 四半期', 'p', 3),
  folder('o', 'その他', null, 1),
];

describe('自分の文書のフォルダでの絞り込み(`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;
  /** 値を入れると、`slug-p` の一覧の応答を、この Promise が解決するまで待たせる。 */
  let holdParentList: Promise<void> | null = null;

  beforeEach(() => {
    clearTagCandidates();
    window.history.replaceState(null, '', '/documents?mine=1');
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    holdParentList = null;
    fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      if (
        url.pathname === '/api/documents' &&
        url.searchParams.get('folder') === 'slug-p' &&
        holdParentList
      ) {
        await holdParentList;
      }
      const body =
        url.pathname === '/api/auth/me'
          ? { user: USER }
          : url.pathname === '/api/folders'
            ? {
                items: OWNED_FOLDERS,
                page: 1,
                limit: 100,
                hasNext: false,
              }
            : url.pathname === '/api/tags'
              ? { items: [], basis: 'all' }
              : url.searchParams.get('folder') === 'slug-o'
                ? OTHER_FOLDER_LIST
                : EMPTY_LIST;
      return new Response(JSON.stringify(body), { status: 200 });
    });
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

  /** 呼ばれた URL を、パスで絞って順に返す。 */
  const urlsOf = (pathname: string): URL[] =>
    fetchMock.mock.calls
      .map(([input]) => new URL(String(input)))
      .filter((url) => url.pathname === pathname);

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

  /** ツリーのフォルダを選ぶボタンを返す (開閉の矢印は除く)。 */
  const folderButton = (title: string) =>
    Array.from(container.querySelectorAll('nav button')).find(
      (b) => !b.getAttribute('aria-label') && b.textContent?.includes(title),
    ) as HTMLElement | undefined;

  const click = async (target: HTMLElement | undefined) => {
    await act(async () => {
      target?.click();
    });
  };

  it('ログイン中の自分の文書では、自分のフォルダを 1 回だけ取得して、最上位のフォルダを左に出す。', async () => {
    await renderList();

    expect(urlsOf('/api/folders')).toHaveLength(1);
    expect(urlsOf('/api/folders')[0].searchParams.get('mine')).toBe('true');
    expect(button('議事録')).toBeDefined();
    expect(button('その他')).toBeDefined();
    expect(button('第 1 四半期')).toBeUndefined();
  });

  it('全体の一覧と、未ログインの自分の文書では、フォルダを取得せずツリーも出さない。', async () => {
    window.history.replaceState(null, '', '/documents');
    await renderList();
    expect(urlsOf('/api/folders')).toHaveLength(0);
    expect(
      container.querySelector('nav[aria-label="自分のフォルダ"]'),
    ).toBeNull();

    window.history.replaceState(null, '', '/documents?mine=1');
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await renderList(null);
    expect(urlsOf('/api/folders')).toHaveLength(0);
    expect(
      container.querySelector('nav[aria-label="自分のフォルダ"]'),
    ).toBeNull();
  });

  it('矢印でフォルダを開閉しても、通信しない。', async () => {
    await renderList();
    const requestsBefore = fetchMock.mock.calls.length;

    await click(button('議事録を開く'));
    expect(button('第 1 四半期')).toBeDefined();
    await click(button('議事録を閉じる'));
    expect(button('第 1 四半期')).toBeUndefined();

    expect(fetchMock.mock.calls.length).toBe(requestsBefore);
  });

  it('フォルダを選ぶと、そのフォルダの自分の文書を取得し、URL とチップに反映する。', async () => {
    await renderList();
    await click(folderButton('その他'));

    const last = urlsOf('/api/documents').at(-1);
    expect(last?.searchParams.get('mine')).toBe('true');
    expect(last?.searchParams.get('folder')).toBe('slug-o');
    expect(last?.searchParams.has('descendants')).toBe(false);
    expect(window.location.search).toBe('?mine=1&folder=slug-o');
    expect(container.textContent).toContain('フォルダ: その他');
  });

  it('フォルダを選ぶと、そのフォルダの文書を一覧に出す。', async () => {
    await renderList();
    await click(folderButton('その他'));

    expect(container.textContent).toContain('その他の文書');
  });

  it('フォルダを選ぶと、フォルダのページへのリンクを出し、選びなおすと遷移先も替わる。', async () => {
    const pageLink = () =>
      Array.from(container.querySelectorAll('a')).find((a) =>
        a.textContent?.includes('フォルダのページを開く'),
      );
    await renderList();
    expect(pageLink()).toBeUndefined();

    await click(folderButton('その他'));
    expect(pageLink()?.getAttribute('href')).toBe('/f/slug-o');

    await click(folderButton('議事録'));
    expect(pageLink()?.getAttribute('href')).toBe('/f/slug-p');

    await click(button('フォルダの絞り込みを解除'));
    expect(pageLink()).toBeUndefined();
  });

  it('文書の無いフォルダでは、その旨と子孫を含める案内を出し、ブラウザの履歴の案内は出さない。', async () => {
    await renderList();
    await click(folderButton('議事録'));

    expect(container.textContent).toContain(
      'このフォルダには、表示できるドキュメントがありません。',
    );
    expect(container.textContent).toContain('「子孫のフォルダも含める」');
    expect(container.textContent).not.toContain('あなたの文書はありません。');
    expect(container.textContent).not.toContain(
      'アカウントに保存した文書が表示されます。',
    );
  });

  it('応答が追い越されても、最後に選んだフォルダの一覧を残す。', async () => {
    let release: () => void = () => {};
    holdParentList = new Promise<void>((resolve) => {
      release = resolve;
    });
    await renderList();
    // 「議事録」の応答を待たせたまま、「その他」を選ぶ。
    await click(folderButton('議事録'));
    await click(folderButton('その他'));
    expect(container.textContent).toContain('その他の文書');

    await act(async () => {
      release();
    });

    expect(container.textContent).toContain('フォルダ: その他');
    expect(container.textContent).toContain('その他の文書');
  });

  it('未ログインで folder を指定して開いても、絞り込みのチップは出さない。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1&folder=slug-o');
    await renderList(null);

    expect(container.textContent).not.toContain('フォルダ:');
    expect(container.textContent).not.toContain('子孫のフォルダも含める');
  });

  it('「子孫のフォルダも含める」で、descendants を付けて取り直す。', async () => {
    await renderList();
    await click(folderButton('議事録'));
    await click(button('子孫のフォルダも含める'));

    const last = urlsOf('/api/documents').at(-1);
    expect(last?.searchParams.get('folder')).toBe('slug-p');
    expect(last?.searchParams.get('descendants')).toBe('true');
    expect(window.location.search).toBe('?mine=1&folder=slug-p&descendants=1');
    expect(button('子孫のフォルダも含める')?.getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('チップの ✕ と「すべての自分の文書」で、フォルダの絞り込みを外す。', async () => {
    await renderList();
    await click(folderButton('その他'));
    await click(button('フォルダの絞り込みを解除'));
    expect(window.location.search).toBe('?mine=1');
    expect(urlsOf('/api/documents').at(-1)?.searchParams.has('folder')).toBe(
      false,
    );

    await click(folderButton('その他'));
    await click(button('すべての自分の文書'));
    expect(window.location.search).toBe('?mine=1');
    expect(container.textContent).not.toContain('フォルダ: その他');
  });

  it('URL の folder と descendants で開くと、絞り込んで取得し、選んだフォルダの祖先を開く。', async () => {
    window.history.replaceState(
      null,
      '',
      '/documents?mine=1&folder=slug-c&descendants=1',
    );
    await renderList();

    const last = urlsOf('/api/documents').at(-1);
    expect(last?.searchParams.get('folder')).toBe('slug-c');
    expect(last?.searchParams.get('descendants')).toBe('true');
    expect(button('第 1 四半期')?.getAttribute('aria-current')).toBe('true');
    expect(container.textContent).toContain('フォルダ: 第 1 四半期');
  });

  it('選んだフォルダの祖先は、開いた後に手で閉じられる。', async () => {
    window.history.replaceState(
      null,
      '',
      '/documents?mine=1&folder=slug-c&descendants=1',
    );
    await renderList();

    await click(button('議事録を閉じる'));

    expect(button('第 1 四半期')).toBeUndefined();
    expect(button('議事録を開く')).toBeDefined();
  });

  it('自分の文書のみを外すと、フォルダの絞り込みも外して全体の一覧へ戻る。', async () => {
    await renderList();
    await click(folderButton('その他'));
    await click(button('自分の文書のみ'));

    expect(window.location.search).toBe('');
    expect(container.textContent).not.toContain('フォルダ: その他');
    expect(
      container.querySelector('nav[aria-label="自分のフォルダ"]'),
    ).toBeNull();
  });

  it('戻る操作で、フォルダの絞り込みの状態が追従する。', async () => {
    await renderList();
    await click(folderButton('その他'));
    expect(container.textContent).toContain('フォルダ: その他');

    await act(async () => {
      window.history.replaceState(null, '', '/documents?mine=1');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(container.textContent).not.toContain('フォルダ: その他');
    expect(urlsOf('/api/documents').at(-1)?.searchParams.has('folder')).toBe(
      false,
    );
  });

  it('フォルダを選んだ状態のタグの候補は、そのフォルダの範囲で取得する。', async () => {
    await renderList();
    await click(folderButton('その他'));
    await click(button('タグで絞り込む'));

    const last = urlsOf('/api/tags').at(-1);
    expect(last?.searchParams.get('mine')).toBe('true');
    expect(last?.searchParams.get('folder')).toBe('slug-o');
  });

  it('フォルダの取得に失敗したときは、その旨と再読み込みを出し、再読み込みで取り直す。', async () => {
    let fail = true;
    const base = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (input: string | URL | Request) => {
      if (fail && new URL(String(input)).pathname === '/api/folders') {
        return new Response('{}', { status: 500 });
      }
      return (base as (i: string | URL | Request) => Promise<Response>)(input);
    });
    await renderList();
    expect(container.textContent).toContain('フォルダを読み込めませんでした。');

    fail = false;
    await click(button('もう一度読み込む'));
    expect(button('議事録')).toBeDefined();
  });

  it('「新しいフォルダ」で、親を最上位にした作成のモーダルを開き、閉じられる。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1&folder=slug-p');
    await renderList();
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    await click(button('新しいフォルダ'));
    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('フォルダを作成');
    expect(dialog?.querySelector('select')?.value).toBe('');

    await click(button('閉じる'));
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
