// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  AuthUser,
  DocumentListItem,
  DocumentListResponse,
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

/** 絞り込み前の一覧に載っている文書。 */
const OLD_ITEM: DocumentListItem = {
  id: 'aaaaaaaaaa01',
  title: '絞り込み前の文書',
  description: null,
  expiresAt: null,
  visibility: 'public',
  createdAt: '2026-12-14T10:00:00.000Z',
  attachmentCount: 0,
  tags: [],
  folder: null,
};

/** テスト用のログイン中ユーザー。 */
const USER: AuthUser = {
  provider: 'github',
  providerUserId: '1',
  username: 'tester',
  avatarUrl: null,
};

describe('一覧のタグの絞り込み(`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;
  /** 一覧の取得で返す内容。 */
  let listResponse: DocumentListResponse;
  /** 絞り込み付きの一覧の取得を、400 で失敗させるか。 */
  let failTaggedList: boolean;

  beforeEach(() => {
    clearTagCandidates();
    window.history.replaceState(null, '', '/documents');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    listResponse = EMPTY_LIST;
    failTaggedList = false;
    fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (
        failTaggedList &&
        url.includes('/api/documents') &&
        url.includes('tag=')
      ) {
        return new Response(
          JSON.stringify({ error: { message: '式が正しくありません。' } }),
          { status: 400 },
        );
      }
      const body = url.includes('/api/tags')
        ? {
            items: [
              { tag: 'rust', count: 3 },
              { tag: 'go', count: 2 },
            ],
            basis: 'all',
          }
        : listResponse;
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

  /**
   * 一覧を描画する。
   *
   * @param user - ログイン中のユーザー。`null` は未ログイン。
   * @param initialData - 初期の一覧。
   */
  const renderList = async (
    user: AuthUser | null = null,
    initialData: DocumentListResponse = EMPTY_LIST,
  ) => {
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={initialData}
          apiBaseUrl="http://localhost:8787"
          initialUser={user}
        />,
      );
    });
  };

  /** 一覧の取得 (`/api/documents`) の URL の並び。 */
  const documentUrls = () =>
    fetchMock.mock.calls
      .map((call) => String(call[0]))
      .filter((url) => url.includes('/api/documents'))
      .map((url) => new URL(url));

  /** ボタンを、`aria-label` または表示の文字で探す。 */
  const findButton = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (button) =>
        button.getAttribute('aria-label') === label ||
        button.textContent?.trim() === label,
    );

  const click = async (button: HTMLButtonElement | undefined) => {
    if (!button) throw new Error('ボタンが見つかりません。');
    await act(async () => {
      button.click();
    });
  };

  describe('絞り込みのボタン', () => {
    it('「すべて」では、ボタンを出す。', async () => {
      await renderList();
      expect(findButton('タグで絞り込む')).toBeDefined();
    });

    it('未ログインの「自分の投稿」では、候補を数えられないため、ボタンを出さない。', async () => {
      window.history.replaceState(null, '', '/documents?tab=mine');
      await renderList(null);
      expect(findButton('タグで絞り込む')).toBeUndefined();
    });

    it('ログイン中の「自分の投稿」では、ボタンを出す。', async () => {
      window.history.replaceState(null, '', '/documents?tab=mine');
      await renderList(USER);
      expect(findButton('タグで絞り込む')).toBeDefined();
    });
  });

  describe('URL との同期', () => {
    it('URL の tag で開くと、その式で取得し、選んだタグのチップを出す。', async () => {
      window.history.replaceState(null, '', '/documents?tag=rust%20go');
      await renderList();
      expect(documentUrls().at(-1)?.searchParams.get('tag')).toBe('rust go');
      expect(findButton('タグ rust を外す')).toBeDefined();
      expect(findButton('タグ go を外す')).toBeDefined();
    });

    it('チップに戻せない式は、式のまま 1 つのチップで出す。', async () => {
      window.history.replaceState(null, '', '/documents?tag=rust%20%7C%20go');
      await renderList();
      expect(documentUrls().at(-1)?.searchParams.get('tag')).toBe('rust | go');
      expect(findButton('式 rust | go を外す')).toBeDefined();
    });

    it('tag が無ければ、絞り込まず、解除の操作も出さない。', async () => {
      await renderList();
      expect(documentUrls()).toHaveLength(0);
      expect(findButton('絞り込みを解除')).toBeUndefined();
    });

    it('モーダルで適用すると、1 ページ目の一覧を取り直し、URL の tag を更新する。', async () => {
      window.history.replaceState(null, '', '/documents?page=2');
      await renderList();
      await click(findButton('タグで絞り込む'));
      const rust = Array.from(
        document.querySelectorAll<HTMLButtonElement>('ul button[aria-pressed]'),
      ).find((button) => button.textContent?.startsWith('rust'));
      await click(rust);
      await click(findButton('適用'));

      const last = documentUrls().at(-1);
      expect(last?.searchParams.get('tag')).toBe('rust');
      expect(last?.searchParams.get('page')).toBe('1');
      expect(window.location.search).toBe('?tag=rust');
      expect(findButton('タグ rust を外す')).toBeDefined();
      expect(document.querySelector('dialog')).toBeNull();
    });

    it('チップを外すと、残りのタグで取り直し、URL を更新する。', async () => {
      window.history.replaceState(null, '', '/documents?tag=rust%20go');
      await renderList();
      await click(findButton('タグ rust を外す'));
      expect(documentUrls().at(-1)?.searchParams.get('tag')).toBe('go');
      expect(window.location.search).toBe('?tag=go');
    });

    it('「絞り込みを解除」で、tag を付けずに取り直し、URL から tag を消す。', async () => {
      window.history.replaceState(null, '', '/documents?tag=rust');
      await renderList();
      await click(findButton('絞り込みを解除'));
      expect(documentUrls().at(-1)?.searchParams.has('tag')).toBe(false);
      expect(window.location.search).toBe('');
      expect(findButton('タグ rust を外す')).toBeUndefined();
    });
  });

  describe('履歴と取得の失敗', () => {
    it('戻る・進むで URL の tag が変わると、その式で取り直す。', async () => {
      await renderList();
      await act(async () => {
        window.history.pushState(null, '', '/documents?tag=go');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      expect(documentUrls().at(-1)?.searchParams.get('tag')).toBe('go');
      expect(findButton('タグ go を外す')).toBeDefined();
      await act(async () => {
        window.history.pushState(null, '', '/documents');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      expect(documentUrls().at(-1)?.searchParams.has('tag')).toBe(false);
      expect(findButton('絞り込みを解除')).toBeUndefined();
    });

    it('絞り込みの取得に失敗したときは、絞り込み前の古い一覧を残さず、再試行を出す。', async () => {
      failTaggedList = true;
      window.history.replaceState(null, '', '/documents?tag=%28invalid');
      await renderList(null, { ...EMPTY_LIST, items: [OLD_ITEM] });
      expect(container.textContent).toContain('式が正しくありません。');
      expect(container.textContent).not.toContain('絞り込み前の文書');
      expect(findButton('再試行')).toBeDefined();
    });

    it('絞り込みを解除して取得に成功すると、一覧を出す。', async () => {
      failTaggedList = true;
      listResponse = { ...EMPTY_LIST, items: [OLD_ITEM] };
      window.history.replaceState(null, '', '/documents?tag=%28invalid');
      await renderList();
      await click(findButton('絞り込みを解除'));
      expect(container.textContent).toContain('絞り込み前の文書');
    });
  });

  describe('式の絞り込みと、タブの切り替え', () => {
    it('式で絞り込んでいるときは、ボタンに 1 を添え、式のチップで外せる。', async () => {
      window.history.replaceState(null, '', '/documents?tag=rust%20%7C%20go');
      await renderList();
      const button = findButton('タグで絞り込む(1 件選択中)');
      expect(button?.textContent?.trim()).toBe('1');
      await click(findButton('式 rust | go を外す'));
      expect(window.location.search).toBe('');
    });

    it('選んだタグの数を、ボタンの表示とラベルに出す。', async () => {
      window.history.replaceState(null, '', '/documents?tag=rust%20go');
      await renderList();
      const button = findButton('タグで絞り込む(2 件選択中)');
      expect(button?.textContent?.trim()).toBe('2');
    });

    it('別のタブで取得した一覧は、絞り込みが変わっていれば、タブの切り替えで取り直す。', async () => {
      window.history.replaceState(null, '', '/documents?tab=mine');
      await renderList(USER);
      // 「自分の投稿」で絞り込む。
      await click(findButton('タグで絞り込む'));
      const go = Array.from(
        document.querySelectorAll<HTMLButtonElement>('ul button[aria-pressed]'),
      ).find((button) => button.textContent?.startsWith('go'));
      await click(go);
      await click(findButton('適用'));
      // 「すべて」へ移ると、絞り込み付きで取り直す。
      await click(findButton('すべての公開ドキュメント'));
      const last = documentUrls().at(-1);
      expect(last?.searchParams.get('tag')).toBe('go');
      expect(last?.searchParams.has('mine')).toBe(false);
    });

    it('未ログインの「自分の投稿」で絞り込み中のときは、ログインの案内を出し続ける。', async () => {
      window.history.replaceState(null, '', '/documents?tab=mine&tag=rust');
      await renderList(null);
      expect(container.textContent).toContain(
        'タグの条件に一致するドキュメントはありません。',
      );
      expect(container.textContent).toContain('GitHubでログイン');
    });
  });

  describe('一致する文書が無いとき', () => {
    it('絞り込み中は、タグの条件に一致しない旨と解除の操作を出す。', async () => {
      window.history.replaceState(null, '', '/documents?tag=rust');
      await renderList();
      expect(container.textContent).toContain(
        'タグの条件に一致するドキュメントはありません。',
      );
    });

    it('絞り込んでいないときは、従来の文言を出す。', async () => {
      await renderList();
      expect(container.textContent).toContain(
        '現在公開されているドキュメントはありません。',
      );
    });
  });
});
