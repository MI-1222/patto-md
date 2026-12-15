// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { computeDiff } from '../../../lib/revisions/diff';
import { RevisionDiffView, type DiffViewMode } from '../RevisionDiffView';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('RevisionDiffView 差分の表示', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  /** 2 つの本文の差分を、指定の形式で描画する。 */
  const render = async (
    oldText: string,
    newText: string,
    mode: DiffViewMode,
  ) => {
    await act(async () => {
      root.render(
        <RevisionDiffView
          oldLabel="版 1"
          newLabel="現在の版"
          result={computeDiff(oldText, newText)}
          mode={mode}
        />,
      );
    });
  };

  /** 折りたたみを展開するボタンを、すべて取得する。 */
  const foldButtons = () =>
    [...container.querySelectorAll('button')].filter((el) =>
      el.textContent?.includes('変更のない'),
    );

  /** 長く続く変更の無い行を含む本文を作る。 */
  const longText = (firstLine: string) =>
    [
      firstLine,
      ...Array.from({ length: 12 }, (_, i) => `行 ${i}`),
      '末尾',
    ].join('\n');

  it('Unified で、削除と追加の行を並べ、変更された語を強調することに成功。', async () => {
    await render('abc def\n', 'abc xyz\n', 'unified');

    const rows = container.querySelectorAll('[data-diff-row]');
    expect([...rows].map((row) => row.getAttribute('data-diff-row'))).toEqual([
      'removed',
      'added',
    ]);
    expect(container.querySelector('del')?.textContent).toBe('def');
    expect(container.querySelector('ins')?.textContent).toBe('xyz');
  });

  it('Unified で、旧と新の行番号を、削除と追加の行それぞれに出すことに成功。', async () => {
    await render('a\nb\nc\n', 'a\nB\nc\n', 'unified');

    const cells = (kind: string) =>
      [
        ...(container.querySelector(`[data-diff-row="${kind}"]`)?.children ??
          []),
      ].map((el) => el.textContent);
    expect(cells('removed').slice(0, 2)).toEqual(['2', '']);
    expect(cells('added').slice(0, 2)).toEqual(['', '2']);
  });

  it('追加と削除を、色以外でも伝える文言を、スクリーンリーダー向けに出すことに成功。', async () => {
    await render('a\nb\n', 'a\nc\n', 'unified');
    const unified = [...container.querySelectorAll('.sr-only')].map(
      (el) => el.textContent,
    );
    expect(unified).toEqual(['削除: ', '追加: ']);

    await render('a\nb\n', 'a\nc\n', 'split');
    const split = [...container.querySelectorAll('.sr-only')].map(
      (el) => el.textContent,
    );
    expect(split).toEqual(['削除: ', '追加: ']);
  });

  it('Unified では、Split の見出しを出さないことに成功。', async () => {
    await render('a\n', 'b\n', 'unified');

    expect(container.textContent).not.toContain('現在の版 ');
    expect(
      container
        .querySelector('[data-diff-mode]')
        ?.getAttribute('data-diff-mode'),
    ).toBe('unified');
  });

  it('Split で、左右の見出しと、対になる行を同じ行の入れ物に置き、語を強調することに成功。', async () => {
    await render('abc def\n', 'abc xyz\n', 'split');

    expect(container.textContent).toContain('版 1');
    expect(container.textContent).toContain('現在の版');
    const changeRow = container.querySelector(
      '[data-diff-row="removed"]',
    )?.parentElement;
    expect(changeRow?.querySelector('[data-diff-row="added"]')).not.toBeNull();
    expect(container.querySelector('del')?.textContent).toBe('def');
    expect(container.querySelector('ins')?.textContent).toBe('xyz');
  });

  it('Split で、追加だけの行の左側を、空のセルにすることに成功。', async () => {
    await render('a\nc\n', 'a\nb\nc\n', 'split');

    expect(
      container.querySelectorAll('[data-diff-row="removed"]'),
    ).toHaveLength(0);
    expect(container.querySelectorAll('[data-diff-row="added"]')).toHaveLength(
      1,
    );
    expect(container.querySelector('[aria-hidden="true"].grid')).not.toBeNull();
  });

  it('Split で、変更の無い行の右側だけを、読み上げの対象から外すことに成功。', async () => {
    await render('a\nb\n', 'a\nc\n', 'split');

    const hidden = container.querySelectorAll('div[aria-hidden="true"]');
    expect(hidden).toHaveLength(1);
    expect(hidden[0].textContent).toContain('a');
  });

  it('ルートに、比較する版の名前を含む、グループの名前を付けることに成功。', async () => {
    await render('a\n', 'b\n', 'unified');

    const root = container.querySelector('[data-diff-mode]');
    expect(root?.getAttribute('role')).toBe('group');
    expect(root?.getAttribute('aria-label')).toBe('版 1 と 現在の版 の差分');
  });

  it('対になる語の差分が無い行を、強調なしの本文で出すことに成功。', async () => {
    await render('a\nb\n', 'a\nb\nc\n', 'unified');

    const added = container.querySelector('[data-diff-row="added"]');
    expect(added?.textContent).toContain('c');
    expect(added?.querySelector('ins')).toBeNull();
  });

  it('空行の追加を、行番号つきの行として出すことに成功。', async () => {
    await render('a\nb\n', 'a\n\nb\n', 'unified');

    const added = container.querySelector('[data-diff-row="added"]');
    expect(added?.children[1].textContent).toBe('2');
  });

  it('変更の無い行が長く続く場合は折りたたみ、ボタンを押すと展開し、フォーカスを移すことに成功。', async () => {
    await render(longText('旧'), longText('新'), 'unified');

    const [button] = foldButtons();
    expect(button.textContent).toContain('10 行を表示');
    expect(button.getAttribute('aria-label')).toContain(
      '比較先の 5 から 14 行目',
    );
    expect(container.textContent).not.toContain('行 5');

    await act(async () => {
      button.click();
    });

    expect(container.textContent).toContain('行 5');
    expect(foldButtons()).toHaveLength(0);
    expect(document.activeElement?.getAttribute('data-fold-expanded')).toBe(
      '0',
    );
  });

  it('Split でも、折りたたみを展開できることに成功。', async () => {
    await render(longText('旧'), longText('新'), 'split');

    await act(async () => {
      foldButtons()[0].click();
    });

    expect(container.textContent).toContain('行 5');
  });

  it('折りたたみが複数ある場合は、押した折りたたみだけを展開することに成功。', async () => {
    const middle = (label: string) =>
      [
        label,
        ...Array.from({ length: 10 }, (_, i) => `前 ${i}`),
        `${label}中`,
        ...Array.from({ length: 10 }, (_, i) => `後 ${i}`),
        label,
      ].join('\n');
    await render(middle('旧'), middle('新'), 'unified');
    expect(foldButtons()).toHaveLength(2);

    await act(async () => {
      foldButtons()[1].click();
    });

    expect(container.textContent).toContain('後 5');
    expect(container.textContent).not.toContain('前 5');
    expect(foldButtons()).toHaveLength(1);
  });

  it('表示形式を切り替えても、展開の状態を保つことに成功。', async () => {
    const result = computeDiff(longText('旧'), longText('新'));
    const renderMode = async (mode: DiffViewMode) =>
      act(async () => {
        root.render(
          <RevisionDiffView
            oldLabel="版 1"
            newLabel="現在の版"
            result={result}
            mode={mode}
          />,
        );
      });
    await renderMode('unified');
    await act(async () => {
      foldButtons()[0].click();
    });

    await renderMode('split');

    expect(foldButtons()).toHaveLength(0);
    expect(container.textContent).toContain('行 5');
  });

  it('計算結果が変わった場合は、展開の状態を捨てることに成功。', async () => {
    await render(longText('旧'), longText('新'), 'unified');
    await act(async () => {
      foldButtons()[0].click();
    });
    expect(foldButtons()).toHaveLength(0);

    await render(longText('旧'), longText('別'), 'unified');

    expect(foldButtons()).toHaveLength(1);
  });

  describe('単語単位の差分の後回し', () => {
    /** 交差の通知を手元で送れる、テスト用の `IntersectionObserver`。 */
    const stubObserver = () => {
      let notify: IntersectionObserverCallback = () => {};
      const targets: Element[] = [];
      class FakeObserver {
        constructor(callback: IntersectionObserverCallback) {
          notify = callback;
        }
        observe(element: Element) {
          targets.push(element);
        }
        unobserve() {}
        disconnect() {}
      }
      vi.stubGlobal('IntersectionObserver', FakeObserver);
      return {
        targets,
        showAll: () =>
          notify(
            targets.map(
              (target) =>
                ({ target, isIntersecting: true }) as IntersectionObserverEntry,
            ),
            {} as IntersectionObserver,
          ),
      };
    };

    /** 単語単位の差分を後回しにして描画する。 */
    const renderDeferred = async (mode: DiffViewMode) => {
      await act(async () => {
        root.render(
          <RevisionDiffView
            oldLabel="版 1"
            newLabel="現在の版"
            result={computeDiff('abc def\n', 'abc xyz\n', {
              deferWordDiff: true,
            })}
            mode={mode}
          />,
        );
      });
    };

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it.each(['unified', 'split'] as const)(
      '%s: 行が画面の近くに入るまでは、語の強調を付けず、入った後に付ける。',
      async (mode) => {
        const observer = stubObserver();
        await renderDeferred(mode);

        expect(container.textContent).toContain('abc def');
        expect(container.querySelector('ins, del')).toBeNull();
        expect(observer.targets).toHaveLength(1);

        await act(async () => observer.showAll());

        expect(container.querySelector('del')?.textContent).toBe('def');
        expect(container.querySelector('ins')?.textContent).toBe('xyz');
      },
    );

    it('単語単位の差分を後回しにしていない行は、監視せず、最初から語を強調する。', async () => {
      const observer = stubObserver();
      await render('abc def\n', 'abc xyz\n', 'unified');

      expect(observer.targets).toHaveLength(0);
      expect(container.querySelector('ins')?.textContent).toBe('xyz');
    });
  });
});
