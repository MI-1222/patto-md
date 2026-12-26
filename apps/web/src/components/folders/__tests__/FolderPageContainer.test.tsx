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

  it('サーバーで取得した詳細から、見出し、ツリー、中身の一覧を描画し、文書を取得する。', async () => {
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents(['d1']));
    await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

    expect(container.querySelector('h1')?.textContent).toBe('フォルダ r');
    expect(container.querySelector('nav a')?.getAttribute('href')).toBe(
      '/f/up',
    );
    expect(container.querySelector('[role="tree"]')).not.toBeNull();
    expect(contentRows()).toEqual([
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
    expect(contentRows()).toEqual([expect.stringContaining('文書 d2')]);
    expect(
      [...container.querySelectorAll('nav li')].map((li) => li.textContent),
    ).toContain('/フォルダ r');
  });

  it('狭い画面向けの開閉は閉じた状態で出し、ツリーでフォルダを選ぶと閉じて、選んだ名前を出す。', async () => {
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents(['d1']));
    routes['/api/folders/a'] = () => jsonResponse(detailOf('a', []));
    routes['/api/documents?page=1&limit=10&folder=a'] = () =>
      jsonResponse(documents(['d2']));
    await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

    const opener = container.querySelector<HTMLButtonElement>(
      'button[aria-controls]',
    )!;
    const panel = document.getElementById(
      opener.getAttribute('aria-controls')!,
    )!;
    expect(panel.querySelector('[role="tree"]')).not.toBeNull();
    expect(panel.classList.contains('hidden')).toBe(true);
    expect(opener.textContent).toBe('フォルダ: フォルダ r');

    await act(async () => opener.click());
    expect(panel.classList.contains('hidden')).toBe(false);

    // Enter で選ぶ。既定の動作を止めないと、移った先の開閉のボタンが押されて開き直す。
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      container
        .querySelector<HTMLElement>('[role="tree"] [data-tree-key="f:a"]')
        ?.dispatchEvent(enter);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(enter.defaultPrevented).toBe(true);
    expect(panel.classList.contains('hidden')).toBe(true);
    expect(opener.textContent).toBe('フォルダ: 子 a');
    expect(document.activeElement).toBe(opener);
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

  it('選んだフォルダをツリーで閉じても、一覧の中身と再試行は保たれる。', async () => {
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
      (b) => b.textContent === '再試行',
    );
    await act(async () => retry?.click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(contentRows()).toEqual([expect.stringContaining('文書 d2')]);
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
      expect(document.activeElement).toBe(container.querySelector('h1'));
      expect(contentRows()).toEqual([expect.stringContaining('文書 d1')]);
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
    expect(contentRows()).toEqual([expect.stringContaining('文書 d1')]);
  });

  it('存在しないフォルダは、見つからない旨を出す。', async () => {
    routes['/api/folders/r'] = () =>
      jsonResponse({ error: { message: 'なし' } }, 404);
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'フォルダが見つかりません。',
    );
    expect(container.querySelector('a[href="/"]')?.textContent).toBe(
      'トップページへ戻る',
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
      (b) => b.textContent === '再試行',
    );
    await act(async () => retry?.click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('h1')?.textContent).toBe('フォルダ r');
    expect(document.activeElement).toBe(container.querySelector('h1'));
  });

  it('再試行にも失敗したときは、「再試行」へフォーカスを戻す。', async () => {
    routes['/api/folders/r'] = () =>
      jsonResponse({ error: { message: 'サーバーの失敗。' } }, 500);
    await render();
    const retry = () =>
      [...container.querySelectorAll('button')].find(
        (b) => b.textContent === '再試行',
      );
    retry()?.focus();
    await act(async () => retry()?.click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(retry()).toBeDefined();
    expect(document.activeElement).toBe(retry());
  });

  it('ページを開いただけでは、フォルダの名前へフォーカスを移さない。', async () => {
    routes['/api/folders/r'] = () => jsonResponse(detailOf('r'));
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents([]));
    await render();
    expect(container.querySelector('h1')?.textContent).toBe('フォルダ r');
    expect(document.activeElement).toBe(document.body);
  });

  it('一覧の子フォルダとパンくずで選ぶと、フォルダの名前へフォーカスを移す。', async () => {
    routes['/api/documents?page=1&limit=10&folder=r'] = () =>
      jsonResponse(documents([]));
    routes['/api/folders/a'] = () =>
      jsonResponse({ ...detailOf('a'), parentId: 'r', depth: 1 });
    routes['/api/documents?page=1&limit=10&folder=a'] = () =>
      jsonResponse(documents([]));
    await render({ initialDetail: detailOf('r', [child('a', 'r')]) });

    for (const [selector, title] of [
      ['[aria-label="フォルダの中身"] button', '子 a'],
      ['nav[aria-label="パンくず"] button', 'フォルダ r'],
    ]) {
      const target = container.querySelector<HTMLElement>(selector)!;
      target.focus();
      await act(async () => target.click());
      await act(async () => {
        await Promise.resolve();
      });
      expect(document.activeElement?.tagName).toBe('H1');
      expect(document.activeElement?.textContent).toBe(title);
    }
  });

  it('文書の取得に失敗したときは、一覧に理由と再試行を出す。', async () => {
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
});
