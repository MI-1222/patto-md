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
import { downloadDocumentsArchive } from '../../../lib/documents/bulkDownload';
import { saveBlob } from '../../../lib/download/saveBlob';

const fetchOwnedFolders = vi.fn();
vi.mock('../../../lib/api/folderAdmin', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/folderAdmin')>()),
  fetchOwnedFolders: (...args: unknown[]) => fetchOwnedFolders(...args),
}));
vi.mock('../../../lib/documents/bulkDownload', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../lib/documents/bulkDownload')
  >()),
  downloadDocumentsArchive: vi.fn(),
}));
vi.mock('../../../lib/download/saveBlob', () => ({ saveBlob: vi.fn() }));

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

/** 編集用トークンの例。 */
const EDIT_TOKEN = `pt_edt_${'x'.repeat(43)}`;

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

describe('文書の一覧の一括の操作 (`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** 整理、再公開、削除の要求。 */
  let requests: { url: string; init?: RequestInit }[];
  /** 文書の ID ごとに、要求を失敗させる状態コード。 */
  let failingIds: Record<string, number>;
  let reload: ReturnType<typeof vi.spyOn>;
  /** 描画の後に、一覧を取り直した要求の URL。 */
  let listLoads: string[];

  beforeEach(() => {
    clearTagCandidates();
    fetchOwnedFolders.mockReset();
    fetchOwnedFolders.mockResolvedValue([]);
    vi.mocked(downloadDocumentsArchive).mockReset();
    vi.mocked(saveBlob).mockReset();
    requests = [];
    listLoads = [];
    failingIds = {};
    window.history.replaceState(null, '', '/documents?mine=1');
    reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {});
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

  /** 一覧を描画する。整理、再公開、削除の要求は `requests` に記録する。 */
  async function renderList(
    items: DocumentListItem[],
    user: AuthUser | null = USER,
    page = 1,
  ) {
    const data: DocumentListResponse = {
      items,
      page,
      limit: 12,
      hasNext: false,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method;
        if (method === 'PATCH' || method === 'POST' || method === 'DELETE') {
          requests.push({ url: String(url), init });
          const id = /\/api\/documents\/([^/]+)/.exec(String(url))?.[1] ?? '';
          const status = failingIds[id];
          return status
            ? Response.json(
                { error: { message: '操作を受け付けられませんでした。' } },
                { status },
              )
            : new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (String(url).includes('limit=12')) listLoads.push(String(url));
        return new Response(JSON.stringify(data), { status: 200 });
      }),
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
    listLoads = [];
  }

  /** ページを読み直さず、一覧を 1 回だけ取り直したことを確かめる。 */
  const expectRefreshed = () => {
    expect(reload).not.toHaveBeenCalled();
    expect(listLoads).toHaveLength(1);
  };

  const checkbox = (id: string) =>
    container.querySelector<HTMLInputElement>(
      `input[type="checkbox"][aria-label="「文書 ${id}」を選択"]`,
    )!;
  const toggle = (id: string) => act(async () => checkbox(id).click());
  const buttonByText = (text: string, scope: ParentNode = container) =>
    Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.trim() === text,
    );
  const bar = () =>
    container.querySelector<HTMLElement>('[role="toolbar"]') as HTMLElement;
  const dialog = () =>
    container.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
  const requestedIds = () =>
    requests.map((request) => /documents\/([^/]+)/.exec(request.url)![1]);

  it('チェックボックスで選択でき、もう一度押すと解除する。', async () => {
    await renderList([item('a'), item('b')]);

    expect(bar().textContent).not.toContain('選択中');
    expect(bar().textContent).not.toContain('まとめて操作できます');
    await toggle('a');

    expect(checkbox('a').checked).toBe(true);
    expect(checkbox('b').checked).toBe(false);
    expect(bar().textContent).toContain('1 件を選択中');

    await toggle('a');

    expect(checkbox('a').checked).toBe(false);
    expect(bar().textContent).not.toContain('選択中');
  });

  it('一括の操作のバーのボタンは、狭い画面とタッチ端末で、押せる高さを 44px にする。', async () => {
    await renderList([item('a')]);
    await toggle('a');

    for (const button of bar().querySelectorAll('button')) {
      expect(button.classList.contains('max-sm:min-h-11')).toBe(true);
      expect(button.classList.contains('pointer-coarse:min-h-11')).toBe(true);
    }
  });

  it('「このページをすべて選択」で全件を選び、押し直すとすべて解除する。', async () => {
    await renderList([item('a'), item('b'), item('c')]);

    await act(async () => buttonByText('このページをすべて選択')!.click());
    expect(bar().textContent).toContain('3 件を選択中');

    await act(async () => buttonByText('すべての選択を解除')!.click());
    expect(bar().textContent).not.toContain('選択中');
  });

  it('「選択を解除」で選択を空にする。', async () => {
    await renderList([item('a'), item('b')]);
    await toggle('a');
    await toggle('b');

    await act(async () => buttonByText('選択を解除')!.click());

    expect(checkbox('a').checked).toBe(false);
    expect(checkbox('b').checked).toBe(false);
  });

  it('一覧から外れた文書は選択から外し、一覧に戻っても選ばないままにする。', async () => {
    await renderList([item('a'), item('b')]);
    await toggle('a');
    await toggle('b');

    /** 戻る操作などで、指定の文書を持つ一覧を取り直す。 */
    const reloadList = async (items: DocumentListItem[], url: string) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) =>
          String(url).includes('/api/auth/me')
            ? Response.json({ user: USER })
            : Response.json({ items, page: 1, limit: 12, hasNext: false }),
        ),
      );
      await act(async () => {
        window.history.replaceState(null, '', url);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    };

    await reloadList([item('b')], '/documents?mine=1&page=2');
    expect(bar().textContent).toContain('1 件を選択中');

    await reloadList([item('a'), item('b')], '/documents?mine=1');
    expect(checkbox('a').checked).toBe(false);
    expect(checkbox('b').checked).toBe(true);
  });

  it('検索で隠れた文書は、選択の件数に含めず、検索を解くと選択に戻る。', async () => {
    await renderList([item('a'), item('b')]);
    await toggle('a');
    await toggle('b');
    const input = container.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!;
    /** 検索欄の値を変える。 */
    const search = (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });

    await search('文書 a');
    expect(bar().textContent).toContain('1 件を選択中');

    await search('');
    expect(bar().textContent).toContain('2 件を選択中');
  });

  it('管理できない文書を含む選択では、整理、延長、削除を押せず、ダウンロードは押せる。', async () => {
    window.history.replaceState(null, '', '/documents');
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    await renderList([item('mine12345678'), item('other1234567')], null);
    await toggle('mine12345678');
    expect(buttonByText('削除', bar())!.disabled).toBe(false);

    await toggle('other1234567');

    expect(container.textContent).toContain(
      '管理できない文書が含まれているため',
    );
    expect(buttonByText('整理', bar())!.disabled).toBe(true);
    expect(buttonByText('延長', bar())!.disabled).toBe(true);
    expect(buttonByText('削除', bar())!.disabled).toBe(true);
    expect(buttonByText('ダウンロード (zip)', bar())!.disabled).toBe(false);
  });

  describe('削除', () => {
    it('選んだ文書をすべて削除し、一覧を取り直す。', async () => {
      await renderList([item('a'), item('b'), item('c')]);
      await toggle('a');
      await toggle('c');

      await act(async () => buttonByText('削除', bar())!.click());
      expect(dialog().textContent).toContain('2 件の文書を削除');
      expect(requests).toHaveLength(0);
      await act(async () => buttonByText('2 件を削除する', dialog())!.click());

      expect(requestedIds().sort()).toEqual(['a', 'c']);
      expect(requests.every((r) => r.init?.method === 'DELETE')).toBe(true);
      expectRefreshed();
      // フォルダの件数は、描画のときと変更の後の 2 回取得する。
      expect(fetchOwnedFolders).toHaveBeenCalledTimes(2);
      expect(
        container.querySelector('[data-testid="completion-notice"]')
          ?.textContent,
      ).toContain('2 件の文書を削除しました。');
    });

    it('一部が失敗した場合は、失敗した文書を示し、その分だけを再試行できる。', async () => {
      failingIds = { b: 500 };
      await renderList([item('a'), item('b')]);
      await toggle('a');
      await toggle('b');
      await act(async () => buttonByText('削除', bar())!.click());
      await act(async () => buttonByText('2 件を削除する', dialog())!.click());

      const alert = dialog().querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('1 件に失敗しました');
      expect(alert?.textContent).toContain('1 件は完了済み');
      expect(alert?.textContent).toContain('失敗した分だけを再試行できます。');
      expect(alert?.textContent).toContain('「文書 b」');
      expect(reload).not.toHaveBeenCalled();
      expect(listLoads).toHaveLength(0);

      failingIds = {};
      requests = [];
      await act(async () =>
        buttonByText('失敗した 1 件を再試行', dialog())!.click(),
      );

      expect(requestedIds()).toEqual(['b']);
      expectRefreshed();
    });

    it('一部が成功した後に閉じると、一覧を取り直す。何も成功していなければ取り直さない。', async () => {
      failingIds = { b: 500 };
      await renderList([item('a'), item('b')]);
      await toggle('a');
      await toggle('b');
      await act(async () => buttonByText('削除', bar())!.click());
      await act(async () => buttonByText('2 件を削除する', dialog())!.click());
      // 済んだ分は戻らないため、取り消しとは書かない。
      await act(async () => buttonByText('閉じる', dialog())!.click());

      expect(dialog()).toBeNull();
      expectRefreshed();
      // 一部だけが済んだ場合は、完了を表示しない。
      expect(
        container.querySelector('[data-testid="completion-notice"]'),
      ).toBeNull();

      listLoads = [];
      failingIds = { a: 500, b: 500 };
      await toggle('a');
      await act(async () => buttonByText('削除', bar())!.click());
      await act(async () => buttonByText('1 件を削除する', dialog())!.click());
      await act(async () => buttonByText('キャンセル', dialog())!.click());

      expect(reload).not.toHaveBeenCalled();
      expect(listLoads).toHaveLength(0);
    });

    it('一部が成功した後の取り直しに失敗した場合は、変更前の行を出さない。', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      failingIds = { b: 500 };
      await renderList([item('a'), item('b')]);
      await toggle('a');
      await toggle('b');
      const respond = vi.mocked(fetch);
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: RequestInit) =>
          init?.method === 'DELETE'
            ? respond(url, init)
            : Response.json(
                { error: { message: '取得失敗' } },
                { status: 500 },
              ),
        ),
      );

      await act(async () => buttonByText('削除', bar())!.click());
      await act(async () => buttonByText('2 件を削除する', dialog())!.click());
      // 済んだ分は戻らないため、取り消しとは書かない。
      await act(async () => buttonByText('閉じる', dialog())!.click());

      expect(container.textContent).toContain('取得失敗');
      expect(container.querySelectorAll('article')).toHaveLength(0);
    });

    describe('ページが空になるとき', () => {
      /** 現在の URL の `page` の値。1 ページ目では指定しない。 */
      const currentPageParam = () =>
        new URLSearchParams(window.location.search).get('page');

      it('2 ページ目の文書をすべて削除したら、1 ページ前の URL にして取り直す。', async () => {
        window.history.replaceState(null, '', '/documents?mine=1&page=2');
        await renderList([item('a'), item('b')], USER, 2);
        await act(async () => buttonByText('このページをすべて選択')!.click());
        await act(async () => buttonByText('削除', bar())!.click());
        await act(async () =>
          buttonByText('2 件を削除する', dialog())!.click(),
        );

        expectRefreshed();
        expect(currentPageParam()).toBeNull();
        expect(new URLSearchParams(window.location.search).get('mine')).toBe(
          '1',
        );
      });

      it('一部だけを削除して、ページに文書が残るなら、ページを変えない。', async () => {
        window.history.replaceState(null, '', '/documents?mine=1&page=2');
        await renderList([item('a'), item('b')], USER, 2);
        await toggle('a');
        await act(async () => buttonByText('削除', bar())!.click());
        await act(async () =>
          buttonByText('1 件を削除する', dialog())!.click(),
        );

        expectRefreshed();
        expect(currentPageParam()).toBe('2');
      });

      it('失敗の後のやり直しですべて削除できたら、1 ページ前の URL にする。', async () => {
        window.history.replaceState(null, '', '/documents?mine=1&page=2');
        failingIds = { b: 500 };
        await renderList([item('a'), item('b')], USER, 2);
        await act(async () => buttonByText('このページをすべて選択')!.click());
        await act(async () => buttonByText('削除', bar())!.click());
        await act(async () =>
          buttonByText('2 件を削除する', dialog())!.click(),
        );
        expect(currentPageParam()).toBe('2');

        failingIds = {};
        await act(async () =>
          buttonByText('失敗した 1 件を再試行', dialog())!.click(),
        );

        expectRefreshed();
        expect(currentPageParam()).toBeNull();
      });
    });

    it('保存した編集用トークンを、文書ごとの要求に付ける。', async () => {
      saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
      await renderList([item('mine12345678'), item('b')]);
      await toggle('mine12345678');
      await toggle('b');
      await act(async () => buttonByText('削除', bar())!.click());
      await act(async () => buttonByText('2 件を削除する', dialog())!.click());

      const headersOf = (id: string) =>
        (requests.find((r) => r.url.includes(id))?.init?.headers ??
          {}) as Record<string, string>;
      expect(headersOf('mine12345678').Authorization).toBe(
        `Bearer ${EDIT_TOKEN}`,
      );
      expect(headersOf('/b').Authorization).toBeUndefined();
    });
  });

  describe('延長', () => {
    it('選んだ文書すべてを、同じ期間で延長する。', async () => {
      await renderList([item('a'), item('b')]);
      await toggle('a');
      await toggle('b');

      await act(async () => buttonByText('延長', bar())!.click());
      expect(dialog().textContent).toContain('2 件の文書の期限を延長');
      await act(async () => buttonByText('2 件を延長する', dialog())!.click());

      expect(requestedIds().sort()).toEqual(['a', 'b']);
      for (const request of requests) {
        expect(request.url).toMatch(/\/renew$/);
        // 無期限の文書を含むため、期限を縮めない「無期限」が既定になる。
        expect(request.init?.body).toBe(
          JSON.stringify({ expiration: 'never' }),
        );
      }
      expectRefreshed();
    });

    it('公開一覧では、所有者がいると分からないため「無期限」を選べない。', async () => {
      window.history.replaceState(null, '', '/documents');
      saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
      await renderList([item('mine12345678')], null);
      await toggle('mine12345678');
      await act(async () => buttonByText('延長', bar())!.click());

      expect(dialog().querySelector('input[value="never"]')).toBeNull();
      // 無期限の文書を縮めないため、選べる最も長い 30 日間が既定になる。
      expect(
        dialog().querySelector<HTMLInputElement>('input[value="30days"]')!
          .checked,
      ).toBe(true);
    });

    it('選んだ期間で有効期限が短くなる文書があれば、件数を警告する。', async () => {
      const farFuture = new Date(Date.now() + 25 * 86_400_000).toISOString();
      await renderList([item('a', { expiresAt: farFuture }), item('b')]);
      await toggle('a');
      await toggle('b');
      await act(async () => buttonByText('延長', bar())!.click());

      const sevenDays = dialog().querySelector<HTMLInputElement>(
        'input[value="7days"]',
      )!;
      await act(async () => sevenDays.click());

      expect(dialog().querySelector('[role="status"]')?.textContent).toContain(
        '2 件は、今の有効期限より短くなります',
      );
    });
  });

  describe('整理', () => {
    /** 入力欄に文字を入れる。 */
    const typeInto = async (input: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!;
      await act(async () => {
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    it('何も変えていない間は、保存できない。', async () => {
      await renderList([item('a'), item('b')]);
      await toggle('a');
      await act(async () => buttonByText('整理', bar())!.click());

      expect(dialog().textContent).toContain('1 件の文書を整理');
      expect(dialog().textContent).toContain('変更はありません。');
      expect(buttonByText('保存', dialog())!.disabled).toBe(true);
    });

    it('付けるタグと外すタグを、文書ごとの今のタグに合わせて送る。', async () => {
      await renderList([
        item('a', { tags: ['メモ', '保留'] }),
        item('b', { tags: ['保留'] }),
        item('c', { tags: ['設計'] }),
      ]);
      await act(async () => buttonByText('このページをすべて選択')!.click());
      await act(async () => buttonByText('整理', bar())!.click());
      await typeInto(
        dialog().querySelector<HTMLInputElement>('#destination-tags-input')!,
        '運用',
      );
      await typeInto(
        dialog().querySelector<HTMLInputElement>('#bulk-remove-tags-input')!,
        '保留',
      );
      await act(async () => buttonByText('保存', dialog())!.click());

      const bodyOf = (id: string) =>
        JSON.parse(
          requests.find((r) => r.url.includes(`/${id}/`))!.init!.body as string,
        );
      expect(requests.every((r) => r.init?.method === 'PATCH')).toBe(true);
      expect(bodyOf('a')).toEqual({ tags: ['メモ', '運用'] });
      expect(bodyOf('b')).toEqual({ tags: ['運用'] });
      expect(bodyOf('c')).toEqual({ tags: ['設計', '運用'] });
      expectRefreshed();
    });

    it('外すタグの入力欄に、選んだ文書に付いているタグを、通信せずに候補として出す。', async () => {
      await renderList([
        item('a', { tags: ['保留', '保管庫'] }),
        item('b', { tags: ['保留'] }),
        item('c', { tags: ['保存版'] }),
      ]);
      await toggle('a');
      await toggle('b');
      await act(async () => buttonByText('整理', bar())!.click());
      const requestCountBefore = requests.length;
      await typeInto(
        dialog().querySelector<HTMLInputElement>('#bulk-remove-tags-input')!,
        '保',
      );

      const options = Array.from(
        dialog().querySelectorAll('[role="option"]'),
      ).map((option) => option.textContent);
      // 選んでいない文書 (c) のタグは出さない。付いている文書の多い順に並ぶ。
      expect(options).toEqual(['保留', '保管庫']);
      expect(requests.length).toBe(requestCountBefore);
    });

    it('フォルダから外すと、所属している文書にだけ要求を送る。', async () => {
      const folder = { id: 'folder-1', slug: 'f1', title: 'フォルダ 1' };
      await renderList([item('a', { folder }), item('b', { folder: null })]);
      await act(async () => buttonByText('このページをすべて選択')!.click());
      await act(async () => buttonByText('整理', bar())!.click());
      const select = dialog().querySelector<HTMLSelectElement>(
        '#destination-folder-select',
      )!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLSelectElement.prototype,
          'value',
        )!.set!;
        setter.call(select, '');
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => buttonByText('保存', dialog())!.click());

      expect(requestedIds()).toEqual(['a']);
      expect(JSON.parse(requests[0].init!.body as string)).toEqual({
        folderId: null,
      });
    });

    it('外すタグは、1 文書の上限を超える件数でも入力できる。', async () => {
      await renderList([item('a')]);
      await toggle('a');
      await act(async () => buttonByText('整理', bar())!.click());
      await typeInto(
        dialog().querySelector<HTMLInputElement>('#bulk-remove-tags-input')!,
        Array.from({ length: 31 }, (_, index) => `t${index}`).join(' '),
      );

      expect(dialog().textContent).not.toContain('件までです');
      expect(buttonByText('保存', dialog())!.disabled).toBe(false);
    });

    it('付けるタグと外すタグに同じタグがあれば、保存できない。', async () => {
      await renderList([item('a')]);
      await toggle('a');
      await act(async () => buttonByText('整理', bar())!.click());
      await typeInto(
        dialog().querySelector<HTMLInputElement>('#destination-tags-input')!,
        '運用',
      );
      await typeInto(
        dialog().querySelector<HTMLInputElement>('#bulk-remove-tags-input')!,
        '運用',
      );

      expect(dialog().textContent).toContain('同じタグがあります');
      expect(buttonByText('保存', dialog())!.disabled).toBe(true);
    });

    it('今のタグが分からない文書は、タグを触る場合に限り失敗として示し、ほかの文書は進める。', async () => {
      await renderList([item('a', { tags: undefined }), item('b')]);
      await act(async () => buttonByText('このページをすべて選択')!.click());
      await act(async () => buttonByText('整理', bar())!.click());
      await typeInto(
        dialog().querySelector<HTMLInputElement>('#destination-tags-input')!,
        '運用',
      );
      await act(async () => buttonByText('保存', dialog())!.click());

      expect(requestedIds()).toEqual(['b']);
      const alert = dialog().querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('「文書 a」');
      expect(alert?.textContent).toContain('タグが分からない');
      expect(reload).not.toHaveBeenCalled();
    });
  });

  describe('ダウンロード', () => {
    it('選んだ文書を zip にまとめて保存する。', async () => {
      const blob = new Blob(['zip']);
      vi.mocked(downloadDocumentsArchive).mockResolvedValue({
        archive: {
          blob,
          fileName: 'patto-md-documents.zip',
          documentCount: 2,
          failedAssetCount: 0,
        },
        failures: [],
      });
      await renderList([item('a'), item('b'), item('c')]);
      await toggle('a');
      await toggle('b');

      await act(async () => buttonByText('ダウンロード (zip)', bar())!.click());

      expect(
        vi.mocked(downloadDocumentsArchive).mock.calls[0][0].map((d) => d.id),
      ).toEqual(['a', 'b']);
      expect(saveBlob).toHaveBeenCalledWith(blob, 'patto-md-documents.zip');
      expect(container.querySelector('[role="alert"]')).toBeNull();
    });

    it('取得できない文書があれば、案内を出す。1 件も取得できなければ保存しない。', async () => {
      vi.mocked(downloadDocumentsArchive).mockResolvedValue({
        archive: null,
        failures: [{ title: '文書 a', error: '通信に失敗。' }],
      });
      await renderList([item('a')]);
      await toggle('a');

      await act(async () => buttonByText('ダウンロード (zip)', bar())!.click());

      expect(saveBlob).not.toHaveBeenCalled();
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        '1 件とも取得できなかった',
      );

      for (const name of [
        'max-sm:min-h-11',
        'max-sm:min-w-11',
        'pointer-coarse:min-h-11',
        'pointer-coarse:min-w-11',
      ]) {
        expect(
          container
            .querySelector<HTMLButtonElement>(
              'button[aria-label="案内を閉じる"]',
            )!
            .classList.contains(name),
        ).toBe(true);
      }
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>(
            'button[aria-label="案内を閉じる"]',
          )!
          .click(),
      );
      expect(container.querySelector('[role="alert"]')).toBeNull();
    });
  });
});
