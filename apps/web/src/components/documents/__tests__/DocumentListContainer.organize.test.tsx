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
import { saveDocumentTokens } from '../../../lib/storage/tokens';

const fetchOwnedFolders = vi.fn();
vi.mock('../../../lib/api/folderAdmin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/folderAdmin')>()),
  fetchOwnedFolders: (...args: unknown[]) => fetchOwnedFolders(...args),
}));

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
function item(id: string, overrides: Partial<DocumentListItem> = {}) {
  return {
    id,
    title: `文書 ${id}`,
    description: null,
    expiresAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    attachmentCount: 0,
    folder: null,
    tags: ['メモ'],
    ...overrides,
  } as DocumentListItem;
}

describe('文書の一覧からの整理 (`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    clearTagCandidates();
    fetchOwnedFolders.mockReset();
    fetchOwnedFolders.mockResolvedValue([]);
    window.history.replaceState(null, '', '/documents');
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  /** 一覧を描画する。取得の応答は、初期データと同じ一覧にする。 */
  async function renderList(
    items: DocumentListItem[],
    user: AuthUser | null = USER,
  ) {
    const data: DocumentListResponse = {
      items,
      page: 1,
      limit: 12,
      hasNext: false,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(data), { status: 200 })),
    );
    await act(async () => {
      root.render(
        <DocumentListContainer
          initialData={data}
          apiBaseUrl="http://localhost:8787"
          initialUser={user}
        />,
      );
    });
  }

  /**
   * すべての行のメニューを開き、指定の表示名の項目を行の順に返す。
   *
   * 項目を選ぶとその行のメニューは閉じるため、呼ぶたびに、閉じている行のメニューを開き直す。
   *
   * @param label - 項目の表示名。
   * @returns 該当する項目のボタン。
   */
  const rowItems = async (label: string) => {
    await act(async () => {
      for (const trigger of container.querySelectorAll<HTMLButtonElement>(
        'button[aria-haspopup="menu"][aria-expanded="false"]',
      )) {
        trigger.click();
      }
    });
    return Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).filter((item) => item.textContent === label);
  };

  /**
   * 指定の行のメニューを開き、項目を選ぶ。
   *
   * @param label - 項目の表示名。
   * @param index - 項目を持つ行の中の順番。
   */
  const clickRowItem = async (label: string, index: number) => {
    const items = await rowItems(label);
    await act(async () => items[index].click());
  };

  /** 編集用トークンの例。 */
  const EDIT_TOKEN = `pt_edt_${'x'.repeat(43)}`;
  /** 修正用トークンの例。 */
  const MODIFY_TOKEN = `pt_mod_${'y'.repeat(43)}`;

  it('編集用トークンを持つ文書だけに、「整理」を出す。', async () => {
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    await renderList([item('mine12345678'), item('other1234567')]);

    expect(container.querySelectorAll('article')).toHaveLength(2);
    expect(await rowItems('整理')).toHaveLength(1);
    const card = (await rowItems('整理'))[0].closest('article');
    expect(card?.textContent).toContain('文書 mine12345678');
  });

  it('共同編集のトークンだけの文書には、「整理」を出さない。', async () => {
    saveDocumentTokens('mine12345678', { modifyToken: MODIFY_TOKEN });
    await renderList([item('mine12345678')]);

    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(await rowItems('整理')).toHaveLength(0);
  });

  it('タグが分からない文書には、「整理」を出さない。', async () => {
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    await renderList([item('mine12345678', { tags: undefined })]);

    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(await rowItems('整理')).toHaveLength(0);
  });

  it('ログイン中の自分の文書の一覧 (mine=1) では、すべての文書に「整理」を出す。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a'), item('b')]);

    expect(await rowItems('整理')).toHaveLength(2);
  });

  it('未ログインの自分の文書の一覧では、トークンの無い文書に「整理」を出さない。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    saveDocumentTokens('mine12345678', { modifyToken: MODIFY_TOKEN });
    await renderList([item('mine12345678')], null);

    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(await rowItems('整理')).toHaveLength(0);
  });

  it('「整理」を押すと、その文書の整理のモーダルを開き、今のタグを入れる。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a', { tags: ['設計', '運用'] }), item('b')]);

    await clickRowItem('整理', 0);

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain('「文書 a」を整理');
    expect(
      container.querySelector<HTMLInputElement>('#destination-tags-input')
        ?.value,
    ).toBe('設計 運用');
  });

  it('別の文書の「整理」を開き直したら、その文書のタグと題名にする。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([
      item('a', { tags: ['設計'] }),
      item('b', { tags: ['運用'] }),
    ]);

    await clickRowItem('整理', 0);
    const cancel = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'キャンセル',
    );
    await act(async () => cancel!.click());
    await clickRowItem('整理', 1);

    expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
      '「文書 b」を整理',
    );
    expect(
      container.querySelector<HTMLInputElement>('#destination-tags-input')
        ?.value,
    ).toBe('運用');
  });

  it('保存した編集用トークンを、整理の要求に付ける。', async () => {
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    await renderList([item('mine12345678', { tags: ['設計'] })]);
    await clickRowItem('整理', 0);
    const requests: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        requests.push({ url: String(url), init });
        return Response.json(
          init?.method === 'PATCH'
            ? {
                id: 'mine12345678',
                folderId: null,
                tags: ['設計', '運用'],
                updatedAt: '2026-12-02T00:00:00.000Z',
              }
            : {
                items: [item('mine12345678', { tags: ['設計', '運用'] })],
                page: 1,
                limit: 12,
                hasNext: false,
              },
        );
      }),
    );
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });

    const input = container.querySelector<HTMLInputElement>(
      '#destination-tags-input',
    )!;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setter.call(input, '設計 運用');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submit = Array.from(container.querySelectorAll('button')).find(
      (button) => button.type === 'submit',
    )!;
    await act(async () => submit.click());

    const patch = requests.find((request) => request.init?.method === 'PATCH');
    expect(patch?.url).toContain('/api/documents/mine12345678/organize');
    expect((patch?.init?.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${EDIT_TOKEN}`,
    );
    expect(reload).not.toHaveBeenCalled();
    expect(
      requests.filter((request) => request.url.includes('limit=12')),
    ).toHaveLength(1);
    expect(
      container.querySelector('[data-testid="completion-notice"]')?.textContent,
    ).toContain('「文書 mine12345678」を整理しました。');
    vi.unstubAllGlobals();
  });

  it('モーダルを閉じると、一覧へ戻る。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a')]);
    await clickRowItem('整理', 0);

    const cancel = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'キャンセル',
    );
    await act(async () => cancel!.click());

    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
