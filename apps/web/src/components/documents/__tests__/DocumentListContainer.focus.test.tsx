// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AuthUser, DocumentListItem } from '@patto-md/shared';
import { DocumentListContainer } from '../DocumentListContainer';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';
import { addMyDocumentId } from '../../../lib/storage/myDocuments';
import { saveDocumentTokens } from '../../../lib/storage/tokens';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用のログイン中ユーザー。 */
const USER: AuthUser = {
  provider: 'github',
  providerUserId: '1',
  username: 'tester',
  avatarUrl: null,
};

/** テスト用の文書を作る。 */
function item(id: string): DocumentListItem {
  return {
    id,
    title: `文書 ${id}`,
    description: null,
    expiresAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    attachmentCount: 0,
    folder: null,
    tags: [],
  } as unknown as DocumentListItem;
}

describe('操作の後のフォーカス (`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** API が返す、自分の文書。削除の要求で減る。 */
  let items: DocumentListItem[];
  /** このブラウザの記録だけにある、未保存の文書。保存の要求で減る。 */
  let unclaimed: DocumentListItem[];
  let hasNext: boolean;
  /** 一覧の取得を失敗させるか。 */
  let isListFailing: boolean;
  /** 操作の要求を失敗させる文書の ID。 */
  let failingIds: string[];

  beforeEach(() => {
    clearTagCandidates();
    localStorage.clear();
    items = [item('a'), item('b'), item('c')];
    unclaimed = [];
    hasNext = false;
    isListFailing = false;
    failingIds = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    window.history.replaceState(null, '', '/documents?mine=1');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(String(input));
        const id = /^\/api\/documents\/([^/]+)/.exec(url.pathname)?.[1];
        if (id) {
          if (failingIds.includes(id)) {
            return Response.json(
              { error: { message: '操作を受け付けられませんでした。' } },
              { status: 500 },
            );
          }
          if (init?.method === 'DELETE') {
            items = items.filter((doc) => doc.id !== id);
          }
          if (url.pathname.endsWith('/claim')) {
            unclaimed = unclaimed.filter((doc) => doc.id !== id);
          }
          return Response.json({ ok: true });
        }
        if (url.pathname === '/api/auth/me') {
          return Response.json({ user: USER });
        }
        if (url.pathname !== '/api/documents') {
          return Response.json({
            items: [],
            page: 1,
            limit: 100,
            hasNext: false,
          });
        }
        if (isListFailing) {
          return Response.json(
            { error: { message: '取得失敗' } },
            { status: 500 },
          );
        }
        return Response.json({
          items: url.searchParams.has('ids') ? unclaimed : items,
          page: Number(url.searchParams.get('page') ?? 1),
          limit: 12,
          hasNext,
        });
      }),
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    window.history.replaceState(null, '', '/');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** 自分の文書の一覧を描画する。 */
  const renderList = () =>
    act(async () => {
      root.render(
        <DocumentListContainer
          apiBaseUrl="http://localhost:8787"
          initialUser={USER}
        />,
      );
    });
  const button = (text: string) =>
    Array.from(container.querySelectorAll('button')).find((element) =>
      [
        element.textContent?.trim(),
        element.getAttribute('aria-label'),
      ].includes(text),
    );
  /** ボタンを、フォーカスを移してから押す。 */
  const press = async (text: string) => {
    const target = button(text);
    expect(target, `「${text}」のボタン`).toBeDefined();
    await act(async () => {
      target!.focus();
      target!.click();
    });
  };
  const select = (id: string) =>
    act(async () =>
      container
        .querySelector<HTMLInputElement>(`[aria-label="「文書 ${id}」を選択"]`)!
        .click(),
    );
  const rowTrigger = (id: string) =>
    container.querySelector<HTMLButtonElement>(
      `[data-document-id="${id}"] [aria-haspopup="menu"]`,
    );
  /** 行の「⋯」から、項目を選ぶ。 */
  const chooseRowItem = async (id: string, label: string) => {
    await act(async () => rowTrigger(id)!.click());
    await press(label);
  };
  const heading = () => container.querySelector('h1');
  /** フォーカスのある要素の文字。 */
  const focusedText = () => document.activeElement?.textContent?.trim();

  it('1 件の延長の後は、取り直した同じ文書の「⋯」へ移す。', async () => {
    await renderList();
    await chooseRowItem('b', '延長');
    await press('延長する');

    expect(rowTrigger('b')).not.toBeNull();
    expect(document.activeElement).toBe(rowTrigger('b'));
  });

  it.each([
    ['a', 'b'],
    ['c', 'b'],
  ])(
    '%s を削除した後は、同じ位置か、最後の行 (%s) の「⋯」へ移す。',
    async (deleted, expected) => {
      await renderList();
      await chooseRowItem(deleted, '削除');
      await press('削除する');

      expect(rowTrigger(deleted)).toBeNull();
      expect(document.activeElement).toBe(rowTrigger(expected));
    },
  );

  it('最後の 1 件を削除した後は、一覧が無い理由へ移す。', async () => {
    items = [item('a')];
    await renderList();
    await chooseRowItem('a', '削除');
    await press('削除する');

    expect(focusedText()).toBe('あなたの文書はありません。');
  });

  it('1 件の操作に失敗したら、モーダルの中の失敗の理由へ移す。', async () => {
    failingIds = ['a'];
    await renderList();
    await chooseRowItem('a', '延長');
    await press('延長する');

    expect(focusedText()).toBe('操作を受け付けられませんでした。');
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
  });

  it('一括の操作がすべて済んだら、「このページをすべて選択」へ移す。', async () => {
    await renderList();
    await select('a');
    await press('削除');
    await press('1 件を削除する');

    expect(focusedText()).toBe('このページをすべて選択');
  });

  it('一括の操作の一部に失敗したら失敗の表示へ移し、閉じたら押したボタンへ戻す。', async () => {
    failingIds = ['b'];
    await renderList();
    await select('a');
    await select('b');
    await press('削除');
    await press('2 件を削除する');

    expect(focusedText()).toContain('1 件に失敗しました。');

    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-cancel]')!.click(),
    );

    expect(rowTrigger('a')).toBeNull();
    expect(document.activeElement).toBe(
      container.querySelector('[data-bulk-action="bulkDelete"]'),
    );
  });

  it('選択を解除したら、「このページをすべて選択」へ移す。', async () => {
    await renderList();
    await select('a');
    await press('選択を解除');

    expect(focusedText()).toBe('このページをすべて選択');
  });

  it('期限の絞り込みは、読み込みの後も、押したボタンに残す。', async () => {
    await renderList();
    await press('期限が近い');

    expect(document.activeElement).toBe(button('期限が近い'));
    expect(container.textContent).toContain('有効期限まで3日以内の文書です。');
  });

  it('0 件の枠で絞り込みを解除したら、見出しへ移す。', async () => {
    items = [];
    window.history.replaceState(null, '', '/documents?mine=1&expiry=grace');
    await renderList();
    await press('絞り込みを解除');

    expect(document.activeElement).toBe(heading());
  });

  it('ページを移ったら、選択を外して見出しへ移す。', async () => {
    hasNext = true;
    await renderList();
    await select('a');
    await press('次へ');

    expect(window.location.search).toContain('page=2');
    expect(container.textContent).not.toContain('件を選択中');
    expect(document.activeElement).toBe(heading());
  });

  it('ページの送りに失敗したら、前のページの行を残さず、失敗だけを出す。', async () => {
    hasNext = true;
    await renderList();
    isListFailing = true;
    await press('次へ');

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '取得失敗',
    );
    expect(container.querySelectorAll('article')).toHaveLength(0);
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
  });

  it('再試行に失敗したら「再試行」、成功したら見出しへ移す。', async () => {
    isListFailing = true;
    await renderList();
    await press('再試行');
    expect(focusedText()).toBe('再試行');

    isListFailing = false;
    await press('再試行');
    expect(container.querySelectorAll('article')).toHaveLength(3);
    expect(document.activeElement).toBe(heading());
  });

  it('範囲外のページでは、そのページに文書が無いことと、1 ページ目へ戻る操作を示す。', async () => {
    items = [];
    window.history.replaceState(null, '', '/documents?mine=1&page=9');
    await renderList();
    expect(container.textContent).toContain(
      'このページには、文書がありません。',
    );
    expect(container.textContent).not.toContain('あなたの文書はありません。');

    items = [item('a')];
    await press('1ページ目へ戻る');

    expect(window.location.search).toBe('?mine=1');
    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(document.activeElement).toBe(heading());
  });

  describe('アカウントへの保存', () => {
    beforeEach(() => {
      unclaimed = [item('local1234567')];
      addMyDocumentId('local1234567');
      saveDocumentTokens('local1234567', {
        editToken: `pt_edt_${'x'.repeat(43)}`,
      });
    });

    it('成功したら結果へ移し、結果を閉じたら見出しへ移す。', async () => {
      await renderList();
      await press('すべてアカウントに保存');
      expect(focusedText()).toBe('1件の文書をアカウントに保存しました。');

      await press('アカウント保存の結果を閉じる');
      expect(document.activeElement).toBe(heading());
    });

    it('すべて失敗したら、失敗を読み上げ、押したボタンへ戻す。', async () => {
      failingIds = ['local1234567'];
      await renderList();
      await press('すべてアカウントに保存');

      expect(container.querySelector('[role="alert"]')?.textContent).toBe(
        '文書のアカウント保存に失敗しました。',
      );
      expect(focusedText()).toBe('すべてアカウントに保存');
    });
  });
});
