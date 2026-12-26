// @vitest-environment happy-dom
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MAX_TAG_FILTER_TERMS, type TagCountResponse } from '@patto-md/shared';
import { TagFilterModal } from '../TagFilterModal';
import { clearTagCandidates } from '../../../lib/documents/tagCandidateCache';
import {
  EMPTY_TAG_FILTER,
  type TagFilterState,
} from '../../../lib/documents/tagFilter';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** テスト用の候補。 */
const SAMPLE: TagCountResponse = {
  items: [
    { tag: 'rust', count: 9 },
    { tag: 'go', count: 5 },
    { tag: 'astro', count: 2 },
  ],
  basis: 'all',
};

describe('タグの絞り込みのモーダル(`TagFilterModal`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;
  let onApply: Mock<(next: TagFilterState) => void>;
  let onClose: Mock<() => void>;

  beforeEach(() => {
    clearTagCandidates();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(SAMPLE), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    onApply = vi.fn<(next: TagFilterState) => void>();
    onClose = vi.fn<() => void>();
    // happy-dom の `<dialog>` は `showModal` が無い版でも動くようにする。
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function () {
        this.setAttribute('open', '');
      };
    }
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  /**
   * モーダルを描画し、候補の取得が終わるまで待つ。
   *
   * @param initial - 開いた時点の状態。
   * @param scope - 候補を数える範囲。
   */
  const renderModal = async (
    initial: TagFilterState = EMPTY_TAG_FILTER,
    scope: { mine?: boolean; folder?: string; descendants?: boolean } = {},
  ) => {
    await act(async () => {
      root.render(
        <TagFilterModal
          initial={initial}
          scope={scope}
          apiBaseUrl="http://localhost:8787"
          onApply={onApply}
          onClose={onClose}
        />,
      );
    });
  };

  /** ボタンを、表示している文言で探す。 */
  const findButton = (text: string): HTMLButtonElement => {
    const button = Array.from(container.querySelectorAll('button')).find(
      (candidate) => candidate.textContent?.trim().startsWith(text),
    );
    if (!button) throw new Error(`ボタンが見つかりません: ${text}`);
    return button;
  };

  /** 候補の一覧にあるボタンを、タグ名の完全一致で探す。 */
  const findCandidate = (tag: string): HTMLButtonElement => {
    const button = Array.from(
      container.querySelectorAll<HTMLButtonElement>('ul button[aria-pressed]'),
    ).find((candidate) => candidate.querySelector('span')?.textContent === tag);
    if (!button) throw new Error(`候補が見つかりません: ${tag}`);
    return button;
  };

  /** ボタンを押す。 */
  const click = async (button: HTMLButtonElement) => {
    await act(async () => {
      button.click();
    });
  };

  /** 入力欄に値を入れる。React の制御された入力へ届くよう、ネイティブの setter を使う。 */
  const typeInto = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  /** 候補のボタンの並び (タグ名の順)。 */
  const candidateNames = () =>
    Array.from(container.querySelectorAll('ul button[aria-pressed]')).map(
      (button) => button.querySelector('span')?.textContent,
    );

  describe('選んで絞り込む', () => {
    it('開いたときに候補を 1 回だけ取得し、件数付きで件数順に出す。', async () => {
      await renderModal();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const url = String(fetchMock.mock.calls[0][0]);
      expect(url).toContain('/api/tags');
      expect(url).toContain('limit=100');
      expect(candidateNames()).toEqual(['rust', 'go', 'astro']);
      expect(container.textContent).toContain('9');
    });

    it('範囲を、取得の問い合わせに反映する。', async () => {
      await renderModal(EMPTY_TAG_FILTER, {
        folder: 'team',
        descendants: true,
      });
      const url = String(fetchMock.mock.calls[0][0]);
      expect(url).toContain('folder=team');
      expect(url).toContain('descendants=true');
    });

    it('タグを選んで適用すると、チップの状態を渡す。', async () => {
      await renderModal();
      await click(findCandidate('rust'));
      await click(findCandidate('go'));
      await click(findButton('適用'));
      expect(onApply).toHaveBeenCalledWith({
        chips: ['rust', 'go'],
        expression: '',
      });
    });

    it('選んだタグは、チップの解除ボタンで外せる。', async () => {
      await renderModal({ chips: ['rust', 'go'], expression: '' });
      await click(
        container.querySelector<HTMLButtonElement>(
          'button[aria-label="rust を外す"]',
        )!,
      );
      await click(findButton('適用'));
      expect(onApply).toHaveBeenCalledWith({ chips: ['go'], expression: '' });
    });

    it('選んだタグが無いときは、適用できない。', async () => {
      await renderModal();
      expect(findButton('適用').disabled).toBe(true);
    });

    it('絞り込み中は、選んだタグをすべて外しても適用でき、絞り込みを解除する。', async () => {
      await renderModal({ chips: ['rust'], expression: '' });
      await click(
        container.querySelector<HTMLButtonElement>(
          'button[aria-label="rust を外す"]',
        )!,
      );
      expect(findButton('適用').disabled).toBe(false);
      await click(findButton('適用'));
      expect(onApply).toHaveBeenCalledWith(EMPTY_TAG_FILTER);
    });

    it('検索で候補を絞り込み、通信し直さない。', async () => {
      await renderModal();
      const search = container.querySelector(
        'input[type="search"]',
      ) as HTMLInputElement;
      await typeInto(search, 'AS');
      expect(candidateNames()).toEqual(['astro']);
      await typeInto(search, 'zzz');
      expect(container.textContent).toContain('一致するタグがありません。');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('名前順に切り替えられる。', async () => {
      await renderModal();
      await click(findButton('名前順'));
      expect(candidateNames()).toEqual(['astro', 'go', 'rust']);
    });

    it('式の上限の件数まで選ぶと、それ以上は選べない。', async () => {
      const many: TagCountResponse = {
        items: Array.from({ length: MAX_TAG_FILTER_TERMS + 1 }, (_, index) => ({
          tag: `t${index}`,
          count: 1,
        })),
        basis: 'all',
      };
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify(many), { status: 200 }),
      );
      await renderModal();
      for (let index = 0; index < MAX_TAG_FILTER_TERMS; index += 1) {
        await click(findCandidate(`t${index}`));
      }
      expect(findCandidate(`t${MAX_TAG_FILTER_TERMS}`).disabled).toBe(true);
      expect(container.textContent).toContain(
        `選べるタグは ${MAX_TAG_FILTER_TERMS} 件までです。`,
      );
    });

    it('件数の範囲が最近の公開文書の場合は、その旨を出す。', async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ ...SAMPLE, basis: 'recent' }), {
          status: 200,
        }),
      );
      await renderModal();
      expect(container.textContent).toContain('最近の公開文書');
    });

    it('取得に失敗したときは、理由を出して、再試行で取り直す。', async () => {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: '取得に失敗。' } }), {
          status: 500,
        }),
      );
      await renderModal();
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(
        '取得に失敗。',
      );
      await click(findButton('再試行'));
      expect(candidateNames()).toEqual(['rust', 'go', 'astro']);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('開き直しても、同じ範囲の候補は取り直さない。', async () => {
      await renderModal();
      await act(async () => root.render(null));
      await renderModal();
      expect(candidateNames()).toEqual(['rust', 'go', 'astro']);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('式で絞り込む', () => {
    it('式の状態で開いたときは、式のタブを出す。', async () => {
      await renderModal({ chips: [], expression: '(rust | go) -draft' });
      const input = container.querySelector(
        '#tag-filter-expression',
      ) as HTMLInputElement;
      expect(input.value).toBe('(rust | go) -draft');
      expect(container.textContent).toContain('式は正しいです');
      expect(container.textContent).toContain('式のまま使います');
    });

    it('誤りの位置と理由を示し、適用できない。', async () => {
      await renderModal({ chips: [], expression: 'rust )' });
      const alert = container.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('^');
      expect(alert?.textContent).toContain('括弧');
      expect(findButton('適用').disabled).toBe(true);
    });

    it('式を直して適用すると、式の状態を渡す。', async () => {
      await renderModal({ chips: [], expression: 'rust )' });
      const input = container.querySelector(
        '#tag-filter-expression',
      ) as HTMLInputElement;
      await typeInto(input, ' rust | go ');
      await click(findButton('適用'));
      expect(onApply).toHaveBeenCalledWith({
        chips: [],
        expression: 'rust | go',
      });
    });

    it('チップに戻せる式は、そのことを示す。', async () => {
      await renderModal({ chips: [], expression: 'rust go' });
      expect(container.textContent).toContain('選んで絞り込む形に戻せます');
    });

    it('矢印キーでもタブを移り、内容の領域を選択中のタブで名付ける。', async () => {
      await renderModal({ chips: ['rust'], expression: '' });
      const tabs = () =>
        container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      const panel = () => container.querySelector('[role="tabpanel"]')!;
      expect(panel().getAttribute('aria-labelledby')).toBe(tabs()[0].id);
      tabs()[0].focus();

      await act(async () => {
        tabs()[0].dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'ArrowRight',
            bubbles: true,
            cancelable: true,
          }),
        );
      });

      expect(document.activeElement).toBe(tabs()[1]);
      expect(panel().getAttribute('aria-labelledby')).toBe(tabs()[1].id);
      expect(tabs()[1].getAttribute('aria-controls')).toBe(panel().id);
      expect(
        container.querySelector<HTMLInputElement>('#tag-filter-expression')
          ?.value,
      ).toBe('rust');
    });

    it('選んだチップを持って式のタブへ移ると、チップを式にして引き継ぐ。', async () => {
      await renderModal({ chips: ['rust', 'go'], expression: '' });
      await click(findButton('式で絞り込む'));
      const input = container.querySelector(
        '#tag-filter-expression',
      ) as HTMLInputElement;
      expect(input.value).toBe('rust go');
    });

    it('チップを変えて式のタブへ往復すると、自動で作った式も作り直す。', async () => {
      await renderModal({ chips: ['rust', 'go'], expression: '' });
      await click(findButton('式で絞り込む'));
      await click(findButton('選んで絞り込む'));
      await click(findCandidate('astro'));
      await click(
        container.querySelector<HTMLButtonElement>(
          'button[aria-label="rust を外す"]',
        )!,
      );
      await click(findButton('式で絞り込む'));
      const input = container.querySelector(
        '#tag-filter-expression',
      ) as HTMLInputElement;
      expect(input.value).toBe('go astro');
    });

    it('手で書いた式は、選ぶタブへ往復しても作り直さない。', async () => {
      await renderModal({ chips: ['rust'], expression: '' });
      await click(findButton('式で絞り込む'));
      const input = container.querySelector(
        '#tag-filter-expression',
      ) as HTMLInputElement;
      await typeInto(input, 'rust | go');
      await click(findButton('選んで絞り込む'));
      await click(findCandidate('astro'));
      await click(findButton('式で絞り込む'));
      expect(
        (container.querySelector('#tag-filter-expression') as HTMLInputElement)
          .value,
      ).toBe('rust | go');
    });

    it('式を手で空にしたあとは、チップから式を作り直す。', async () => {
      await renderModal({ chips: ['rust'], expression: '' });
      await click(findButton('式で絞り込む'));
      const input = () =>
        container.querySelector('#tag-filter-expression') as HTMLInputElement;
      await typeInto(input(), '');
      await click(findButton('選んで絞り込む'));
      await click(findCandidate('go'));
      await click(findButton('式で絞り込む'));
      expect(input().value).toBe('rust go');
    });

    it('選ぶタブの適用で使われない式があるときは、その旨を示す。', async () => {
      await renderModal({ chips: [], expression: 'rust | go' });
      await click(findButton('選んで絞り込む'));
      expect(container.querySelector('[role="note"]')?.textContent).toContain(
        '使われません',
      );
    });

    it('チップに戻せる式や、式を書いていないときは、注記を出さない。', async () => {
      await renderModal({ chips: ['rust'], expression: '' });
      expect(container.querySelector('[role="note"]')).toBeNull();
      await click(findButton('式で絞り込む'));
      await click(findButton('選んで絞り込む'));
      expect(container.querySelector('[role="note"]')).toBeNull();
    });

    it('チップに戻せる式から選ぶタブへ戻ると、チップへ引き継ぐ。', async () => {
      await renderModal({ chips: [], expression: 'astro go' });
      await click(findButton('選んで絞り込む'));
      await click(findButton('適用'));
      expect(onApply).toHaveBeenCalledWith({
        chips: ['astro', 'go'],
        expression: '',
      });
    });
  });

  describe('解除と閉じる', () => {
    it('「絞り込みを解除」で、空の状態を渡す。', async () => {
      await renderModal({ chips: ['rust'], expression: '' });
      await click(findButton('絞り込みを解除'));
      expect(onApply).toHaveBeenCalledWith(EMPTY_TAG_FILTER);
    });

    it('dialog 要素を showModal で開き、見出しを aria-labelledby で指す。', async () => {
      const showModalSpy = vi.spyOn(HTMLDialogElement.prototype, 'showModal');
      await renderModal();
      expect(showModalSpy).toHaveBeenCalledTimes(1);
      const dialog = container.querySelector('dialog') as HTMLDialogElement;
      const titleId = dialog.getAttribute('aria-labelledby') ?? '';
      expect(document.getElementById(titleId)?.textContent).toBe(
        'タグで絞り込む',
      );
    });

    it('検索欄で Enter を押しても、適用しない。', async () => {
      await renderModal({ chips: ['rust'], expression: '' });
      const search = container.querySelector(
        'input[type="search"]',
      ) as HTMLInputElement;
      const enter = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        search.dispatchEvent(enter);
      });
      expect(enter.defaultPrevented).toBe(true);
      expect(onApply).not.toHaveBeenCalled();
    });

    it('閉じるボタンと、背景の押下から始まったクリックで閉じる。', async () => {
      await renderModal();
      await click(
        container.querySelector<HTMLButtonElement>(
          'button[aria-label="閉じる"]',
        )!,
      );
      expect(onClose).toHaveBeenCalledTimes(1);

      onClose.mockClear();
      await act(async () => root.render(null));
      await renderModal();
      const dialog = container.querySelector('dialog') as HTMLDialogElement;
      await act(async () => {
        dialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('カードの中の押下から始まったクリックでは、閉じない。', async () => {
      await renderModal();
      const dialog = container.querySelector('dialog') as HTMLDialogElement;
      const form = container.querySelector('form') as HTMLFormElement;
      await act(async () => {
        form.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(onClose).not.toHaveBeenCalled();
    });

    it('キャンセルで閉じると、適用せずに onClose を呼ぶ。', async () => {
      await renderModal({ chips: ['rust'], expression: '' });
      await click(findButton('キャンセル'));
      expect(onApply).not.toHaveBeenCalled();
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('適用するときは、フォーカスが開いたボタンへ戻るよう、描画から外す前に閉じる。', async () => {
    await renderModal();
    const dialog = container.querySelector('dialog')!;
    const close = vi.spyOn(dialog, 'close').mockImplementation(() => {});
    await click(findCandidate('rust'));

    await click(findButton('適用'));

    expect(close).toHaveBeenCalledTimes(1);
    expect(close.mock.invocationCallOrder[0]).toBeLessThan(
      onApply.mock.invocationCallOrder[0],
    );
  });
});
