// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { FolderDetailResponse } from '@patto-md/shared';
import { FolderPageContainer } from '../FolderPageContainer';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';
import { jsonResponse } from '../../../test-utils/fetch';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用の API のベース URL。 */
const API = 'https://api.example.test';

/** テスト用の子フォルダ。 */
function child(id: string, parentId: string) {
  return {
    id,
    slug: id,
    title: `子 ${id}`,
    description: null,
    parentId,
    depth: 1,
    visibility: 'public',
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    childCount: 0,
  };
}

/** テスト用のフォルダの詳細。 */
function detailOf(
  id: string,
  children: ReturnType<typeof child>[] = [],
): FolderDetailResponse {
  return {
    id,
    slug: id,
    title: `フォルダ ${id}`,
    description: null,
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    isProtected: false,
    acceptSubmissions: true,
    documentCount: 1,
    ancestors: [{ id: 'up', slug: 'up', title: '上位' }],
    children,
  } as unknown as FolderDetailResponse;
}

/** 文書の一覧の応答を作る。 */
function documents(ids: string[]) {
  return {
    items: ids.map((id) => ({
      id,
      title: `文書 ${id}`,
      description: null,
      expiresAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      attachmentCount: 0,
    })),
    page: 1,
    limit: 10,
    hasNext: false,
  };
}

describe('フォルダのページ(`FolderPageContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;
  /** URL ごとの応答。`fetchMock` が参照する。 */
  let routes: Record<string, () => Response | Promise<Response>>;

  beforeEach(() => {
    (
      window as unknown as { happyDOM: { setURL: (url: string) => void } }
    ).happyDOM.setURL('https://web.example.test/f/r');
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    routes = {};
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input.toString());
      const key = `${url.pathname}${url.search}`;
      const handler = routes[key];
      if (!handler) throw new Error(`想定外の取得: ${key}`);
      return handler();
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** 描画し、読み込みを流し切る。 */
  async function render(
    props: Partial<React.ComponentProps<typeof FolderPageContainer>> = {},
  ) {
    await act(async () => {
      root.render(<FolderPageContainer slug="r" apiBaseUrl={API} {...props} />);
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  /** 表の行の文字を返す。 */
  function tableRows(): string[] {
    return [...container.querySelectorAll('tbody tr')].map(
      (row) => row.textContent ?? '',
    );
  }

  it('サーバーで取得した詳細から、見出し、ツリー、表を描画し、文書を取得する。', async () => {
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents(['d1']));
    await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

    expect(container.querySelector('h1')?.textContent).toBe('フォルダ r');
    expect(container.querySelector('nav a')?.getAttribute('href')).toBe(
      '/f/up',
    );
    expect(container.querySelector('[role="tree"]')).not.toBeNull();
    expect(tableRows()).toEqual([
      expect.stringContaining('子 a'),
      expect.stringContaining('文書 d1'),
    ]);
    expect(container.textContent).toContain('投稿受付中');
    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls.filter((url) => url.includes('/api/folders/'))).toEqual([]);
    expect(urls.filter((url) => url.includes('/api/documents'))).toHaveLength(
      1,
    );
  });

  it('子フォルダを選ぶと、そのフォルダを開いて中身を読み込み、見出しを切り替える。', async () => {
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents(['d1']));
    routes['/api/folders/a'] = () =>
      jsonResponse({ ...detailOf('a'), parentId: 'r', depth: 1 });
    routes['/api/documents?page=1&limit=10&folder=a'] = () =>
      jsonResponse(documents(['d2']));
    await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

    const target = container.querySelector<HTMLElement>(
      '[role="tree"] [data-tree-key="f:a"]',
    );
    await act(async () => target?.click());
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.querySelector('h1')?.textContent).toBe('子 a');
    expect(tableRows()).toEqual([expect.stringContaining('文書 d2')]);
    expect(
      [...container.querySelectorAll('nav li')].map((li) => li.textContent),
    ).toContain('/フォルダ r');
  });

  describe('「このフォルダへ投稿」のリンク', () => {
    /** 投稿のリンクの href を返す。無ければ `null`。 */
    const postHref = () =>
      [...container.querySelectorAll('a')]
        .find((link) => link.textContent === 'このフォルダへ投稿')
        ?.getAttribute('href') ?? null;

    /** ツリーで子フォルダ a を選ぶ。 */
    const selectChild = async () => {
      const target = container.querySelector<HTMLElement>(
        '[role="tree"] [data-tree-key="f:a"]',
      );
      await act(async () => target?.click());
      await act(async () => {
        await Promise.resolve();
      });
    };

    it('投稿を受け付けているフォルダでは、公開の画面へそのフォルダを引き継ぐリンクを出す。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

      expect(postHref()).toBe('/?folder=r');
    });

    it('子フォルダを選ぶと、リンクはその子フォルダのものに変わる。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes['/api/folders/a'] = () =>
        jsonResponse({ ...detailOf('a'), parentId: 'r', depth: 1 });
      routes['/api/documents?page=1&limit=10&folder=a'] = () =>
        jsonResponse(documents(['d2']));
      await render({
        initialDetail: detailOf('r', [
          { ...child('a', 'r'), acceptSubmissions: true },
        ]),
      });

      await selectChild();

      expect(postHref()).toBe('/?folder=a');
    });

    it('投稿を受け付けていない子フォルダを選ぶと、リンクを出さない。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes['/api/folders/a'] = () =>
        jsonResponse({ ...detailOf('a'), parentId: 'r', depth: 1 });
      routes['/api/documents?page=1&limit=10&folder=a'] = () =>
        jsonResponse(documents(['d2']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

      await selectChild();

      expect(postHref()).toBeNull();
    });
  });

  it('選んだフォルダをツリーで閉じても、表の中身と再試行は保たれる。', async () => {
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents(['d1']));
    routes['/api/folders/a'] = () =>
      jsonResponse({ ...detailOf('a'), parentId: 'r', depth: 1 });
    routes['/api/documents?page=1&limit=10&folder=a'] = () =>
      jsonResponse({ error: { message: '一覧を取れません。' } }, 500);
    await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

    const target = container.querySelector<HTMLElement>(
      '[role="tree"] [data-tree-key="f:a"]',
    );
    await act(async () => target?.click());
    await act(async () => {
      await Promise.resolve();
    });
    const arrow = container.querySelector<HTMLButtonElement>(
      '[role="tree"] [data-tree-key="f:a"] button',
    );
    await act(async () => arrow?.click());
    expect(
      container
        .querySelector('[data-tree-key="f:a"]')
        ?.getAttribute('aria-expanded'),
    ).toBe('false');

    routes['/api/documents?page=1&limit=10&folder=a'] = () =>
      jsonResponse(documents(['d2']));
    const retry = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'もう一度読み込む',
    );
    await act(async () => retry?.click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(tableRows()).toEqual([expect.stringContaining('文書 d2')]);
  });

  describe('タグの絞り込みと範囲の切り替え', () => {
    /** 絞り込みの取得先を登録する。 */
    function routeFiltered() {
      routes['/api/documents?page=1&limit=10&tag=go&folder=r'] = () =>
        jsonResponse(documents(['tree1']));
      routes[
        '/api/documents?page=1&limit=20&tag=go&folder=r&descendants=true'
      ] = () => jsonResponse(documents(['flat1', 'flat2']));
    }

    /** 名前でボタンを探す。 */
    function button(label: string): HTMLButtonElement {
      const found =
        container.querySelector<HTMLButtonElement>(
          `button[aria-label="${label}"]`,
        ) ??
        [...container.querySelectorAll('button')].find(
          (b) => b.textContent === label,
        );
      if (!found) throw new Error(`ボタン ${label} が見つかりません。`);
      return found;
    }

    it('URL の tag で絞り込み、子孫をまとめた一覧を 1 回の取得で出す。', async () => {
      routeFiltered();
      await render({
        initialDetail: detailOf('r', [child('a', 'r')]),
        initialTag: 'go',
      });

      expect(button('タグ go を外す')).toBeDefined();
      expect(button('タグで絞り込む(1 件選択中)')).toBeDefined();
      expect(button('子孫をまとめて').getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(tableRows()).toEqual([
        expect.stringContaining('文書 flat1'),
        expect.stringContaining('文書 flat2'),
      ]);
      const documentUrls = fetchMock.mock.calls
        .map((call) => String(call[0]))
        .filter((url) => url.includes('/api/documents'));
      expect(
        documentUrls.filter((url) => url.includes('descendants=true')),
      ).toHaveLength(1);
      expect(documentUrls).toHaveLength(2);
    });

    it('絞り込みを解除すると、URL の tag を消し、前の範囲(このフォルダ)へ戻る。', async () => {
      routeFiltered();
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['plain1']));
      window.history.pushState(null, '', '/f/r?tag=go&x=1');
      await render({
        initialDetail: detailOf('r', [child('a', 'r')]),
        initialTag: 'go',
      });

      await act(async () => button('絞り込みを解除').click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(window.location.search).toBe('?x=1');
      expect(button('このフォルダ').getAttribute('aria-pressed')).toBe('true');
      expect(tableRows()).toEqual([
        expect.stringContaining('子 a'),
        expect.stringContaining('文書 plain1'),
      ]);
    });

    it('絞り込まずに「子孫をまとめて」を選ぶと、タグ無しで子孫の文書をまとめて取得する。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['plain1']));
      routes['/api/documents?page=1&limit=20&folder=r&descendants=true'] = () =>
        jsonResponse(documents(['deep1']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

      await act(async () => button('子孫をまとめて').click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(tableRows()).toEqual([expect.stringContaining('文書 deep1')]);
    });

    it('絞り込みのボタンを押すと、タグの絞り込みのモーダルを開く。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/tags?folder=r&descendants=true&limit=100'] = () =>
        jsonResponse({ items: [{ tag: 'go', count: 2 }], basis: 'all' });
      await render({ initialDetail: detailOf('r') });
      await act(async () => button('タグで絞り込む').click());
      expect(container.querySelector('dialog')).not.toBeNull();
    });

    it('絞り込み中に選んだ範囲は、絞り込みを外したときの範囲に影響しない。', async () => {
      routeFiltered();
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['plain1']));
      routes['/api/documents?page=1&limit=20&folder=r&descendants=true'] = () =>
        jsonResponse(documents(['deep1']));
      routes['/api/documents?page=1&limit=10&tag=go&folder=r'] = () =>
        jsonResponse(documents(['tree1']));
      await render({ initialDetail: detailOf('r') });
      await act(async () => button('子孫をまとめて').click());
      expect(button('子孫をまとめて').getAttribute('aria-pressed')).toBe(
        'true',
      );

      window.history.pushState(null, '', '/f/r?tag=go');
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await act(async () => button('このフォルダ').click());
      expect(button('このフォルダ').getAttribute('aria-pressed')).toBe('true');

      window.history.pushState(null, '', '/f/r');
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      expect(button('子孫をまとめて').getAttribute('aria-pressed')).toBe(
        'true',
      );
    });

    it('戻る・進むで絞り込みが変わったら、開いているモーダルは閉じる。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/tags?folder=r&descendants=true&limit=100'] = () =>
        jsonResponse({ items: [{ tag: 'go', count: 2 }], basis: 'all' });
      await render({ initialDetail: detailOf('r') });
      await act(async () => button('タグで絞り込む').click());
      expect(container.querySelector('dialog')).not.toBeNull();
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      expect(container.querySelector('dialog')).toBeNull();
    });

    it('戻る・進むで URL の tag が変わったら、絞り込みを合わせる。', async () => {
      routeFiltered();
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      await render({ initialDetail: detailOf('r') });
      expect(container.textContent).not.toContain('絞り込みを解除');

      window.history.pushState(null, '', '/f/r?tag=go');
      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(button('タグ go を外す')).toBeDefined();
      expect(tableRows()).toEqual([
        expect.stringContaining('文書 flat1'),
        expect.stringContaining('文書 flat2'),
      ]);
    });
  });

  it('詳細が無いときは、ブラウザから取得して描画する。', async () => {
    routes['/api/folders/r'] = () => jsonResponse(detailOf('r'));
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents([]));
    await render();
    expect(container.querySelector('h1')?.textContent).toBe('フォルダ r');
    expect(container.textContent).toContain('このフォルダは空です。');
  });

  it('ブラウザで取得したとき、タブの題名をフォルダの名前に合わせる。', async () => {
    routes['/api/folders/r'] = () => jsonResponse(detailOf('r'));
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents([]));
    await render();

    expect(document.title).toBe('フォルダ r - patto-md');
  });

  it('別名で開いて取得したとき、クエリとフラグメントを保ち、アドレスを正規の slug へ置き換える。', async () => {
    (
      window as unknown as { happyDOM: { setURL: (url: string) => void } }
    ).happyDOM.setURL('https://web.example.test/f/old-name?tag=rust#x');
    routes['/api/folders/old-name'] = () => jsonResponse(detailOf('r'));
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents([]));
    const historyLength = window.history.length;
    await render({ slug: 'old-name' });

    expect(window.location.pathname).toBe('/f/r');
    expect(window.location.search).toBe('?tag=rust');
    expect(window.location.hash).toBe('#x');
    expect(window.history.length).toBe(historyLength);
  });

  it('パスコードが必要なときは、フォルダの名前と保護されている旨を出す。', async () => {
    routes['/api/folders/r'] = () =>
      jsonResponse(
        {
          error: { message: '認証が必要です。' },
          folder: { id: 'r', slug: 'r', title: '秘密', isProtected: true },
        },
        401,
      );
    await render({
      protectedFolder: { id: 'r', slug: 'r', title: '秘密', isProtected: true },
    });
    expect(container.querySelector('h1')?.textContent).toBe('秘密');
    expect(container.textContent).toContain('パスコードで保護されています。');
  });

  it('保護のフォルダを別名で開いたときも、アドレスを正規の slug へ置き換え、タブの題名を名前に合わせる。', async () => {
    (
      window as unknown as { happyDOM: { setURL: (url: string) => void } }
    ).happyDOM.setURL('https://web.example.test/f/old-name?tag=rust');
    routes['/api/folders/old-name'] = () =>
      jsonResponse(
        {
          error: { message: '認証が必要です。' },
          folder: { id: 'r', slug: 'r', title: '秘密', isProtected: true },
        },
        401,
      );
    await render({ slug: 'old-name' });

    expect(window.location.pathname).toBe('/f/r');
    expect(window.location.search).toBe('?tag=rust');
    expect(document.title).toBe('秘密 - patto-md');
  });

  describe('題名の検索', () => {
    const encoded = encodeURIComponent('設計');
    const flatKey = `/api/documents?page=1&limit=20&folder=r&descendants=true&q=${encoded}`;
    const thisFolderKey = `/api/documents?page=1&limit=20&folder=r&q=${encoded}`;

    /** 名前でボタンを探す。 */
    function button(label: string): HTMLButtonElement {
      const found =
        container.querySelector<HTMLButtonElement>(
          `button[aria-label="${label}"]`,
        ) ??
        [...container.querySelectorAll('button')].find(
          (b) => b.textContent === label,
        );
      if (!found) throw new Error(`ボタン ${label} が見つかりません。`);
      return found;
    }

    /** 検索欄に入力する。送信はしない。 */
    async function type(value: string) {
      const input = container.querySelector<HTMLInputElement>(
        'input[aria-label="題名で検索"]',
      );
      if (!input) throw new Error('検索欄が見つかりません。');
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        setter?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }

    /** 検索のフォームを送信し、読み込みを流し切る。 */
    async function submit() {
      const form = container.querySelector('form[role="search"]');
      await act(async () => {
        form?.dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
      });
      await act(async () => {
        await Promise.resolve();
      });
    }

    /** 文書の取得の URL を返す。 */
    function documentUrls(): string[] {
      return fetchMock.mock.calls
        .map((call) => {
          const url = new URL(String(call[0]));
          return `${url.pathname}${url.search}`;
        })
        .filter((url) => url.startsWith('/api/documents'));
    }

    it('入力しただけでは取得せず、送信すると、子孫をまとめた検索結果だけを表に出す。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes[flatKey] = () => jsonResponse(documents(['hit1', 'hit2']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
      expect(tableRows()).toHaveLength(2);

      await type('設計');
      expect(documentUrls()).toEqual([
        '/api/documents?page=1&limit=10&folder=r',
      ]);

      await submit();
      expect(documentUrls()).toContain(flatKey);
      expect(tableRows()).toEqual([
        expect.stringContaining('文書 hit1'),
        expect.stringContaining('文書 hit2'),
      ]);
      expect(button('子孫をまとめて').getAttribute('aria-pressed')).toBe(
        'true',
      );
    });

    it('範囲を「このフォルダ」に切り替えると、子孫を含めない検索で取り直す。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes[flatKey] = () => jsonResponse(documents(['hit1', 'hit2']));
      routes[thisFolderKey] = () => jsonResponse(documents(['own1']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
      await type('設計');
      await submit();

      await act(async () => button('このフォルダ').click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(documentUrls()).toContain(thisFolderKey);
      expect(tableRows()).toEqual([expect.stringContaining('文書 own1')]);
    });

    it('検索語のチップを押すと解除し、元の表(子フォルダ付き)へ戻る。取り直しはしない。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes[flatKey] = () => jsonResponse(documents(['hit1']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
      await type('設計');
      await submit();
      const before = documentUrls().length;

      await act(async () => button('題名「設計」の検索を解除').click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(tableRows()).toEqual([
        expect.stringContaining('子 a'),
        expect.stringContaining('文書 d1'),
      ]);
      expect(container.textContent).not.toContain('題名: 設計');
      expect(documentUrls()).toHaveLength(before);
    });

    it('空のまま送信しても解除になる。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes[flatKey] = () => jsonResponse(documents(['hit1']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
      await type('設計');
      await submit();
      await type('');
      await submit();
      expect(tableRows()).toEqual([
        expect.stringContaining('子 a'),
        expect.stringContaining('文書 d1'),
      ]);
    });

    it('検索中にツリーで別のフォルダを選ぶと、検索語を保ったまま、そのフォルダを検索する。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes[flatKey] = () => jsonResponse(documents(['hit1']));
      routes['/api/folders/a'] = () =>
        jsonResponse({ ...detailOf('a'), parentId: 'r', depth: 1 });
      routes['/api/documents?page=1&limit=10&folder=a'] = () =>
        jsonResponse(documents(['d2']));
      routes[
        `/api/documents?page=1&limit=20&folder=a&descendants=true&q=${encoded}`
      ] = () => jsonResponse(documents(['hitA']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
      await type('設計');
      await submit();

      const target = container.querySelector<HTMLElement>(
        '[role="tree"] [data-tree-key="f:a"]',
      );
      await act(async () => target?.click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(tableRows()).toEqual([expect.stringContaining('文書 hitA')]);
      expect(container.textContent).toContain('題名: 設計');
    });

    it('タグの絞り込みと併用すると、両方の条件を付けて取得する。', async () => {
      routes['/api/documents?page=1&limit=10&tag=go&folder=r'] = () =>
        jsonResponse(documents(['tree1']));
      routes[
        '/api/documents?page=1&limit=20&tag=go&folder=r&descendants=true'
      ] = () => jsonResponse(documents(['flat1']));
      routes[
        `/api/documents?page=1&limit=20&tag=go&folder=r&descendants=true&q=${encoded}`
      ] = () => jsonResponse(documents(['both1']));
      await render({
        initialDetail: detailOf('r', [child('a', 'r')]),
        initialTag: 'go',
      });
      await type('設計');
      await submit();
      expect(tableRows()).toEqual([expect.stringContaining('文書 both1')]);
    });

    it('検索結果が無いときは、絞り込み中の空表示を出す。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes[flatKey] = () => jsonResponse(documents([]));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
      await type('設計');
      await submit();
      expect(tableRows()).toEqual([]);
      expect(container.textContent).toContain('一致する文書');
    });
  });

  describe('パスコードの入力', () => {
    /** 制御された入力欄へ、値を入れる。 */
    function typePasscode(value: string) {
      const input = container.querySelector<HTMLInputElement>('input')!;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      act(() => {
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }

    /** 保護のフォルダの、401 の応答。 */
    const lockedResponse = () =>
      jsonResponse(
        {
          error: { message: '認証が必要です。' },
          folder: { id: 'r', slug: 'r', title: '秘密', isProtected: true },
        },
        401,
      );

    it('入力欄を出し、照合に成功したら、フォルダを取り直して中身を出す。', async () => {
      routes['/api/folders/r'] = lockedResponse;
      await render({
        protectedFolder: {
          id: 'r',
          slug: 'r',
          title: '秘密',
          isProtected: true,
        },
      });
      expect(container.querySelector('input')).not.toBeNull();
      expect(container.querySelector('[role="alert"]')).toBeNull();

      routes['/api/folders/r/verify-passcode'] = () =>
        jsonResponse({ success: true });
      typePasscode('abcd');
      routes['/api/folders/r'] = () => jsonResponse(detailOf('r'));
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>('button[type="submit"]')
          ?.click(),
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.querySelector('h1')?.textContent).toBe('フォルダ r');
      expect(tableRows()).toEqual([expect.stringContaining('文書 d1')]);
    });

    it('照合に成功しても保護のままなら、認証が保たれなかった可能性を知らせる。', async () => {
      routes['/api/folders/r'] = lockedResponse;
      routes['/api/folders/r/verify-passcode'] = () =>
        jsonResponse({ success: true });
      await render({
        protectedFolder: {
          id: 'r',
          slug: 'r',
          title: '秘密',
          isProtected: true,
        },
      });
      typePasscode('abcd');
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>('button[type="submit"]')
          ?.click(),
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.querySelector('input')).not.toBeNull();
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        '保存できなかった可能性',
      );
    });
  });

  it('投稿を受け付けているフォルダでは、ツリーの下に案内を出す。', async () => {
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents([]));
    await render({ initialDetail: detailOf('r') });
    expect(container.textContent).toContain('投稿を受け付けています');
  });

  it('投稿を受け付けていない子フォルダを選ぶと、案内を出さない。', async () => {
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents([]));
    routes['/api/folders/a'] = () =>
      jsonResponse({ ...detailOf('a'), parentId: 'r', depth: 1 });
    routes['/api/documents?page=1&limit=10&folder=a'] = () =>
      jsonResponse(documents([]));
    await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
    expect(container.textContent).toContain('投稿を受け付けています');

    const target = container.querySelector<HTMLElement>(
      '[role="tree"] [data-tree-key="f:a"]',
    );
    await act(async () => target?.click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('h1')?.textContent).toBe('子 a');
    expect(container.textContent).not.toContain('投稿を受け付けています');
  });

  it('保護のフォルダでも、ブラウザに認証の Cookie があれば、取り直して中身を出す。', async () => {
    routes['/api/folders/r'] = () => jsonResponse(detailOf('r'));
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents(['d1']));
    await render({
      protectedFolder: { id: 'r', slug: 'r', title: '秘密', isProtected: true },
    });
    expect(container.querySelector('h1')?.textContent).toBe('フォルダ r');
    expect(tableRows()).toEqual([expect.stringContaining('文書 d1')]);
  });

  it('存在しないフォルダは、見つからない旨を出す。', async () => {
    routes['/api/folders/r'] = () =>
      jsonResponse({ error: { message: 'なし' } }, 404);
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'フォルダが見つかりません。',
    );
  });

  it('取得に失敗したときは理由を出し、再試行で読み込み直す。', async () => {
    routes['/api/folders/r'] = () =>
      jsonResponse({ error: { message: 'サーバーの失敗。' } }, 500);
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'サーバーの失敗。',
    );

    routes['/api/folders/r'] = () => jsonResponse(detailOf('r'));
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents([]));
    const retry = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'もう一度読み込む',
    );
    await act(async () => retry?.click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('h1')?.textContent).toBe('フォルダ r');
  });

  it('文書の取得に失敗したときは、表に理由と再試行を出す。', async () => {
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse({ error: { message: '一覧を取れません。' } }, 500);
    await render({ initialDetail: detailOf('r') });
    const alerts = [...container.querySelectorAll('[role="alert"]')].map(
      (el) => el.textContent ?? '',
    );
    expect(alerts.some((text) => text.includes('一覧を取れません。'))).toBe(
      true,
    );
  });

  describe('所有者向けの管理の操作', () => {
    /** 所有者の付いたフォルダの詳細。 */
    function ownedDetail() {
      return {
        ...detailOf('r'),
        ownerUserId: '42',
        ownerProvider: 'github',
        tagLimit: null,
        aliases: [],
      } as FolderDetailResponse;
    }

    /** 管理のボタンの文言の並び。 */
    function manageLabels(): string[] {
      return [
        ...container.querySelectorAll('[aria-label="フォルダの管理"] button'),
      ].map((button) => button.textContent ?? '');
    }

    it('ログイン中のユーザーが所有者なら、子フォルダを作成するボタンを出す。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/auth/me'] = () =>
        jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
      await render({ initialDetail: ownedDetail() });
      expect(manageLabels()).toEqual(['子フォルダを作成', '移動']);
    });

    it('所有者ではないユーザーと、未ログインのときは、ボタンを出さない。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/auth/me'] = () =>
        jsonResponse({ user: { provider: 'github', providerUserId: '99' } });
      await render({ initialDetail: ownedDetail() });
      expect(fetchMock.mock.calls.map((call) => String(call[0]))).toContain(
        `${API}/api/auth/me`,
      );
      expect(manageLabels()).toEqual([]);

      act(() => root.unmount());
      root = createRoot(container);
      routes['/api/auth/me'] = () =>
        jsonResponse({ error: { message: '未認証' } }, 401);
      await render({ initialDetail: ownedDetail() });
      expect(manageLabels()).toEqual([]);
    });

    describe('タグの削除', () => {
      /** タグの件数の取得の応答を用意する。 */
      function routeTagCounts() {
        routes['/api/documents?page=1&limit=10&folder=r'] = () =>
          jsonResponse(documents([]));
        routes['/api/tags?folder=r&descendants=true&limit=100'] = () =>
          jsonResponse({ items: [{ tag: 'rust', count: 3 }], basis: 'all' });
      }

      /** 「タグで絞り込む」を押して、モーダルを開く。 */
      async function openTagModal() {
        const open = [...container.querySelectorAll('button')].find(
          (button) =>
            button.getAttribute('aria-label')?.startsWith('タグで絞り込む') ||
            button.textContent?.includes('タグで絞り込む'),
        );
        await act(async () => open?.click());
        await act(async () => {
          await Promise.resolve();
        });
      }

      const deleteButton = () =>
        container.querySelector('button[aria-label="タグ「rust」を削除"]');

      beforeEach(() => {
        // 範囲ごとに覚えた候補が、前のテストの結果を持ち込まないようにする。
        clearTagCandidates();
        if (!HTMLDialogElement.prototype.showModal) {
          HTMLDialogElement.prototype.showModal = function () {
            this.setAttribute('open', '');
          };
        }
      });

      afterEach(() => {
        vi.restoreAllMocks();
      });

      it('所有者には、タグの絞り込みのモーダルに、タグの削除を出す。', async () => {
        routeTagCounts();
        routes['/api/auth/me'] = () =>
          jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
        await render({ initialDetail: ownedDetail() });

        await openTagModal();

        expect(deleteButton()).not.toBeNull();
      });

      /** タグ rust を削除し、確認まで済ませる。 */
      async function removeRust() {
        routes['/api/folders/r/tags/remove'] = () =>
          jsonResponse({ tag: 'rust', removedCount: 3, scope: 'subtree' });
        await act(async () => (deleteButton() as HTMLElement).click());
        const confirmButton = [...container.querySelectorAll('button')].find(
          (button) => button.textContent === '削除する',
        )!;
        await act(async () => confirmButton.click());
        await act(async () => {
          await Promise.resolve();
        });
      }

      it('タグを削除したら、モーダルを閉じたときに再読み込みする。', async () => {
        routeTagCounts();
        routes['/api/auth/me'] = () =>
          jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
        const reload = vi
          .spyOn(window.location, 'reload')
          .mockImplementation(() => {});
        await render({ initialDetail: ownedDetail() });
        await openTagModal();
        await removeRust();
        expect(reload).not.toHaveBeenCalled();

        const close = container.querySelector<HTMLButtonElement>(
          'dialog button[aria-label="閉じる"]',
        )!;
        await act(async () => close.click());
        // happy-dom の `<dialog>` は、`close()` で `close` イベントを送らない版がある。
        await act(async () => {
          container.querySelector('dialog')?.dispatchEvent(new Event('close'));
        });

        expect(reload).toHaveBeenCalledTimes(1);
      });

      it('タグを削除していなければ、モーダルを閉じても再読み込みしない。', async () => {
        routeTagCounts();
        routes['/api/auth/me'] = () =>
          jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
        const reload = vi
          .spyOn(window.location, 'reload')
          .mockImplementation(() => {});
        await render({ initialDetail: ownedDetail() });
        await openTagModal();

        await act(async () => {
          container.querySelector('dialog')?.dispatchEvent(new Event('close'));
        });

        expect(reload).not.toHaveBeenCalled();
      });

      it('絞り込み中のタグを削除したら、URL の tag からも外す。', async () => {
        routeTagCounts();
        routes['/api/auth/me'] = () =>
          jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
        routes[
          '/api/documents?page=1&limit=10&folder=r&tag=rust&descendants=true'
        ] = () => jsonResponse(documents([]));
        window.history.pushState(null, '', '/f/r?tag=rust&x=1');
        vi.spyOn(window.location, 'reload').mockImplementation(() => {});
        await render({ initialDetail: ownedDetail(), initialTag: 'rust' });
        await openTagModal();

        await removeRust();

        expect(window.location.search).toBe('?x=1');
      });

      it('タグの削除の応答を待つ間に絞り込みが変わったら、変わった後の tag を保つ。', async () => {
        routeTagCounts();
        routes['/api/auth/me'] = () =>
          jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
        routes[
          '/api/documents?page=1&limit=10&folder=r&tag=rust&descendants=true'
        ] = () => jsonResponse(documents([]));
        routes[
          '/api/documents?page=1&limit=10&folder=r&tag=go&descendants=true'
        ] = () => jsonResponse(documents([]));
        let resolveRemoval: (response: Response) => void = () => {};
        window.history.pushState(null, '', '/f/r?tag=rust');
        const reload = vi
          .spyOn(window.location, 'reload')
          .mockImplementation(() => {});
        await render({ initialDetail: ownedDetail(), initialTag: 'rust' });
        await openTagModal();
        routes['/api/folders/r/tags/remove'] = () =>
          new Promise<Response>((resolve) => {
            resolveRemoval = resolve;
          });
        await act(async () => (deleteButton() as HTMLElement).click());
        const confirmButton = [...container.querySelectorAll('button')].find(
          (button) => button.textContent === '削除する',
        )!;
        await act(async () => confirmButton.click());

        window.history.pushState(null, '', '/f/r?tag=go');
        await act(async () => {
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await act(async () => {
          resolveRemoval(
            jsonResponse({ tag: 'rust', removedCount: 3, scope: 'subtree' }),
          );
          await Promise.resolve();
        });

        expect(window.location.search).toBe('?tag=go');
        // 削除の完了が処理されたことを、モーダルを閉じた後の再読み込みで確かめる。
        expect(reload).toHaveBeenCalledTimes(1);
      });

      it('所有者でないときは、タグの削除を出さない。', async () => {
        routeTagCounts();
        routes['/api/auth/me'] = () =>
          jsonResponse({ user: { provider: 'github', providerUserId: '99' } });
        await render({ initialDetail: ownedDetail() });

        await openTagModal();

        expect(
          container.querySelector('ul button[aria-pressed]'),
        ).not.toBeNull();
        expect(deleteButton()).toBeNull();
      });
    });

    it('ボタンを押すと、選んでいるフォルダを親にした作成モーダルを開く。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/folders/a'] = () =>
        jsonResponse({ ...detailOf('a'), parentId: 'r', depth: 1 });
      routes['/api/documents?page=1&limit=10&folder=a'] = () =>
        jsonResponse(documents([]));
      routes['/api/auth/me'] = () =>
        jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
      routes['/api/folders?mine=true&page=1&limit=50'] = () =>
        jsonResponse({
          items: [
            { ...child('r', 'x'), parentId: null, depth: 0 },
            child('a', 'r'),
          ],
          page: 1,
          limit: 50,
          hasNext: false,
        });
      await render({
        initialDetail: {
          ...ownedDetail(),
          children: [child('a', 'r')],
        } as FolderDetailResponse,
      });
      await act(async () =>
        container
          .querySelector<HTMLElement>('[role="tree"] [data-tree-key="f:a"]')
          ?.click(),
      );
      await act(async () => {
        await Promise.resolve();
      });
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(
            '[aria-label="フォルダの管理"] button',
          )
          ?.click(),
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();
      expect(
        container.querySelector<HTMLSelectElement>('#folder-create-parent')
          ?.value,
      ).toBe('a');
    });

    /** 設定の表示に要る応答を用意する。 */
    function routeForSettings() {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/auth/me'] = () =>
        jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
      routes['/api/folders/r'] = () => jsonResponse(ownedDetail());
      routes['/api/folders?mine=true&page=1&limit=50'] = () =>
        jsonResponse({ items: [], page: 1, limit: 50, hasNext: false });
    }

    it('設定でタグを削除したら、設定を離れたときに再読み込みして、表のタグを合わせる。', async () => {
      routeForSettings();
      routes['/api/tags?folder=r&descendants=true&limit=100'] = () =>
        jsonResponse({ items: [{ tag: 'rust', count: 3 }], basis: 'all' });
      routes['/api/folders/r/tags/remove'] = () =>
        jsonResponse({ tag: 'rust', removedCount: 3, scope: 'subtree' });
      const reload = vi
        .spyOn(window.location, 'reload')
        .mockImplementation(() => {});
      await render({ initialDetail: ownedDetail(), initialView: 'settings' });
      await act(async () => {
        await Promise.resolve();
      });
      await act(async () => {
        await Promise.resolve();
      });
      const buttonByText = (text: string) =>
        [...container.querySelectorAll('button')].find(
          (button) => button.textContent === text,
        )!;

      await act(async () =>
        container
          .querySelector<HTMLElement>(
            'button[aria-label="タグ「rust」を削除"]',
          )!
          .click(),
      );
      await act(async () => buttonByText('削除する').click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(reload).not.toHaveBeenCalled();

      const documentsTab = [
        ...container.querySelectorAll<HTMLElement>('[role="tab"]'),
      ].find((element) => element.textContent === '文書');
      await act(async () => documentsTab?.click());

      expect(reload).toHaveBeenCalledTimes(1);
      vi.restoreAllMocks();
    });

    it('設定の「場所」から「別のフォルダへ移す」を押すと、移動のモーダルを開く。', async () => {
      routeForSettings();
      await render({ initialDetail: ownedDetail(), initialView: 'settings' });
      await act(async () => {
        await Promise.resolve();
      });
      const button = [...container.querySelectorAll('button')].find(
        (element) => element.textContent === '別のフォルダへ移す',
      )!;

      await act(async () => button.click());
      await act(async () => {
        await Promise.resolve();
      });

      // 作成のモーダルではなく、移動のモーダルが開く。
      expect(container.querySelector('[role="dialog"], dialog')).not.toBeNull();
      expect(container.querySelector('#folder-move-title')?.textContent).toBe(
        '「フォルダ r」を移動',
      );
    });

    it('タブで設定へ切り替えると、設定の画面を出し、URL の view を合わせる。文書へ戻せる。', async () => {
      routeForSettings();
      await render({ initialDetail: ownedDetail() });
      const tab = (label: string) =>
        [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find(
          (element) => element.textContent === label,
        );
      expect(container.querySelector('#folder-settings-title')).toBeNull();
      await act(async () => tab('設定')?.click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(
        container.querySelector<HTMLInputElement>('#folder-settings-title')
          ?.value,
      ).toBe('フォルダ r');
      expect(container.querySelector('form[role="search"]')).toBeNull();
      expect(window.location.search).toBe('?view=settings');
      await act(async () => tab('文書')?.click());
      expect(container.querySelector('#folder-settings-title')).toBeNull();
      expect(container.querySelector('form[role="search"]')).not.toBeNull();
      expect(window.location.search).toBe('');
    });

    it('URL が設定を指していても、所有者でなければ文書を出し、タブも出さない。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/auth/me'] = () =>
        jsonResponse({ user: { provider: 'github', providerUserId: '99' } });
      await render({ initialDetail: ownedDetail(), initialView: 'settings' });
      expect(container.querySelector('[role="tab"]')).toBeNull();
      expect(container.querySelector('#folder-settings-title')).toBeNull();
      expect(container.querySelector('form[role="search"]')).not.toBeNull();
    });

    it('所有者で、URL が設定を指していれば、設定の画面から始める。', async () => {
      routeForSettings();
      await render({ initialDetail: ownedDetail(), initialView: 'settings' });
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.querySelector('#folder-settings-title')).not.toBeNull();
    });

    it('戻る操作で URL の view が変わると、表示を合わせる。', async () => {
      routeForSettings();
      await render({ initialDetail: ownedDetail() });
      const settingsTab = [
        ...container.querySelectorAll<HTMLElement>('[role="tab"]'),
      ].find((element) => element.textContent === '設定');
      await act(async () => settingsTab?.click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.querySelector('#folder-settings-title')).not.toBeNull();
      await act(async () => {
        window.history.pushState(null, '', window.location.pathname);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      expect(container.querySelector('#folder-settings-title')).toBeNull();
      expect(container.querySelector('form[role="search"]')).not.toBeNull();
    });

    it('設定の表示中にツリーで子を選ぶと、その子の設定に切り替わる。', async () => {
      routeForSettings();
      routes['/api/folders/a'] = () =>
        jsonResponse({ ...ownedDetail(), id: 'a', slug: 'a', title: '子 a' });
      routes['/api/documents?page=1&limit=10&folder=a'] = () =>
        jsonResponse(documents([]));
      await render({
        initialDetail: {
          ...ownedDetail(),
          children: [child('a', 'r')],
        } as FolderDetailResponse,
        initialView: 'settings',
      });
      await act(async () => {
        await Promise.resolve();
      });
      await act(async () =>
        container
          .querySelector<HTMLElement>('[role="tree"] [data-tree-key="f:a"]')
          ?.click(),
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(
        container.querySelector<HTMLInputElement>('#folder-settings-title')
          ?.value,
      ).toBe('子 a');
    });

    it('設定の表示中に子へ切り替えると、読み込みの間は、前のフォルダの入力欄を出さない。', async () => {
      routeForSettings();
      routes['/api/folders/a'] = () => new Promise<Response>(() => {});
      routes['/api/documents?page=1&limit=10&folder=a'] = () =>
        jsonResponse(documents([]));
      await render({
        initialDetail: {
          ...ownedDetail(),
          children: [child('a', 'r')],
        } as FolderDetailResponse,
        initialView: 'settings',
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.querySelector('#folder-settings-title')).not.toBeNull();

      await act(async () =>
        container
          .querySelector<HTMLElement>('[role="tree"] [data-tree-key="f:a"]')
          ?.click(),
      );

      expect(container.querySelector('#folder-settings-title')).toBeNull();
      expect(container.textContent).toContain('設定を読み込んでいます。');
    });

    describe('保存していない設定の変更', () => {
      /** 設定の画面を開き、題名を書き換えて、保存していない変更を作る。 */
      async function openDirtySettings() {
        routeForSettings();
        routes['/api/documents?page=1&limit=10&folder=r'] = () =>
          jsonResponse(documents([]));
        await render({ initialDetail: ownedDetail(), initialView: 'settings' });
        await act(async () => {
          await Promise.resolve();
        });
        const input = container.querySelector<HTMLInputElement>(
          '#folder-settings-title',
        );
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set;
        await act(async () => {
          setter?.call(input, '書き換え中');
          input?.dispatchEvent(new Event('input', { bubbles: true }));
        });
      }

      const documentsTab = () =>
        [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find(
          (element) => element.textContent === '文書',
        );

      /** 閉じる操作の確認 (`beforeunload`) が、打ち消されるかを返す。 */
      function isUnloadPrevented(): boolean {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      }

      /** `window.confirm` を、指定の答えを返す関数に差し替える (happy-dom には無い)。 */
      function stubConfirm(answer: boolean) {
        const confirm = vi.fn(() => answer);
        window.confirm = confirm as unknown as typeof window.confirm;
        return confirm;
      }

      afterEach(() => {
        vi.restoreAllMocks();
        delete (window as { confirm?: unknown }).confirm;
      });

      it('変更したまま別のタブへ切り替えようとすると、確認し、取り消すと設定のままにする。', async () => {
        await openDirtySettings();
        const confirm = stubConfirm(false);

        await act(async () => documentsTab()?.click());

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(
          container.querySelector<HTMLInputElement>('#folder-settings-title')
            ?.value,
        ).toBe('書き換え中');
        expect(container.querySelector('form[role="search"]')).toBeNull();
      });

      it('確認で破棄を選ぶと、切り替える。', async () => {
        await openDirtySettings();
        stubConfirm(true);

        await act(async () => documentsTab()?.click());

        expect(container.querySelector('#folder-settings-title')).toBeNull();
      });

      it('変更が無ければ、確認せずに切り替える。', async () => {
        routeForSettings();
        await render({ initialDetail: ownedDetail(), initialView: 'settings' });
        await act(async () => {
          await Promise.resolve();
        });
        const confirm = stubConfirm(false);

        await act(async () => documentsTab()?.click());

        expect(confirm).not.toHaveBeenCalled();
        expect(container.querySelector('#folder-settings-title')).toBeNull();
      });

      /** 子フォルダ a を持つ、設定の画面を開き、題名を書き換える。 */
      async function openDirtySettingsWithChild() {
        const detail = {
          ...ownedDetail(),
          children: [child('a', 'r')],
        } as FolderDetailResponse;
        routeForSettings();
        routes['/api/folders/r'] = () => jsonResponse(detail);
        routes['/api/folders/a'] = () =>
          jsonResponse({
            ...ownedDetail(),
            id: 'a',
            slug: 'a',
            title: '子 a',
            parentId: 'r',
            depth: 1,
          });
        routes['/api/documents?page=1&limit=10&folder=a'] = () =>
          jsonResponse(documents(['d2']));
        await render({ initialDetail: detail, initialView: 'settings' });
        await act(async () => {
          await Promise.resolve();
        });
        const input = container.querySelector<HTMLInputElement>(
          '#folder-settings-title',
        );
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set;
        await act(async () => {
          setter?.call(input, '書き換え中');
          input?.dispatchEvent(new Event('input', { bubbles: true }));
        });
      }

      const selectChildInTree = async () => {
        const target = container.querySelector<HTMLElement>(
          '[role="tree"] [data-tree-key="f:a"]',
        );
        expect(target).not.toBeNull();
        await act(async () => target?.click());
        await act(async () => {
          await Promise.resolve();
        });
      };

      it('変更したまま、ツリーで別のフォルダを選ぼうとすると確認し、取り消せば移らない。', async () => {
        await openDirtySettingsWithChild();
        const confirm = stubConfirm(false);

        await selectChildInTree();

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(container.querySelector('h1')?.textContent).toBe('フォルダ r');
        expect(
          container.querySelector<HTMLInputElement>('#folder-settings-title')
            ?.value,
        ).toBe('書き換え中');
      });

      it('確認で破棄を選ぶと、別のフォルダへ移る。', async () => {
        await openDirtySettingsWithChild();
        const confirm = stubConfirm(true);

        await selectChildInTree();

        expect(confirm).toHaveBeenCalledTimes(1);
        expect(container.querySelector('h1')?.textContent).toBe('子 a');
      });

      it('変更したまま、選択中のフォルダを押しても、設定は作り直されないため確認しない。', async () => {
        await openDirtySettingsWithChild();
        const confirm = stubConfirm(false);
        await act(async () =>
          container
            .querySelector<HTMLElement>('[role="tree"] [data-tree-key="f:r"]')
            ?.click(),
        );

        expect(confirm).not.toHaveBeenCalled();
      });

      it('変更したままフォルダを削除できたら、移るときにページを離れる確認を出さない。', async () => {
        await openDirtySettings();
        expect(isUnloadPrevented()).toBe(true);
        const click = async (label: string) =>
          act(async () =>
            [...container.querySelectorAll('button')]
              .find((button) => button.textContent === label)
              ?.click(),
          );

        await click('このフォルダを削除');
        await click('削除する');
        await act(async () => {
          for (let i = 0; i < 10; i += 1) await Promise.resolve();
        });

        expect(window.location.pathname).toBe('/');
        expect(isUnloadPrevented()).toBe(false);
      });

      it('変更したままページを離れようとすると、確認させる。変更が無ければ、させない。', async () => {
        routeForSettings();
        await render({ initialDetail: ownedDetail(), initialView: 'settings' });
        await act(async () => {
          await Promise.resolve();
        });
        expect(isUnloadPrevented()).toBe(false);

        const input = container.querySelector<HTMLInputElement>(
          '#folder-settings-title',
        );
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set;
        await act(async () => {
          setter?.call(input, '書き換え中');
          input?.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(isUnloadPrevented()).toBe(true);
      });

      it('設定の画面を離れたら、ページを離れる確認は出さない。', async () => {
        await openDirtySettings();
        stubConfirm(true);
        await act(async () => documentsTab()?.click());

        expect(isUnloadPrevented()).toBe(false);
      });
    });

    it('内容の領域を、選んでいるタブに関連付ける。', async () => {
      routeForSettings();
      await render({ initialDetail: ownedDetail() });
      const panel = container.querySelector('#folder-view-panel');
      expect(panel?.getAttribute('role')).toBe('tabpanel');
      expect(panel?.getAttribute('aria-labelledby')).toBe(
        'folder-view-tab-documents',
      );
      expect(
        container
          .querySelector('#folder-view-tab-documents')
          ?.getAttribute('aria-controls'),
      ).toBe('folder-view-panel');
    });

    it('設定を保存できたら、そのフォルダの設定のページを開き直す。', async () => {
      routeForSettings();
      routes['/api/folders/r'] = () => jsonResponse(ownedDetail());
      await render({ initialDetail: ownedDetail(), initialView: 'settings' });
      await act(async () => {
        await Promise.resolve();
      });
      const input = container.querySelector<HTMLInputElement>(
        '#folder-settings-title',
      );
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        setter?.call(input, '改名');
        input?.dispatchEvent(new Event('input', { bubbles: true }));
      });
      routes['/api/folders/r'] = () =>
        jsonResponse({ ...ownedDetail(), title: '改名', slug: 'renamed' });
      await act(async () => {
        container
          .querySelector('form:not([role="search"])')
          ?.dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
      });
      await act(async () => {
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(window.location.pathname).toBe('/f/renamed');
      expect(window.location.search).toBe('?view=settings');
    });

    it('設定でフォルダを削除できたら、親のフォルダのページへ移る。', async () => {
      routeForSettings();
      routes['/api/folders?mine=true&page=1&limit=50'] = () =>
        jsonResponse({
          items: [{ ...child('top', 'x'), slug: 'top-slug', parentId: null }],
          page: 1,
          limit: 50,
          hasNext: false,
        });
      routes['/api/folders/r'] = () =>
        jsonResponse({ ...ownedDetail(), parentId: 'top' });
      await render({ initialDetail: ownedDetail(), initialView: 'settings' });
      await act(async () => {
        await Promise.resolve();
      });
      const click = async (label: string) =>
        act(async () =>
          [...container.querySelectorAll('button')]
            .find((button) => button.textContent === label)
            ?.click(),
        );
      await click('このフォルダを削除');
      await click('削除する');
      await act(async () => {
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      const call = fetchMock.mock.calls.find(
        (entry) => (entry[1] as RequestInit | undefined)?.method === 'DELETE',
      );
      expect(String(call?.[0])).toBe(`${API}/api/folders/r`);
      expect(window.location.pathname).toBe('/f/top-slug');
    });

    it('親の無いフォルダを削除できたら、トップへ移る。', async () => {
      routeForSettings();
      await render({ initialDetail: ownedDetail(), initialView: 'settings' });
      await act(async () => {
        await Promise.resolve();
      });
      const click = async (label: string) =>
        act(async () =>
          [...container.querySelectorAll('button')]
            .find((button) => button.textContent === label)
            ?.click(),
        );
      await click('このフォルダを削除');
      await click('削除する');
      await act(async () => {
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(window.location.pathname).toBe('/');
    });

    it('作成モーダルをキャンセルすると、閉じる。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/auth/me'] = () =>
        jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
      routes['/api/folders?mine=true&page=1&limit=50'] = () =>
        jsonResponse({ items: [], page: 1, limit: 50, hasNext: false });
      await render({ initialDetail: ownedDetail() });
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(
            '[aria-label="フォルダの管理"] button',
          )
          ?.click(),
      );
      expect(container.querySelector('[role="dialog"]')).not.toBeNull();
      const cancel = [...container.querySelectorAll('button')].find(
        (button) => button.textContent === 'キャンセル',
      );
      await act(async () => cancel?.click());
      expect(container.querySelector('[role="dialog"]')).toBeNull();
    });

    it('戻る・進むの操作があっても、作成モーダルは開いたままにする。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/auth/me'] = () =>
        jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
      routes['/api/folders?mine=true&page=1&limit=50'] = () =>
        jsonResponse({ items: [], page: 1, limit: 50, hasNext: false });
      await render({ initialDetail: ownedDetail() });
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(
            '[aria-label="フォルダの管理"] button',
          )
          ?.click(),
      );

      await act(async () => {
        window.dispatchEvent(new PopStateEvent('popstate'));
      });

      expect(container.querySelector('#folder-create-parent')).not.toBeNull();
    });

    it('移動を押すと、選んでいるフォルダの移動モーダルを開き、移せたらそのフォルダのページを開き直す。', async () => {
      (
        window as unknown as { happyDOM: { setURL: (url: string) => void } }
      ).happyDOM.setURL('https://web.example.test/f/start');
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/auth/me'] = () =>
        jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
      routes['/api/folders?mine=true&page=1&limit=50'] = () =>
        jsonResponse({
          items: [
            { ...child('r', 'x'), parentId: 'top', depth: 1 },
            { ...child('top', 'x'), parentId: null, depth: 0 },
          ],
          page: 1,
          limit: 50,
          hasNext: false,
        });
      routes['/api/folders/r/move'] = () => jsonResponse(detailOf('r'));
      await render({ initialDetail: ownedDetail() });
      const moveButton = [
        ...container.querySelectorAll<HTMLButtonElement>(
          '[aria-label="フォルダの管理"] button',
        ),
      ].find((button) => button.textContent === '移動');
      await act(async () => moveButton?.click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.querySelector('#folder-move-parent')).not.toBeNull();
      const select = container.querySelector<HTMLSelectElement>(
        '#folder-move-parent',
      );
      await act(async () => {
        if (select) select.value = '';
        select?.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => {
        container
          .querySelector('[role="dialog"] form')
          ?.dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
      });
      await act(async () => {
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(window.location.pathname).toBe('/f/r');
      const post = fetchMock.mock.calls.find(
        (call) => (call[1] as RequestInit | undefined)?.method === 'POST',
      );
      expect(String(post?.[0])).toBe(`${API}/api/folders/r/move`);
      expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({
        parentId: null,
        confirm: false,
      });
    });

    it('作成に成功すると、モーダルを閉じて、作ったフォルダのページへ移動する。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      routes['/api/auth/me'] = () =>
        jsonResponse({ user: { provider: 'github', providerUserId: '42' } });
      routes['/api/folders?mine=true&page=1&limit=50'] = () =>
        jsonResponse({ items: [], page: 1, limit: 50, hasNext: false });
      routes['/api/folders'] = () =>
        jsonResponse({ ...detailOf('n'), slug: 'new-slug' }, 201);
      await render({ initialDetail: ownedDetail() });
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(
            '[aria-label="フォルダの管理"] button',
          )
          ?.click(),
      );
      await act(async () => {
        await Promise.resolve();
      });
      const input = container.querySelector<HTMLInputElement>(
        '#folder-create-title-input',
      );
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      await act(async () => {
        setter?.call(input, '新しい');
        input?.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        container
          .querySelector('[role="dialog"] form')
          ?.dispatchEvent(
            new Event('submit', { bubbles: true, cancelable: true }),
          );
      });
      await act(async () => {
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      expect(window.location.pathname).toBe('/f/new-slug');
      const post = fetchMock.mock.calls.find(
        (call) => (call[1] as RequestInit | undefined)?.method === 'POST',
      );
      expect(JSON.parse(String((post?.[1] as RequestInit).body))).toEqual({
        title: '新しい',
        visibility: 'public',
      });
    });
  });
});
