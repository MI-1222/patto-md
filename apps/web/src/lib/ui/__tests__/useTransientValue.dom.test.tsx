// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useTransientValue, type TransientValue } from '../useTransientValue';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('一定時間の後に消える値 (`useTransientValue`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** 最後の描画でフックが返した値と操作。 */
  let latest: TransientValue<string>;

  /** フックを呼び、戻り値を記録するだけの部品。 */
  const Probe: React.FC = () => {
    latest = useTransientValue<string>(1000);
    return null;
  };

  /**
   * タイマーを進め、状態の更新を描画へ反映する。
   *
   * @param ms - 進める時間 (ミリ秒)。
   */
  const advance = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root.render(<Probe />);
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  it('最初は値を持たない。', () => {
    expect(latest.value).toBeNull();
  });

  it('表示した値は、指定の時間が過ぎると消える。', () => {
    act(() => latest.show('a'));
    advance(999);
    expect(latest.value).toBe('a');

    advance(1);
    expect(latest.value).toBeNull();
  });

  it.each([
    { name: '同じ値', next: 'a' },
    { name: '別の値', next: 'b' },
  ])(
    '表示中に$nameを表示し直すと、表示し直した時点から数え直す。',
    ({ next }) => {
      act(() => latest.show('a'));
      advance(600);
      act(() => latest.show(next));

      advance(600);
      expect(latest.value).toBe(next);

      advance(400);
      expect(latest.value).toBeNull();
    },
  );

  it('消去すると、すぐに消え、残りのタイマーは後の表示を消さない。', () => {
    act(() => latest.show('a'));
    advance(600);
    act(() => latest.clear());
    expect(latest.value).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    act(() => latest.show('b'));
    advance(999);
    expect(latest.value).toBe('b');
  });

  it('描画し直しても、同じ `show` と `clear` を返す。', () => {
    const { show, clear } = latest;
    act(() => latest.show('a'));

    expect(latest.show).toBe(show);
    expect(latest.clear).toBe(clear);
  });

  it('アンマウントすると、残りのタイマーを取り消す。', () => {
    act(() => latest.show('a'));
    act(() => root.unmount());

    expect(vi.getTimerCount()).toBe(0);
    // `afterEach` の 2 回目のアンマウントに備え、空の root を作り直す。
    root = createRoot(container);
  });
});
