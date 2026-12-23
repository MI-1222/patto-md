// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { useMediaQuery } from '../useMediaQuery';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('メディアクエリの一致 (`useMediaQuery`)', () => {
  let container: HTMLDivElement;
  let root: Root | null;
  /** 現在の一致の結果。 */
  let matches: boolean;
  /** 登録されている変化の通知先。 */
  let listeners: Set<() => void>;
  /** 通知先を登録した条件の文字列。 */
  let subscribedQueries: string[];
  /** 描画ごとのフックの戻り値。 */
  let results: boolean[];

  const Probe: React.FC<{ query?: string }> = ({
    query = '(min-width: 768px)',
  }) => {
    const result = useMediaQuery(query);
    results.push(result);
    return <p>{String(result)}</p>;
  };

  /**
   * 一致の結果を変え、登録先へ通知する。
   *
   * @param next - 新しい結果。
   */
  const change = (next: boolean) => {
    matches = next;
    act(() => listeners.forEach((listener) => listener()));
  };

  beforeEach(() => {
    matches = false;
    listeners = new Set();
    results = [];
    subscribedQueries = [];
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return matches;
      },
      addEventListener: (_type: string, listener: () => void) => {
        subscribedQueries.push(query);
        listeners.add(listener);
      },
      removeEventListener: (_type: string, listener: () => void) =>
        listeners.delete(listener),
    }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = null;
  });

  afterEach(() => {
    act(() => root?.unmount());
    container.remove();
  });

  /** ブラウザだけで描画する。 */
  const render = () => {
    root = createRoot(container);
    act(() => root!.render(<Probe />));
  };

  it('最初の描画から、現在の一致の結果を返す。', () => {
    matches = true;
    render();
    expect(results[0]).toBe(true);
  });

  it('条件の変化に追従する。', () => {
    render();
    change(true);
    expect(container.textContent).toBe('true');

    change(false);
    expect(container.textContent).toBe('false');
  });

  it('条件の文字列が変わると、前の登録を外して、新しい条件を購読する。', () => {
    render();
    act(() => root!.render(<Probe query="(pointer: coarse)" />));

    expect(subscribedQueries).toEqual([
      '(min-width: 768px)',
      '(pointer: coarse)',
    ]);
    expect(listeners.size).toBe(1);
  });

  it('アンマウントすると、通知の登録を外す。', () => {
    render();
    expect(listeners.size).toBe(1);

    act(() => root!.unmount());

    expect(listeners.size).toBe(0);
    root = null;
  });

  it('サーバーの描画とハイドレーションでは偽を返し、その後に判定の結果へ切り替える。', () => {
    matches = true;
    container.innerHTML = renderToString(<Probe />);
    expect(container.textContent).toBe('false');
    results = [];

    act(() => {
      root = hydrateRoot(container, <Probe />);
    });

    expect(results[0]).toBe(false);
    expect(container.textContent).toBe('true');
  });

  it('`matchMedia` が無い環境では、偽を返す。', () => {
    vi.stubGlobal('matchMedia', undefined);
    render();
    expect(container.textContent).toBe('false');
  });
});
