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

describe('自分の文書のみの絞り込み(`DocumentListContainer`)', () => {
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

  /** 「自分の文書のみ」の切り替えのボタンを返す。 */
  const findToggle = () =>
    Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === '自分の文書のみ',
    );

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

  it('タブを出さず、「自分の文書のみ」の切り替えを出す。', async () => {
    await renderList();

    expect(container.textContent).not.toContain('すべての公開ドキュメント');
    expect(container.textContent).not.toContain('自分の投稿');
    expect(findToggle()?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('h1')?.textContent).toBe(
      '公開ドキュメント一覧',
    );
  });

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

  it('mine=1 の URL で開くと、自分の文書を取得し、切り替えを押した状態で見出しをマイ文書にする。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList();

    expect(documentUrls().at(-1)?.searchParams.get('mine')).toBe('true');
    expect(findToggle()?.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('h1')?.textContent).toBe('マイ文書');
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

  it('mine=1 で開いたあとに切り替えを外すと、タグの絞り込みが無くても全体の一覧を取得する。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={EMPTY_LIST}
          apiBaseUrl="http://localhost:8787"
          initialMine
          initialUser={USER}
        />,
      );
    });
    expect(documentUrls().every((url) => url.searchParams.has('mine'))).toBe(
      true,
    );

    await act(async () => {
      findToggle()?.click();
    });

    const last = documentUrls().at(-1);
    expect(last?.searchParams.has('mine')).toBe(false);
    expect(window.location.search).toBe('');
  });

  it('切り替えに合わせて、ブラウザのタブの題名を変える。', async () => {
    await renderList();
    expect(document.title).toBe('公開ドキュメント一覧 - patto-md');

    await act(async () => {
      findToggle()?.click();
    });
    expect(document.title).toBe('マイ文書 - patto-md');
  });

  it('旧形式の tab=mine の URL も自分の文書として開き、URL を mine=1 へ書き換える。', async () => {
    window.history.replaceState(null, '', '/documents?tab=mine&tag=rust');
    const historyLength = window.history.length;
    await renderList();

    expect(documentUrls().at(-1)?.searchParams.get('mine')).toBe('true');
    expect(findToggle()?.getAttribute('aria-pressed')).toBe('true');
    expect(window.location.search).toBe('?tag=rust&mine=1');
    expect(window.history.length).toBe(historyLength);
  });

  it('切り替えを押すと URL の mine=1 を付け外しし、タグの絞り込みは残す。', async () => {
    window.history.replaceState(null, '', '/documents?tag=rust');
    await renderList();

    await act(async () => {
      findToggle()?.click();
    });
    expect(window.location.search).toBe('?tag=rust&mine=1');
    expect(findToggle()?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      findToggle()?.click();
    });
    expect(window.location.search).toBe('?tag=rust');
    expect(findToggle()?.getAttribute('aria-pressed')).toBe('false');
  });

  it('切り替えて戻る先の一覧が、同じ絞り込みの 1 ページ目なら取り直さない。', async () => {
    await renderList();
    await act(async () => {
      findToggle()?.click();
    });
    fetchMock.mockClear();

    await act(async () => {
      findToggle()?.click();
    });

    expect(findToggle()?.getAttribute('aria-pressed')).toBe('false');
    expect(documentUrls()).toEqual([]);
  });

  it('戻る操作で URL が変わると、自分の文書のみの状態も追従する。', async () => {
    await renderList();
    await act(async () => {
      findToggle()?.click();
    });
    expect(findToggle()?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      window.history.replaceState(null, '', '/documents');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(findToggle()?.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('h1')?.textContent).toBe(
      '公開ドキュメント一覧',
    );
  });
});
