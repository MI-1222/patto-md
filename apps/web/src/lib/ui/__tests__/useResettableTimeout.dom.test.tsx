// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  useResettableTimeout,
  type ResettableTimeout,
} from '../useResettableTimeout';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('再設定できるタイマー (`useResettableTimeout`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** 描画のたびに、フックが返したオブジェクトを順に記録する。 */
  let timeouts: ResettableTimeout[];

  /** フックを呼び、戻り値を記録するだけの部品。 */
  const Probe: React.FC = () => {
    timeouts.push(useResettableTimeout());
    return null;
  };

  /** 最後の描画でフックが返したオブジェクト。 */
  function latestTimeout(): ResettableTimeout {
    const latest = timeouts.at(-1);
    if (!latest) {
      throw new Error('フックが一度も呼ばれていません。');
    }
    return latest;
  }

  beforeEach(async () => {
    vi.useFakeTimers();
    timeouts = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<Probe />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  it('予約した時間が過ぎると、関数を 1 回呼ぶ。', () => {
    const callback = vi.fn();

    latestTimeout().schedule(callback, 1000);
    vi.advanceTimersByTime(999);
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('予約し直すと、前の予約を取り消し、予約し直した時点から数える。', () => {
    const firstCallback = vi.fn();
    const secondCallback = vi.fn();

    latestTimeout().schedule(firstCallback, 1000);
    vi.advanceTimersByTime(600);
    latestTimeout().schedule(secondCallback, 1000);

    vi.advanceTimersByTime(600);
    expect(firstCallback).not.toHaveBeenCalled();
    expect(secondCallback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(400);
    expect(firstCallback).not.toHaveBeenCalled();
    expect(secondCallback).toHaveBeenCalledTimes(1);
  });

  it('呼ばれた関数の中で予約し直すと、次の予約として数える。', () => {
    const secondCallback = vi.fn();

    latestTimeout().schedule(() => {
      latestTimeout().schedule(secondCallback, 500);
    }, 100);

    vi.advanceTimersByTime(100);
    expect(secondCallback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(secondCallback).toHaveBeenCalledTimes(1);
  });

  it('取り消すと、予約した関数を呼ばない。', () => {
    const callback = vi.fn();

    latestTimeout().schedule(callback, 1000);
    latestTimeout().cancel();
    vi.advanceTimersByTime(1000);

    expect(callback).not.toHaveBeenCalled();
  });

  it('アンマウントすると、予約した関数を呼ばない。', async () => {
    const callback = vi.fn();

    latestTimeout().schedule(callback, 1000);
    await act(async () => {
      root.unmount();
    });
    vi.advanceTimersByTime(1000);

    expect(callback).not.toHaveBeenCalled();
    // `afterEach` の 2 回目のアンマウントに備え、空の root を作り直す。
    root = createRoot(container);
  });

  it('アンマウントの後の予約は無視し、タイマーを作らない。', async () => {
    const callback = vi.fn();
    const timeout = latestTimeout();
    await act(async () => {
      root.unmount();
    });

    timeout.schedule(callback, 1000);

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(callback).not.toHaveBeenCalled();
    // `afterEach` の 2 回目のアンマウントに備え、空の root を作り直す。
    root = createRoot(container);
  });

  it('`StrictMode` で後始末が先に 1 回走っても、予約できる。', async () => {
    const callback = vi.fn();
    await act(async () => {
      root.render(
        <React.StrictMode>
          <Probe key="strict" />
        </React.StrictMode>,
      );
    });

    latestTimeout().schedule(callback, 1000);
    vi.advanceTimersByTime(1000);

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('描画し直しても、同じオブジェクトを返す。', async () => {
    await act(async () => {
      root.render(<Probe />);
    });

    expect(timeouts.length).toBeGreaterThanOrEqual(2);
    expect(timeouts.at(-1)).toBe(timeouts[0]);
  });
});
