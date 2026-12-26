// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MermaidBlock } from '../MermaidBlock';
import { MERMAID_MODAL_CLOSE_BUTTON_ID } from '../../../lib/ui/elementIds';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * 「拡大」ボタンが描画されるまで待つ。
 *
 * 図の描画は非同期のため、`act` で状態の更新を流しながら探す。
 */
async function waitForZoomButton(
  container: HTMLElement,
): Promise<HTMLButtonElement> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const zoomButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button'),
    ).find((button) => button.textContent === '拡大');
    if (zoomButton) {
      return zoomButton;
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  throw new Error('「拡大」ボタンの描画を待つ処理がタイムアウトしました。');
}

describe('MermaidBlock', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    document
      .getElementById(MERMAID_MODAL_CLOSE_BUTTON_ID)
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('「拡大」ボタンで開いたモーダルを閉じると、そのボタンへフォーカスを戻す。', async () => {
    await act(async () => {
      root.render(<MermaidBlock code={'flowchart TD\n  A --> B'} />);
    });
    const zoomButton = await waitForZoomButton(container);

    act(() => {
      zoomButton.click();
    });
    expect(document.activeElement?.id).toBe(MERMAID_MODAL_CLOSE_BUTTON_ID);

    act(() => {
      document
        .getElementById(MERMAID_MODAL_CLOSE_BUTTON_ID)
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(document.activeElement).toBe(zoomButton);
  });

  it('原本コードをコピーすると、1.5 秒間だけ完了を表示する。', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    await act(async () => {
      root.render(<MermaidBlock code={'flowchart TD\n  A --> B'} />);
    });
    await waitForZoomButton(container);
    const copyButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'コピー',
    )!;

    vi.useFakeTimers();
    await act(async () => {
      copyButton.click();
    });
    await act(async () => {
      vi.advanceTimersByTime(1499);
    });
    expect(copyButton.textContent).toBe('コピー完了');

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(copyButton.textContent).toBe('コピー');
  });

  it('原本コードのコピーに失敗すると、失敗を表示する。', async () => {
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error('拒否。')) },
    });
    await act(async () => {
      root.render(<MermaidBlock code={'flowchart TD\n  A --> B'} />);
    });
    await waitForZoomButton(container);
    const copyButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'コピー',
    )!;

    await act(async () => copyButton.click());

    expect(copyButton.textContent).toBe('コピー失敗');
    expect(copyButton.classList.contains('text-danger')).toBe(true);
  });
});
