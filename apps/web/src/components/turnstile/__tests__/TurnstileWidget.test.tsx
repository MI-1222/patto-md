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

  it('スクリプトの読み込みが時間内に終わらない場合は、失敗を通知して再試行を出すことに成功。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onError = vi.fn();

    await act(async () => {
      root.render(<TurnstileWidget onSuccess={() => {}} onError={onError} />);
    });
    await act(async () => {
      vi.advanceTimersByTime(10_200);
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'ボット検証の読み込みに失敗しました。',
    );
    expect(container.querySelector('button')?.textContent).toBe('再試行');
  });

  /** API を読み込み済みにして描画し、ウィジェットに渡されたオプションを返す。 */
  async function renderLoaded(
    props: Partial<React.ComponentProps<typeof TurnstileWidget>> = {},
  ) {
    const options: TurnstileRenderOptions[] = [];
    const reset = vi.fn();
    (window as WindowWithTurnstile).turnstile = {
      render: (_: HTMLElement, next: TurnstileRenderOptions) => {
        options.push(next);
        return 'widget-id';
      },
      reset,
      remove: vi.fn(),
    };
    await act(async () => {
      root.render(<TurnstileWidget onSuccess={() => {}} {...props} />);
    });
    return { options, reset };
  }

  /** 表示中の再試行のボタンを押す。 */
  async function clickRetry() {
    await act(async () => {
      container.querySelector('button')?.click();
    });
  }

  it('検証の失敗で再試行を出し、押すとウィジェットをリセットすることに成功。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onRetry = vi.fn();
    const { options, reset } = await renderLoaded({ onRetry });

    await act(async () => {
      options[0]['error-callback']?.('110200');
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'ボット検証に失敗しました。',
    );
    container.querySelector('button')?.focus();
    await clickRetry();

    expect(reset).toHaveBeenCalledWith('widget-id');
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')).toBeNull();
    // 押したボタンが消えても、フォーカスは欄に残る。
    expect(document.activeElement).toBe(
      container.querySelector('[role="group"]'),
    );
  });

  it('操作が要る場合だけ欄を出す指定で描画し、操作の要否を通知することに成功。', async () => {
    const onInteractiveChange = vi.fn();
    const { options } = await renderLoaded({ onInteractiveChange });

    expect(options[0].appearance).toBe('interaction-only');
    await act(async () => {
      options[0]['before-interactive-callback']?.();
      options[0]['after-interactive-callback']?.();
    });
    expect(onInteractiveChange.mock.calls).toEqual([[true], [false]]);
  });

  it('自動の再試行が成功したら、失敗の表示を消すことに成功。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { options } = await renderLoaded();

    await act(async () => {
      options[0]['error-callback']?.();
    });
    await act(async () => {
      options[0].callback?.('token');
    });

    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('読み込みの再試行でスクリプトを取得し直し、読み込めたら描画することに成功。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const appendChild = vi
      .spyOn(document.head, 'appendChild')
      .mockImplementation((node) => node);

    await act(async () => {
      root.render(<TurnstileWidget onSuccess={() => {}} />);
    });
    await act(async () => {
      vi.advanceTimersByTime(10_200);
    });
    await clickRetry();

    const script = appendChild.mock.calls[0]?.[0] as HTMLScriptElement;
    expect(script.src).toContain('challenges.cloudflare.com/turnstile/');
    expect(container.querySelector('[role="alert"]')).toBeNull();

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
  });

  it('時間切れの後に読み込めた場合は、失敗の表示を消して描画することに成功。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await act(async () => {
      root.render(<TurnstileWidget onSuccess={() => {}} />);
    });
    await act(async () => {
      vi.advanceTimersByTime(10_200);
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
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('対応していないブラウザの通知で、失敗を表示することに成功。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onError = vi.fn();
    const { options } = await renderLoaded({ onError });

    await act(async () => {
      options[0]['unsupported-callback']?.();
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('描画が例外になった場合は、失敗を表示することに成功。', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    (window as WindowWithTurnstile).turnstile = {
      render: () => {
        throw new Error('invalid sitekey');
      },
      reset: vi.fn(),
      remove: vi.fn(),
    };

    await act(async () => {
      root.render(<TurnstileWidget onSuccess={() => {}} />);
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'ボット検証に失敗しました。',
    );
  });

  it('呼び出し元のリセットで、失敗の表示を消して通知することに成功。', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ref = React.createRef<{ reset: () => void }>();
    const onRetry = vi.fn();
    const { options } = await renderLoaded({ ref, onRetry });
    await act(async () => {
      options[0]['error-callback']?.();
    });

    await act(async () => {
      ref.current?.reset();
    });

    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});
