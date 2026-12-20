// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINE_LINK_TOAST_ID } from '../../ui/elementIds';
import {
  createLineLinkToast,
  LINE_LINK_TOAST_DISPLAY_MS,
  LINE_LINK_TOAST_TRANSITION_MS,
} from '../lineLinkToast';

/** トーストの要素を ID で探す。 */
function findToastElement(): HTMLElement | null {
  return document.getElementById(LINE_LINK_TOAST_ID);
}

describe('行のリンクのトースト (`createLineLinkToast`)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('作成した時点で、文言の無い role="status" の要素が置かれる。', () => {
    createLineLinkToast(document);

    const toast = findToastElement();
    expect(toast).not.toBeNull();
    expect(toast?.getAttribute('role')).toBe('status');
    expect(toast?.textContent).toBe('');
  });

  it('通知すると、作成時に置いた要素の文言だけが差し替わる。', () => {
    const lineLinkToast = createLineLinkToast(document);
    const toastBeforeShow = findToastElement();

    lineLinkToast.show('行のリンクをコピーしました。');

    expect(findToastElement()).toBe(toastBeforeShow);
    expect(toastBeforeShow?.textContent).toBe('行のリンクをコピーしました。');
  });

  it('通知すると不透明になり、表示時間の後に透明に戻る。', () => {
    const lineLinkToast = createLineLinkToast(document);
    const toast = findToastElement();
    expect(toast?.classList.contains('opacity-0')).toBe(true);

    lineLinkToast.show('行のリンクをコピーしました。');
    expect(toast?.classList.contains('opacity-100')).toBe(true);
    expect(toast?.classList.contains('opacity-0')).toBe(false);

    vi.advanceTimersByTime(LINE_LINK_TOAST_DISPLAY_MS);
    expect(toast?.classList.contains('opacity-0')).toBe(true);
    expect(toast?.classList.contains('opacity-100')).toBe(false);
  });

  it('どの状態でも、移動のクラスは motion-safe: 付きで、遷移の対象をすべてのプロパティにしない。', () => {
    const lineLinkToast = createLineLinkToast(document);
    const toast = findToastElement();
    const classNamesByState = [Array.from(toast?.classList ?? [])];
    lineLinkToast.show('行のリンクをコピーしました。');
    classNamesByState.push(Array.from(toast?.classList ?? []));
    vi.advanceTimersByTime(LINE_LINK_TOAST_DISPLAY_MS);
    classNamesByState.push(Array.from(toast?.classList ?? []));

    for (const classNames of classNamesByState) {
      const translateClassNames = classNames.filter((name) =>
        /(^|:)-?translate-/.test(name),
      );
      expect(translateClassNames.length).toBeGreaterThan(0);
      for (const name of translateClassNames) {
        expect(name.startsWith('motion-safe:')).toBe(true);
      }
      // Tailwind はテストの文字列もクラスとして拾うため、禁止するクラス名をそのまま書かない。
      const transitionClassNames = classNames.filter((name) =>
        name.startsWith('transition'),
      );
      expect(transitionClassNames.length).toBeGreaterThan(0);
      for (const name of transitionClassNames) {
        expect(name.endsWith('-all')).toBe(false);
      }
    }
  });

  it('2 回作成しても、要素は 1 つだけである。', () => {
    createLineLinkToast(document);
    createLineLinkToast(document);

    expect(
      document.querySelectorAll(`[id="${LINE_LINK_TOAST_ID}"]`),
    ).toHaveLength(1);
  });

  it('隠す遷移が終わると文言を消し、同じ文言の次の通知も読み上げの対象になる。', () => {
    const lineLinkToast = createLineLinkToast(document);
    lineLinkToast.show('行のリンクをコピーしました。');

    vi.advanceTimersByTime(LINE_LINK_TOAST_DISPLAY_MS);
    expect(findToastElement()?.textContent).toBe(
      '行のリンクをコピーしました。',
    );

    vi.advanceTimersByTime(LINE_LINK_TOAST_TRANSITION_MS);
    expect(findToastElement()?.textContent).toBe('');

    lineLinkToast.show('行のリンクをコピーしました。');
    expect(findToastElement()?.textContent).toBe(
      '行のリンクをコピーしました。',
    );
  });

  it('隠す遷移の途中で再び通知すると、新しい文言を遷移の終わりに消さない。', () => {
    const lineLinkToast = createLineLinkToast(document);
    lineLinkToast.show('行のリンクをコピーしました。');
    vi.advanceTimersByTime(LINE_LINK_TOAST_DISPLAY_MS + 100);

    lineLinkToast.show('見出しリンクをコピーしました。');
    vi.advanceTimersByTime(LINE_LINK_TOAST_TRANSITION_MS);
    expect(findToastElement()?.textContent).toBe(
      '見出しリンクをコピーしました。',
    );
  });

  it('表示中に再び通知すると、新しい文言を表示し、隠すまでの時間を数え直す。', () => {
    const lineLinkToast = createLineLinkToast(document);
    lineLinkToast.show('行のリンクをコピーしました。');
    vi.advanceTimersByTime(LINE_LINK_TOAST_DISPLAY_MS - 500);

    lineLinkToast.show('見出しリンクをコピーしました。');
    vi.advanceTimersByTime(
      LINE_LINK_TOAST_DISPLAY_MS + LINE_LINK_TOAST_TRANSITION_MS - 1,
    );
    expect(findToastElement()?.textContent).toBe(
      '見出しリンクをコピーしました。',
    );

    vi.advanceTimersByTime(1);
    expect(findToastElement()?.textContent).toBe('');
  });
});
