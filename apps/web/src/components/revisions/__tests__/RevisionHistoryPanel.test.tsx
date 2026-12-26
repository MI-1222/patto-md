// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ApiError } from '../../../lib/api/client';
import { RevisionHistoryPanel } from '../RevisionHistoryPanel';

const fetchRevisionList = vi.fn();
const fetchRevision = vi.fn();
const fetchDocument = vi.fn();

vi.mock('../../../lib/api/revisions', () => ({
  fetchRevisionList: (...args: unknown[]) => fetchRevisionList(...args),
  fetchRevision: (...args: unknown[]) => fetchRevision(...args),
}));
vi.mock('../../../lib/api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/api/client')>()),
  fetchDocument: (...args: unknown[]) => fetchDocument(...args),
  getApiBaseUrl: () => 'https://api.example.test',
}));

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const item = (revisionNumber: number, createdVia: 'api' | 'mcp' = 'api') => ({
  revisionNumber,
  title: `題名 ${revisionNumber}`,
  createdAt: '2026-12-15T00:00:00.000Z',
  createdByKind: 'user' as const,
  createdVia,
});

describe('RevisionHistoryPanel 履歴のパネル', () => {
  let container: HTMLDivElement;
  let root: Root;
  const onRequestEnable = vi.fn();

  beforeEach(() => {
    // 単語単位の差分は、行が画面の近くに入った時点で求める。ここでは、すべての行がすぐに入ったことにする。
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly callback: IntersectionObserverCallback) {}
        observe(target: Element) {
          queueMicrotask(() =>
            this.callback(
              [{ target, isIntersecting: true } as IntersectionObserverEntry],
              this as unknown as IntersectionObserver,
            ),
          );
        }
        unobserve() {}
        disconnect() {}
      },
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchRevisionList.mockReset();
    fetchRevision.mockReset();
    fetchDocument.mockReset();
    onRequestEnable.mockReset();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  /** 非同期の取得と、差分の計算 (Worker が無い環境ではタイマー) が落ち着くまで待つ。 */
  const flush = async () => {
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };

  /** パネルを描画し、非同期の取得が落ち着くまで待つ。 */
  const render = async (canEdit = false) => {
    await act(async () => {
      root.render(
        <RevisionHistoryPanel
          documentId="doc123456789"
          canEdit={canEdit}
          onRequestEnable={onRequestEnable}
        />,
      );
    });
    await flush();
  };

  /** 一覧の行のボタンを、版の番号で取得する。 */
  const rowOf = (revisionNumber: number) =>
    [...container.querySelectorAll('li button')].find((button) =>
      button.textContent?.includes(`版 ${revisionNumber}`),
    ) as HTMLButtonElement;

  /** 一覧の行を押して、比較元を切り替える。 */
  const selectBase = async (revisionNumber: number) => {
    await act(async () => {
      rowOf(revisionNumber).click();
    });
    await flush();
  };

  /** 画面の幅の判定を差し替える。 */
  const stubMatchMedia = (matches: boolean) =>
    vi.stubGlobal('matchMedia', () => ({
      matches,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

  it('履歴を開くと、一覧を 1 回取得し、最新の履歴と現在の版の本文を取得して差分を表示することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({
      enabled: true,
      items: [item(2), item(1, 'mcp')],
    });
    fetchRevision.mockResolvedValue({ ...item(2), content: '旧\n共通\n' });
    fetchDocument.mockResolvedValue({ document: { content: '新\n共通\n' } });

    await render();

    expect(fetchRevisionList).toHaveBeenCalledTimes(1);
    expect(fetchRevision).toHaveBeenCalledTimes(1);
    expect(fetchRevision).toHaveBeenCalledWith('doc123456789', 2);
    expect(fetchDocument).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('+1');
    expect(container.textContent).toContain('−1');
    expect(container.querySelector('ins, del')).not.toBeNull();
  });

  it('比較元に別の版を選ぶと、その版の本文だけを取得し直すことに成功。', async () => {
    fetchRevisionList.mockResolvedValue({
      enabled: true,
      items: [item(2), item(1)],
    });
    fetchRevision.mockImplementation(async (_id: string, n: number) => ({
      ...item(n),
      content: `版 ${n}\n`,
    }));
    fetchDocument.mockResolvedValue({ document: { content: '現在\n' } });
    await render();

    await selectBase(1);

    expect(fetchRevision.mock.calls.map((call) => call[1])).toEqual([2, 1]);
    expect(fetchDocument).toHaveBeenCalledTimes(1);
  });

  it('取得を待たずに比較元を素早く切り替えても、取得済みの本文を捨てず、再取得しないことに成功。', async () => {
    fetchRevisionList.mockResolvedValue({
      enabled: true,
      items: [item(2), item(1)],
    });
    let resolveFirst: (value: unknown) => void = () => {};
    fetchRevision.mockImplementation((_id: string, n: number) =>
      n === 1
        ? new Promise((resolve) => {
            resolveFirst = resolve;
          })
        : Promise.resolve({ ...item(n), content: `版 ${n}\n` }),
    );
    fetchDocument.mockResolvedValue({ document: { content: '現在\n' } });
    await render();

    await selectBase(1);
    await selectBase(2);
    await act(async () => {
      resolveFirst({ ...item(1), content: '版 1\n' });
    });
    await flush();
    await selectBase(1);

    expect(fetchRevision.mock.calls.map((call) => call[1])).toEqual([2, 1]);
    expect(container.textContent).toContain('+1');
  });

  it('比較先に別の版を選ぶと、その版との差分を表示することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({
      enabled: true,
      items: [item(2), item(1)],
    });
    fetchRevision.mockImplementation(async (_id: string, n: number) => ({
      ...item(n),
      content: `版 ${n}\n`,
    }));
    fetchDocument.mockResolvedValue({ document: { content: '現在\n' } });
    await render();

    const select = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select.value = '1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();

    expect(fetchRevision.mock.calls.map((call) => call[1])).toEqual([2, 1]);
    expect(container.textContent).toContain('+1');
  });

  it('比較元と比較先が、本文の同じ別の版の場合は、差分が無い旨を表示することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    fetchRevision.mockResolvedValue({ ...item(1), content: '同じ\n' });
    fetchDocument.mockResolvedValue({ document: { content: '同じ\n' } });

    await render();

    expect(container.textContent).toContain('2 つの版に、差分はありません。');
  });

  it('同じ版を比較元と比較先に選んだ場合は、その旨を表示することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    fetchRevision.mockResolvedValue({ ...item(1), content: '版 1\n' });
    fetchDocument.mockResolvedValue({ document: { content: '現在\n' } });
    await render();

    const select = container.querySelector('select') as HTMLSelectElement;
    await act(async () => {
      select.value = '1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush();

    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      '同じ版を選んでいます。',
    );
  });

  it('履歴を保存していない文書で、編集の権限があれば有効にする導線を出し、無ければ出さないことに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: false, items: [] });

    await render(true);
    const button = [...container.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('履歴の保存を有効にする'),
    );
    expect(button).toBeDefined();
    await act(async () => {
      button?.click();
    });
    expect(onRequestEnable).toHaveBeenCalledTimes(1);

    await render(false);
    expect(container.textContent).toContain('履歴を保存していません');
    expect(container.querySelector('button')).toBeNull();
  });

  it('履歴を保存していて、まだ更新されていない文書の案内を表示することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [] });

    await render();

    expect(container.textContent).toContain('まだ更新されていません');
    expect(fetchRevision).not.toHaveBeenCalled();
  });

  it('一覧の取得に失敗した場合は、理由と再試行を表示し、再試行で取得し直すことに成功。', async () => {
    fetchRevisionList.mockRejectedValueOnce(
      new ApiError('履歴を読み込めませんでした。', 500),
    );
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [] });

    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '履歴を読み込めませんでした。',
    );

    const retry = [...container.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('再試行'),
    );
    await act(async () => {
      retry?.click();
    });
    await flush();

    expect(fetchRevisionList).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('まだ更新されていません');
  });

  it('版の本文が見つからない場合は、どの版かが分かる理由を表示することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    fetchRevision.mockRejectedValue(
      new ApiError('リビジョンが見つかりません。', 404),
    );
    fetchDocument.mockResolvedValue({ document: { content: '現在\n' } });

    await render();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '版 1 の本文が見つかりません。',
    );
  });

  it('版の本文の取得に失敗した場合は、失敗した版と、サーバーが示した理由を表示することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    fetchRevision.mockRejectedValue(
      new ApiError('サーバーでエラーが発生しました。', 500),
    );
    fetchDocument.mockResolvedValue({ document: { content: '現在\n' } });

    await render();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '版 1 の本文の取得に失敗しました。サーバーでエラーが発生しました。',
    );
  });

  it('現在の版の本文の取得に失敗した場合は、現在の版だと分かる理由を表示することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    fetchRevision.mockResolvedValue({ ...item(1), content: '旧\n' });
    fetchDocument.mockRejectedValue(new Error(''));

    await render();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      '現在の版の本文の取得に失敗しました。',
    );
  });

  it('本文の取得に失敗した後、取得済みの版の選択に戻すと、エラーが消えて差分を表示することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({
      enabled: true,
      items: [item(2), item(1)],
    });
    fetchRevision.mockImplementation(async (_id: string, n: number) => {
      if (n === 1) throw new ApiError('サーバーでエラーが発生しました。', 500);
      return { ...item(n), content: `版 ${n}\n` };
    });
    fetchDocument.mockResolvedValue({ document: { content: '現在\n' } });
    await render();

    await selectBase(1);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    await selectBase(2);

    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain('+1');
  });

  it('本文の取得の再試行で、失敗した版だけを取得し直すことに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    fetchRevision.mockRejectedValueOnce(
      new ApiError('サーバーでエラーが発生しました。', 500),
    );
    fetchRevision.mockResolvedValue({ ...item(1), content: '旧\n' });
    fetchDocument.mockResolvedValue({ document: { content: '新\n' } });
    await render();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    const retry = [...container.querySelectorAll('button')].find((el) =>
      el.textContent?.includes('再試行'),
    );
    await act(async () => {
      retry?.click();
    });
    await flush();

    expect(fetchRevision).toHaveBeenCalledTimes(2);
    expect(fetchDocument).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).toContain('+1');
  });

  /** 「再試行」にフォーカスを置いて押す。 */
  const pressRetry = async () => {
    const retry = [...container.querySelectorAll('button')].find(
      (el) => el.textContent === '再試行',
    )!;
    retry.focus();
    await act(async () => retry.click());
    await flush();
  };

  it.each(['一覧', '本文'])(
    '%sの取得の再試行の後は、失敗なら「再試行」、成功なら版の一覧へフォーカスを移すことに成功。',
    async (kind) => {
      const failing = kind === '一覧' ? fetchRevisionList : fetchRevision;
      fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
      fetchRevision.mockResolvedValue({ ...item(1), content: '旧\n' });
      fetchDocument.mockResolvedValue({ document: { content: '新\n' } });
      failing
        .mockRejectedValueOnce(new ApiError('失敗。', 500))
        .mockRejectedValueOnce(new ApiError('失敗。', 500));
      await render();
      expect(document.activeElement).toBe(document.body);

      await pressRetry();
      expect(document.activeElement?.textContent).toBe('再試行');

      await pressRetry();
      expect(document.activeElement).toBe(
        container.querySelector('ul[aria-label="比較元の版"]'),
      );
    },
  );

  it('2 つの本文の再試行で、先に 1 つが成功し、後から 1 つが失敗した場合も、「再試行」へフォーカスを移すことに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    let rejectDocument: (error: Error) => void = () => {};
    fetchRevision
      .mockRejectedValueOnce(new ApiError('失敗。', 500))
      .mockResolvedValue({ ...item(1), content: '旧\n' });
    fetchDocument
      .mockRejectedValueOnce(new ApiError('失敗。', 500))
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          rejectDocument = reject;
        }),
      );
    await render();

    await pressRetry();
    expect(document.activeElement).toBe(document.body);

    await act(async () => rejectDocument(new ApiError('失敗。', 500)));
    await flush();
    expect(document.activeElement?.textContent).toBe('再試行');
  });

  it('差分が大きすぎる場合 (Worker の無い環境の、メインスレッドの上限) は、表示を諦める旨を表示することに成功。', async () => {
    const lines = (prefix: string) =>
      Array.from({ length: 3001 }, (_, i) => `${prefix}${i}`).join('\n');
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    fetchRevision.mockResolvedValue({ ...item(1), content: lines('o') });
    fetchDocument.mockResolvedValue({ document: { content: lines('n') } });

    await render();

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      '大きすぎ',
    );
  });

  it('幅が広い場合は、2 列に切り替えられることに成功。', async () => {
    stubMatchMedia(true);
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    fetchRevision.mockResolvedValue({ ...item(1), content: '旧\n' });
    fetchDocument.mockResolvedValue({ document: { content: '新\n' } });
    await render();

    const split = [...container.querySelectorAll('button')].find(
      (el) => el.textContent === '2 列',
    ) as HTMLButtonElement;
    expect(split.disabled).toBe(false);
    expect(split.hasAttribute('aria-describedby')).toBe(false);
    await act(async () => {
      split.click();
    });

    expect(
      container
        .querySelector('[data-diff-mode]')
        ?.getAttribute('data-diff-mode'),
    ).toBe('split');
  });

  it('幅が狭い場合と、幅を調べられない場合は、2 列を選べず 1 列に固定することに成功。', async () => {
    fetchRevisionList.mockResolvedValue({ enabled: true, items: [item(1)] });
    fetchRevision.mockResolvedValue({ ...item(1), content: '旧\n' });
    fetchDocument.mockResolvedValue({ document: { content: '新\n' } });

    stubMatchMedia(false);
    await render();
    const split = () =>
      [...container.querySelectorAll('button')].find(
        (el) => el.textContent === '2 列',
      ) as HTMLButtonElement;
    expect(split().disabled).toBe(true);
    // マウスを重ねなくても、選べない理由を読めるようにする。
    const reason = document.getElementById(
      split().getAttribute('aria-describedby') ?? '',
    );
    expect(reason?.textContent).toBe('画面の幅が狭いため、2 列は選べません。');
    expect(
      container
        .querySelector('[data-diff-mode]')
        ?.getAttribute('data-diff-mode'),
    ).toBe('unified');

    vi.stubGlobal('matchMedia', undefined);
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await render();
    expect(split().disabled).toBe(true);
  });
});
