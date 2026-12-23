// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModalShell, type ModalShellProps } from '../ModalShell';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('モーダルの外枠 (`ModalShell`)', () => {
  let opener: HTMLButtonElement;
  let container: HTMLDivElement;
  let root: Root;
  const onClose = vi.fn();

  const render = (props: Partial<ModalShellProps> = {}) =>
    act(async () => {
      root.render(
        <ModalShell labelledBy="title" onClose={onClose} {...props}>
          <div>
            <h2 id="title">見出し</h2>
            <input id="name" />
          </div>
        </ModalShell>,
      );
    });
  const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]')!;
  const pressEscape = (init: KeyboardEventInit = {}) =>
    act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', ...init }),
      );
    });
  const mouse = (type: string, target: Element) =>
    act(async () => {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true }));
    });

  beforeEach(() => {
    onClose.mockReset();
    opener = document.createElement('button');
    container = document.createElement('div');
    document.body.append(opener, container);
    opener.focus();
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    opener.remove();
    container.remove();
  });

  it('指定した要素へフォーカスを移し、背景を不活性にする。閉じると元へ戻す。', async () => {
    await render({ initialFocusSelectors: ['#missing', '#name'] });
    expect(document.activeElement?.id).toBe('name');
    expect(opener.hasAttribute('inert')).toBe(true);

    await act(async () => {
      root.render(null);
    });

    expect(opener.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('Esc キーで閉じる。日本語の変換中と送信中は閉じない。', async () => {
    await render({ isBusy: true });
    await pressEscape();
    await render();
    await pressEscape({ isComposing: true });
    expect(onClose).not.toHaveBeenCalled();

    await pressEscape();

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('背景を押して離すと閉じる。中で押して背景で離した場合と、送信中は閉じない。', async () => {
    await render();
    await mouse('mousedown', dialog().querySelector('input')!);
    await mouse('click', dialog());
    await render({ isBusy: true });
    await mouse('mousedown', dialog());
    await mouse('click', dialog());
    expect(onClose).not.toHaveBeenCalled();

    await render();
    await mouse('mousedown', dialog());
    await mouse('click', dialog());

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('背景では閉じない指定の場合は、Esc キーだけで閉じる。', async () => {
    await render({ closeOnBackdrop: false });
    await mouse('mousedown', dialog());
    await mouse('click', dialog());
    expect(onClose).not.toHaveBeenCalled();

    await pressEscape();

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
