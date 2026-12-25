// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOCUMENT_BODY_CONTAINER_ID } from '../../../lib/viewer/viewerLayout';
import { OutlineMenu } from '../OutlineMenu';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('幅の狭い画面の目次 (`OutlineMenu`)', () => {
  let body: HTMLDivElement;
  let container: HTMLDivElement;
  let outside: HTMLButtonElement;
  let root: Root;

  beforeEach(async () => {
    body = document.createElement('div');
    body.id = DOCUMENT_BODY_CONTAINER_ID;
    body.innerHTML =
      '<article><h2 id="first">はじめ</h2><h2 id="second">次</h2></article>';
    container = document.createElement('div');
    outside = document.createElement('button');
    document.body.append(container, outside, body);
    root = createRoot(container);
    await act(async () => {
      root.render(<OutlineMenu buttonClassName="h-8" />);
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    document.body.replaceChildren();
  });

  const button = () => container.querySelector('button')!;
  const nav = () => container.querySelector('nav')!;
  const open = () => act(async () => button().click());

  it('ボタンは閉じた状態で出し、押すと一覧を開き閉じする。1280px 以上と印刷には出さない。', async () => {
    expect(button().textContent).toBe('目次');
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(button().getAttribute('aria-controls')).toBe(nav().id);
    expect(nav().hidden).toBe(true);
    expect([...container.firstElementChild!.classList]).toEqual(
      expect.arrayContaining(['xl:hidden', 'print:hidden']),
    );

    await open();
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(nav().hidden).toBe(false);
    expect(nav().querySelectorAll('a')).toHaveLength(2);

    await open();
    expect(nav().hidden).toBe(true);
  });

  it('項目を選ぶと一覧を閉じ、見出しへフォーカスを移す。', async () => {
    await open();

    await act(async () => nav().querySelectorAll('a')[1].click());

    expect(nav().hidden).toBe(true);
    expect(document.activeElement?.id).toBe('second');
  });

  it('`Esc` で閉じて、ボタンへフォーカスを戻す。', async () => {
    await open();
    nav().querySelector('a')!.focus();
    const focus = vi.spyOn(button(), 'focus');

    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });

    expect(nav().hidden).toBe(true);
    expect(document.activeElement).toBe(button());
    // スクロールした後に閉じても、ページを動かさない。
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('一覧の外を押すと閉じ、中を押しても閉じない。', async () => {
    await open();
    await act(async () => {
      nav().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(nav().hidden).toBe(false);

    await act(async () => {
      outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(nav().hidden).toBe(true);
  });

  it('フォーカスが一覧の中を移る間は、閉じない。', async () => {
    await open();
    button().focus();

    await act(async () => nav().querySelector('a')!.focus());

    expect(nav().hidden).toBe(false);
  });

  it('フォーカスが外へ移ると閉じる。', async () => {
    await open();
    button().focus();

    await act(async () => outside.focus());

    expect(nav().hidden).toBe(true);
  });

  it('本文を隠している間は何も出さず、戻った後は閉じた状態にする。', async () => {
    await open();

    await act(async () => {
      body.hidden = true;
    });
    expect(container.querySelector('button')).toBeNull();

    await act(async () => {
      body.hidden = false;
    });
    expect(nav().hidden).toBe(true);
  });
});
