// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FolderPageContainer } from '../FolderPageContainer';
import { jsonResponse } from '../../../test-utils/fetch';
import {
  API,
  child,
  detailOf,
  documents,
} from '../../../test-utils/folderPage';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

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

  /** 中身の一覧の行の文字を返す。 */
  function contentRows(): string[] {
    return [
      ...container.querySelectorAll('ul[aria-label="フォルダの中身"] > li'),
    ].map((row) => row.textContent ?? '');
  }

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
      expect(button('下の階層もまとめて').getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(contentRows()).toEqual([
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
      expect(contentRows()).toEqual([
        expect.stringContaining('子 a'),
        expect.stringContaining('文書 plain1'),
      ]);
    });

    it('子孫をまとめた一覧では、表示中のフォルダと違うフォルダの文書にだけ、所属フォルダを添える。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents([]));
      const list = documents(['own1', 'sub1']);
      routes['/api/documents?page=1&limit=20&folder=r&descendants=true'] = () =>
        jsonResponse({
          ...list,
          items: [
            { ...list.items[0], folder: { id: 'r', slug: 'r', title: '根' } },
            { ...list.items[1], folder: { id: 'a', slug: 'a', title: '子' } },
          ],
        });
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

      await act(async () => button('下の階層もまとめて').click());
      await act(async () => {
        await Promise.resolve();
      });

      const rows = container.querySelectorAll(
        'ul[aria-label="フォルダの中身"] > li',
      );
      expect(rows[0].querySelector('a[href="/f/r"]')).toBeNull();
      expect(rows[1].querySelector('a[href="/f/a"]')?.textContent).toBe('子');
    });

    it('絞り込まずに「下の階層もまとめて」を選ぶと、タグ無しで子孫の文書をまとめて取得する。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['plain1']));
      routes['/api/documents?page=1&limit=20&folder=r&descendants=true'] = () =>
        jsonResponse(documents(['deep1']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

      await act(async () => button('下の階層もまとめて').click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(contentRows()).toEqual([expect.stringContaining('文書 deep1')]);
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
      await act(async () => button('下の階層もまとめて').click());
      expect(button('下の階層もまとめて').getAttribute('aria-pressed')).toBe(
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
      expect(button('下の階層もまとめて').getAttribute('aria-pressed')).toBe(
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
      expect(contentRows()).toEqual([
        expect.stringContaining('文書 flat1'),
        expect.stringContaining('文書 flat2'),
      ]);
    });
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
        'input[aria-label="タイトルで検索"]',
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

    it('入力しただけでは取得せず、送信すると、子孫をまとめた検索結果だけを一覧に出す。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes[flatKey] = () => jsonResponse(documents(['hit1', 'hit2']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
      expect(contentRows()).toHaveLength(2);

      await type('設計');
      expect(documentUrls()).toEqual([
        '/api/documents?page=1&limit=10&folder=r',
      ]);

      await submit();
      expect(documentUrls()).toContain(flatKey);
      expect(contentRows()).toEqual([
        expect.stringContaining('文書 hit1'),
        expect.stringContaining('文書 hit2'),
      ]);
      expect(button('下の階層もまとめて').getAttribute('aria-pressed')).toBe(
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
      expect(contentRows()).toEqual([expect.stringContaining('文書 own1')]);
    });

    it('検索語のチップを押すと解除し、元の一覧 (子フォルダ付き)へ戻る。取り直しはしない。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes[flatKey] = () => jsonResponse(documents(['hit1']));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
      await type('設計');
      await submit();
      const before = documentUrls().length;

      await act(async () => button('タイトル「設計」の検索を解除').click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(contentRows()).toEqual([
        expect.stringContaining('子 a'),
        expect.stringContaining('文書 d1'),
      ]);
      expect(container.textContent).not.toContain('タイトル: 設計');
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
      expect(contentRows()).toEqual([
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
      expect(contentRows()).toEqual([expect.stringContaining('文書 hitA')]);
      expect(container.textContent).toContain('タイトル: 設計');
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
      expect(contentRows()).toEqual([expect.stringContaining('文書 both1')]);
    });

    it('検索結果が無いときは、絞り込み中の空表示を出す。', async () => {
      routes['/api/documents?page=1&limit=10&folder=r'] = () =>
        jsonResponse(documents(['d1']));
      routes[flatKey] = () => jsonResponse(documents([]));
      await render({ initialDetail: detailOf('r', [child('a', 'r')]) });
      await type('設計');
      await submit();
      expect(contentRows()).toEqual([]);
      expect(container.textContent).toContain('一致する文書');
    });
  });
});
