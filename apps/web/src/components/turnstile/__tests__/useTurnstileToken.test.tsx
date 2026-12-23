// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  useTurnstileToken,
  type TurnstileTokenState,
} from '../useTurnstileToken';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('Turnstile のトークンの保持 (`useTurnstileToken`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  /** 最後の描画でフックが返した値と操作。 */
  let latest: TurnstileTokenState;
  /** ウィジェットのリセットの呼び出しを数える。 */
  let reset: ReturnType<typeof vi.fn<() => void>>;

  /** フックを呼び、ウィジェットの代わりに操作ハンドルを結び付ける部品。 */
  const Probe: React.FC = () => {
    latest = useTurnstileToken();
    latest.widgetProps.ref.current = { reset };
    return null;
  };

  beforeEach(() => {
    reset = vi.fn<() => void>();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(<Probe />));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('最初はトークンを持たない。', () => {
    expect(latest.token).toBeNull();
  });

  it('発行されたトークンを保持する。', () => {
    act(() => latest.widgetProps.onSuccess('token-1'));
    expect(latest.token).toBe('token-1');
  });

  it.each(['onExpire', 'onError'] as const)(
    '`%s` で、リセットせずにトークンを捨てる。',
    (name) => {
      act(() => latest.widgetProps.onSuccess('token-1'));
      act(() => latest.widgetProps[name]());

      expect(latest.token).toBeNull();
      expect(reset).not.toHaveBeenCalled();
    },
  );

  it.each(['onRetry', 'onSuccess'] as const)(
    '`onError` で失敗の状態にし、`%s` で解くことに成功。',
    (name) => {
      act(() => latest.widgetProps.onError());
      expect(latest.failed).toBe(true);

      act(() => latest.widgetProps[name]('token-1'));
      expect(latest.failed).toBe(false);
    },
  );

  it('`clear` は、リセットせずにトークンを捨てる。', () => {
    act(() => latest.widgetProps.onSuccess('token-1'));
    act(() => latest.clear());

    expect(latest.token).toBeNull();
    expect(reset).not.toHaveBeenCalled();
  });

  it('`take` は、トークンを返して捨て、ウィジェットをリセットする。', () => {
    act(() => latest.widgetProps.onSuccess('token-1'));

    let taken: string | null = null;
    act(() => {
      taken = latest.take();
    });

    expect(taken).toBe('token-1');
    expect(latest.token).toBeNull();
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('`take` は、描画の前に発行されたトークンも返し、2 回目は `null` を返す。', () => {
    const { take, widgetProps } = latest;

    const taken: (string | null)[] = [];
    act(() => {
      widgetProps.onSuccess('token-2');
      taken.push(take(), take());
    });

    expect(taken).toEqual(['token-2', null]);
  });

  it('取り出した後に発行されたトークンを、次の `take` で返す。', () => {
    act(() => latest.widgetProps.onSuccess('token-1'));
    act(() => {
      latest.take();
    });
    act(() => latest.widgetProps.onSuccess('token-2'));

    expect(latest.token).toBe('token-2');
    let taken: string | null = null;
    act(() => {
      taken = latest.take();
    });
    expect(taken).toBe('token-2');
  });

  it('ウィジェットが無くても、`take` はトークンを返す。', () => {
    act(() => latest.widgetProps.onSuccess('token-1'));
    latest.widgetProps.ref.current = null;

    let taken: string | null = null;
    act(() => {
      taken = latest.take();
    });

    expect(taken).toBe('token-1');
  });

  it('描画し直しても、`widgetProps`、`take`、`clear` は同じ値を返す。', () => {
    const { widgetProps, take, clear } = latest;
    act(() => latest.widgetProps.onSuccess('token-1'));

    expect(latest.widgetProps).toBe(widgetProps);
    expect(latest.take).toBe(take);
    expect(latest.clear).toBe(clear);
  });
});
