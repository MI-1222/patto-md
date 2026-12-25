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
import { getMyDocumentIds } from '../../../lib/storage/myDocuments';
import {
  getDocumentTokens,
  saveDocumentTokens,
} from '../../../lib/storage/tokens';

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
/** 修正用トークンの例。 */
const MODIFY_TOKEN = `pt_mod_${'y'.repeat(43)}`;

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
    tags: [],
    ...overrides,
  } as DocumentListItem;
}

describe('文書の一覧からの延長と削除 (`DocumentListContainer`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** 再公開と削除の要求。 */
  let requests: { url: string; init?: RequestInit }[];
  /** 再公開と削除の要求の応答の状態コード。 */
  let adminStatus: number;
  /** 描画の後に、一覧を取り直した要求の URL。 */
  let listLoads: string[];

  beforeEach(() => {
    clearTagCandidates();
    requests = [];
    listLoads = [];
    adminStatus = 200;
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

  /** 一覧を描画する。再公開と削除の要求は `requests` に記録して、成功を返す。 */
  async function renderList(
    items: DocumentListItem[],
    user: AuthUser | null = USER,
    page = 1,
    hasNext = false,
  ) {
    const data: DocumentListResponse = {
      items,
      page,
      limit: 12,
      hasNext,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).endsWith('/renew') || init?.method === 'DELETE') {
          requests.push({ url: String(url), init });
          return adminStatus === 200
            ? new Response(JSON.stringify({ ok: true }), { status: 200 })
            : Response.json(
                { error: { message: '操作を受け付けられませんでした。' } },
                { status: adminStatus },
              );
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
  const modalButton = (label: string) =>
    Array.from(container.querySelectorAll('[role="dialog"] button')).find(
      (button) => button.textContent === label,
    ) as HTMLButtonElement;

  it('編集用トークンを持つ文書だけに、「延長」と「削除」を出す。', async () => {
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    await renderList([item('mine12345678'), item('other1234567')]);

    expect(await rowItems('延長')).toHaveLength(1);
    expect(await rowItems('削除')).toHaveLength(1);
    expect(
      (await rowItems('延長'))[0].closest('article')?.textContent,
    ).toContain('文書 mine12345678');
  });

  it('共同編集のトークンだけの文書と、未ログインのトークンの無い文書には出さない。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    saveDocumentTokens('mine12345678', { modifyToken: MODIFY_TOKEN });
    await renderList([item('mine12345678')], null);

    // 一覧の取得に失敗して空になったのではなく、行は描画されている。
    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(await rowItems('延長')).toHaveLength(0);
    expect(await rowItems('削除')).toHaveLength(0);
  });

  it('ログイン中の自分の文書の一覧では、タグが分からない文書にも出す。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a'), item('b', { tags: undefined })]);

    expect(await rowItems('延長')).toHaveLength(2);
    expect(await rowItems('削除')).toHaveLength(2);
  });

  it('「延長」を押すと、その文書の延長のモーダルを開き、確定すると延長して一覧を取り直す。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    await renderList([item('a'), item('b')]);

    await clickRowItem('延長', 1);
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
      '「文書 b」の期限を延長',
    );
    await act(async () => modalButton('延長する').click());

    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe('http://localhost:8787/api/documents/b/renew');
    // 無期限の文書は、期限を縮めないよう、既定の選択が「無期限」になる。
    expect(requests[0].init?.body).toBe(
      JSON.stringify({ expiration: 'never' }),
    );
    expect(reload).not.toHaveBeenCalled();
    expect(listLoads).toHaveLength(1);
  });

  it('「削除」を押すと、確認のモーダルを開き、確定すると削除して一覧を取り直す。', async () => {
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    await renderList([item('mine12345678')]);

    await clickRowItem('削除', 0);
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain(
      '「文書 mine12345678」を削除',
    );
    expect(requests).toHaveLength(0);
    await act(async () => modalButton('削除する').click());

    expect(requests).toHaveLength(1);
    expect(requests[0].init?.method).toBe('DELETE');
    expect(
      (requests[0].init?.headers as Record<string, string>).Authorization,
    ).toBe(`Bearer ${EDIT_TOKEN}`);
    expect(reload).not.toHaveBeenCalled();
    expect(listLoads).toHaveLength(1);
  });

  /** 完了の表示の文言。表示が無ければ `null`。 */
  const completionNotice = () =>
    container.querySelector('[data-testid="completion-notice"]')?.textContent ??
    null;

  it('延長の後も、検索語と選択を保ち、完了を表示して読み上げる。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a'), item('b')]);
    const search = container.querySelector<HTMLInputElement>(
      'input[placeholder="このページ内を絞り込み..."]',
    )!;
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!;
    await act(async () => {
      setter.call(search, '文書 a');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelectorAll('article')).toHaveLength(1);
    const checkbox = () =>
      container.querySelector<HTMLInputElement>(
        'article input[type="checkbox"]',
      )!;
    await act(async () => checkbox().click());

    await clickRowItem('延長', 0);
    await act(async () => modalButton('延長する').click());

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(search.value).toBe('文書 a');
    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(checkbox().checked).toBe(true);
    expect(completionNotice()).toContain('「文書 a」を延長しました。');
    expect(
      container.querySelector('[data-testid="row-action-status"]')?.textContent,
    ).toBe('「文書 a」を延長しました。');

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          'button[aria-label="操作の結果を閉じる"]',
        )!
        .click();
    });
    expect(completionNotice()).toBeNull();
  });

  it('削除の後は、完了を表示する。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a')]);

    await clickRowItem('削除', 0);
    await act(async () => modalButton('削除する').click());

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(completionNotice()).toContain('「文書 a」を削除しました。');
  });

  /**
   * 描画の後の通信を差し替える。一覧の取得は `items` を返し、指定の `RequestInit` を記録する。
   *
   * @param items - 取り直しで返す文書。
   * @param onDelete - 削除の要求の応答を返す関数。省略すると成功を返す。
   * @returns 一覧の取得に渡した `RequestInit` の記録。
   */
  function stubAfterRender(
    items: DocumentListItem[],
    onDelete: () => Promise<Response> = async () => Response.json({ ok: true }),
  ) {
    const inits: (RequestInit | undefined)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'DELETE') return onDelete();
        inits.push(init);
        return Response.json({ items, page: 1, limit: 12, hasNext: false });
      }),
    );
    return inits;
  }

  it('取り直しは、ブラウザの保存した応答を使わず、削除した文書を一覧と選択から外す。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a'), item('b')]);
    const checkboxes = () =>
      Array.from(
        container.querySelectorAll<HTMLInputElement>(
          'article input[type="checkbox"]',
        ),
      );
    await act(async () => checkboxes()[0].click());
    await act(async () => checkboxes()[1].click());
    const inits = stubAfterRender([item('b')]);

    await clickRowItem('削除', 0);
    await act(async () => modalButton('削除する').click());

    expect(inits.length).toBeGreaterThan(0);
    expect(inits[0]?.cache).toBe('no-cache');
    expect(container.querySelectorAll('article')).toHaveLength(1);
    expect(checkboxes().map((box) => box.checked)).toEqual([true]);
  });

  /** 描画の後の通信を、変更は成功、一覧の取得は失敗にする。 */
  function stubListFailure() {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        String(url).endsWith('/renew') || init?.method === 'DELETE'
          ? Response.json({ ok: true })
          : Response.json({ error: { message: '取得失敗' } }, { status: 500 }),
      ),
    );
  }

  it.each([
    ['延長', '延長する'],
    ['削除', '削除する'],
  ])(
    '%sの後の取り直しに失敗した場合は、変更前の行も「文書が無い」という表示も出さない。',
    async (menuLabel, confirmLabel) => {
      window.history.replaceState(null, '', '/documents?mine=1');
      await renderList([item('a'), item('b')]);
      stubListFailure();

      await clickRowItem(menuLabel, 0);
      await act(async () => modalButton(confirmLabel).click());

      expect(container.textContent).toContain('取得失敗');
      expect(container.querySelectorAll('article')).toHaveLength(0);
      expect(container.textContent).not.toContain('文書はありません');
      expect(completionNotice()).toContain(`${menuLabel}しました。`);
    },
  );

  it('公開一覧の取り直しも、ブラウザの保存した応答を使わない。', async () => {
    window.history.replaceState(null, '', '/documents');
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    await renderList([item('mine12345678')]);
    const inits = stubAfterRender([]);

    await clickRowItem('削除', 0);
    await act(async () => modalButton('削除する').click());

    expect(inits[0]?.cache).toBe('no-cache');
  });

  it('戻し先のページがある削除でも、完了を待つ間に移ったページを保つ。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1&page=3');
    await renderList([item('last')], USER, 3);
    let finishDelete: () => void = () => {};
    stubAfterRender(
      [item('a')],
      () =>
        new Promise<Response>((resolve) => {
          finishDelete = () => resolve(Response.json({ ok: true }));
        }),
    );
    await clickRowItem('削除', 0);
    await act(async () => modalButton('削除する').click());

    await act(async () => {
      window.history.replaceState(null, '', '/documents?mine=1');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await act(async () => finishDelete());

    // 削除が完了していることを確かめる。完了しなければ、ページの確認は何も検査しない。
    expect(completionNotice()).toContain('「文書 last」を削除しました。');
    expect(new URLSearchParams(window.location.search).get('page')).toBeNull();
  });

  describe('削除でページが空になるとき', () => {
    /** 現在の URL の `page` の値。1 ページ目では指定しない。 */
    const currentPageParam = () =>
      new URLSearchParams(window.location.search).get('page');

    it('2 ページ目の最後の 1 件を削除したら、1 ページ前の URL にして取り直す。', async () => {
      window.history.replaceState(null, '', '/documents?mine=1&page=2');
      const reload = vi
        .spyOn(window.location, 'reload')
        .mockImplementation(() => {});
      await renderList([item('last')], USER, 2);

      await clickRowItem('削除', 0);
      await act(async () => modalButton('削除する').click());

      expect(reload).not.toHaveBeenCalled();
      expect(listLoads).toHaveLength(1);
      expect(listLoads[0]).toContain('page=1&');
      expect(currentPageParam()).toBeNull();
      expect(new URLSearchParams(window.location.search).get('mine')).toBe('1');
    });

    it('3 ページ目の最後の 1 件なら、2 ページ目にする。', async () => {
      window.history.replaceState(null, '', '/documents?mine=1&page=3');
      vi.spyOn(window.location, 'reload').mockImplementation(() => {});
      await renderList([item('last')], USER, 3);

      await clickRowItem('削除', 0);
      await act(async () => modalButton('削除する').click());

      expect(currentPageParam()).toBe('2');
    });

    it('同じページに他の文書が残るなら、ページを変えない。', async () => {
      window.history.replaceState(null, '', '/documents?mine=1&page=2');
      vi.spyOn(window.location, 'reload').mockImplementation(() => {});
      await renderList([item('a'), item('b')], USER, 2);

      await clickRowItem('削除', 0);
      await act(async () => modalButton('削除する').click());

      expect(currentPageParam()).toBe('2');
    });

    it('次のページがあるときは、ページ内の文書をすべて削除しても、ページを変えない。', async () => {
      window.history.replaceState(null, '', '/documents?mine=1&page=2');
      vi.spyOn(window.location, 'reload').mockImplementation(() => {});
      await renderList([item('last')], USER, 2, true);

      await clickRowItem('削除', 0);
      await act(async () => modalButton('削除する').click());

      expect(currentPageParam()).toBe('2');
    });

    it('1 ページ目の最後の 1 件では、ページを変えない。', async () => {
      window.history.replaceState(null, '', '/documents?mine=1');
      vi.spyOn(window.location, 'reload').mockImplementation(() => {});
      await renderList([item('last')]);

      await clickRowItem('削除', 0);
      await act(async () => modalButton('削除する').click());

      expect(currentPageParam()).toBeNull();
    });

    it('削除に失敗したら、ページを変えない。', async () => {
      window.history.replaceState(null, '', '/documents?mine=1&page=2');
      const reload = vi
        .spyOn(window.location, 'reload')
        .mockImplementation(() => {});
      adminStatus = 500;
      await renderList([item('last')], USER, 2);

      await clickRowItem('削除', 0);
      await act(async () => modalButton('削除する').click());

      expect(reload).not.toHaveBeenCalled();
      expect(currentPageParam()).toBe('2');
    });
  });

  it('モーダルを開いている間は、一覧の文書を不活性にし、閉じたら戻す。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a')]);
    await clickRowItem('削除', 0);

    const article = container.querySelector('article')!;
    expect(article.closest('[inert]')).not.toBeNull();
    expect(
      container.querySelector('[role="dialog"]')!.closest('[inert]'),
    ).toBeNull();

    await act(async () => modalButton('キャンセル').click());

    expect(container.querySelector('[inert]')).toBeNull();
  });

  it('削除の確認を取り消すと、削除せずに閉じる。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a')]);
    await clickRowItem('削除', 0);

    await act(async () => modalButton('キャンセル').click());

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('延長の確認を取り消すと、延長せずに閉じる。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a')]);
    await clickRowItem('延長', 0);

    await act(async () => modalButton('キャンセル').click());

    expect(container.querySelector('[role="dialog"]')).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('延長の初期の選択は、その文書の今の有効期限を縮めない期間にする。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    const inDays = (days: number) =>
      new Date(Date.now() + days * 86400000).toISOString();
    await renderList([
      item('a', { expiresAt: inDays(20) }),
      item('b', { expiresAt: inDays(2) }),
    ]);

    await clickRowItem('延長', 0);
    expect(
      container.querySelector<HTMLInputElement>('input[value="30days"]')
        ?.checked,
    ).toBe(true);
    await act(async () => modalButton('キャンセル').click());

    await clickRowItem('延長', 1);
    expect(
      container.querySelector<HTMLInputElement>('input[value="7days"]')
        ?.checked,
    ).toBe(true);
  });

  it('トークンだけで開く一覧の期限の無い文書では、選べる最も長い 30 日間を既定にする。', async () => {
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    await renderList([item('mine12345678')]);

    await clickRowItem('延長', 0);

    expect(
      container.querySelector<HTMLInputElement>('input[value="30days"]')
        ?.checked,
    ).toBe(true);
  });

  it('延長に失敗したら、モーダルを残して理由を示し、再読み込みしない。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    adminStatus = 403;
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    await renderList([item('a')]);
    await clickRowItem('延長', 0);

    await act(async () => modalButton('延長する').click());

    expect(
      container.querySelector('[role="dialog"] [role="alert"]')?.textContent,
    ).toBe('操作を受け付けられませんでした。');
    expect(reload).not.toHaveBeenCalled();
    expect(listLoads).toHaveLength(0);
  });

  it('削除に失敗したら、モーダルを残して理由を示し、再読み込みもトークンの消去もしない。', async () => {
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    adminStatus = 403;
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    await renderList([item('mine12345678')]);
    await clickRowItem('削除', 0);

    await act(async () => modalButton('削除する').click());

    expect(
      container.querySelector('[role="dialog"] [role="alert"]')?.textContent,
    ).toBe('操作を受け付けられませんでした。');
    expect(reload).not.toHaveBeenCalled();
    expect(listLoads).toHaveLength(0);
    expect(getDocumentTokens('mine12345678')).not.toBeNull();
    expect(getMyDocumentIds()).toContain('mine12345678');
  });

  it('ログイン中の自分の文書の一覧の延長では「無期限」を選べる。トークンだけで開く一覧では選べない。', async () => {
    window.history.replaceState(null, '', '/documents?mine=1');
    await renderList([item('a')]);
    await clickRowItem('延長', 0);
    expect(container.querySelector('input[value="never"]')).not.toBeNull();
    await act(async () => modalButton('キャンセル').click());
    await act(async () => root.render(<div />));

    window.history.replaceState(null, '', '/documents');
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    await renderList([item('mine12345678')]);
    await clickRowItem('延長', 0);
    expect(container.querySelector('input[value="never"]')).toBeNull();
  });

  it('削除できたら、この端末のトークンと文書の記録を消す。', async () => {
    saveDocumentTokens('mine12345678', { editToken: EDIT_TOKEN });
    vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    await renderList([item('mine12345678')]);
    await clickRowItem('削除', 0);

    expect(getMyDocumentIds()).toContain('mine12345678');

    await act(async () => modalButton('削除する').click());

    expect(getDocumentTokens('mine12345678')).toBeNull();
    expect(getMyDocumentIds()).not.toContain('mine12345678');
  });
});
