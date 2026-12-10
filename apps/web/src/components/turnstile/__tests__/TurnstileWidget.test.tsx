// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TurnstileWidget } from '../TurnstileWidget';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/** `window.turnstile` を書き換えるための型。 */
type WindowWithTurnstile = { turnstile?: unknown };

describe('TurnstileWidget', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    delete (window as WindowWithTurnstile).turnstile;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('window.turnstile が見出しの要素を指す場合は、API の読み込みを待ってから描画する。', async () => {
    // ブラウザでは、`id="turnstile"` の見出しがあると、スクリプトの読み込み前の
    // `window.turnstile` がその要素を返す (名前付きアクセス)。happy-dom は実装していないため代入で再現する。
    const heading = document.createElement('h2');
    heading.id = 'turnstile';
    (window as WindowWithTurnstile).turnstile = heading;
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    await act(async () => {
      root.render(<TurnstileWidget onSuccess={() => {}} />);
    });

    const render = vi.fn(() => 'widget-id');
    (window as WindowWithTurnstile).turnstile = {
      render,
      reset: vi.fn(),
      remove: vi.fn(),
    };

    await act(async () => {
      vi.advanceTimersByTime(200);
    });

    expect(render).toHaveBeenCalledTimes(1);
    expect(consoleError).not.toHaveBeenCalled();
  });
});
