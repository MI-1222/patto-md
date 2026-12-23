// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useBeforeUnloadGuard } from '../useBeforeUnloadGuard';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('ページを離れる前の確認 (`useBeforeUnloadGuard`)', () => {
  let container: HTMLDivElement;
  let root: Root;

  const Probe: React.FC<{ shouldWarn: () => boolean }> = ({ shouldWarn }) => {
    useBeforeUnloadGuard(shouldWarn);
    return null;
  };

  /**
   * 判定の関数を渡して描画する。
   *
   * @param shouldWarn - 判定の関数。
   */
  const render = (shouldWarn: () => boolean) => {
    act(() => {
      root.render(<Probe shouldWarn={shouldWarn} />);
    });
  };

  /**
   * `beforeunload` を送り、ブラウザの確認を求めたかを返す。
   *
   * @returns 既定の動作が打ち消されていれば `true`。
   */
  const isWarned = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('判定が偽なら、確認を出さない。', () => {
    render(() => false);
    expect(isWarned()).toBe(false);
  });

  it('判定が真なら、確認を出す。', () => {
    render(() => true);
    expect(isWarned()).toBe(true);
  });

  it('描画し直すと、新しい判定の関数を使う。', () => {
    render(() => false);
    render(() => true);
    expect(isWarned()).toBe(true);

    render(() => false);
    expect(isWarned()).toBe(false);
  });

  it('描画し直しても、リスナーを登録し直さない。', () => {
    const addEventListener = vi.spyOn(window, 'addEventListener');
    render(() => false);
    render(() => true);
    render(() => false);

    expect(
      addEventListener.mock.calls.filter(([type]) => type === 'beforeunload'),
    ).toHaveLength(1);
    addEventListener.mockRestore();
  });

  it('描画し直さなくても、離れる時点の値で判定する。', () => {
    const flag = { current: false };
    render(() => flag.current);

    flag.current = true;

    expect(isWarned()).toBe(true);
  });

  it('アンマウントすると、確認を出さない。', () => {
    render(() => true);
    act(() => root.unmount());

    expect(isWarned()).toBe(false);
    // `afterEach` の 2 回目のアンマウントに備え、空の root を作り直す。
    root = createRoot(container);
  });
});
