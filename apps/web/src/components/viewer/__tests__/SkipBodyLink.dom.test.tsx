// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DOCUMENT_AFTER_BODY_ID } from '../../../lib/ui/elementIds';
import { SkipBodyLink } from '../SkipBodyLink';

describe('本文を飛ばすリンク', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
  });

  /** リンクを描画して返す。 */
  const render = () => {
    act(() => root.render(<SkipBodyLink />));
    return container.querySelector('a')!;
  };

  it('本文の後ろの欄を指すリンクを、フォーカスを当てるまで隠して出す。', () => {
    const link = render();

    expect(link.textContent).toBe('本文の後へ');
    expect(link.getAttribute('href')).toBe(`#${DOCUMENT_AFTER_BODY_ID}`);
    expect(link.classList).toContain('sr-only');
    expect(link.classList).toContain('focus:not-sr-only');
  });

  it('押すと、ハッシュを変えずに、本文の後ろの欄へフォーカスを移す。', () => {
    const target = document.createElement('footer');
    target.id = DOCUMENT_AFTER_BODY_ID;
    target.tabIndex = -1;
    document.body.appendChild(target);
    const link = render();
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });

    act(() => {
      link.dispatchEvent(event);
    });

    expect(document.activeElement).toBe(target);
    expect(event.defaultPrevented).toBe(true);
  });
});
