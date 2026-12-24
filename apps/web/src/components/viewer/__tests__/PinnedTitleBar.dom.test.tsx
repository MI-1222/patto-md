// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { PinnedTitleBar } from '../PinnedTitleBar';
import { DOCUMENT_BODY_CONTAINER_ID } from '../../../lib/viewer/viewerLayout';
import { DocumentHeading } from '../DocumentHeading';
import { DOCUMENT_TITLE_ID } from '../../../lib/ui/elementIds';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('PinnedTitleBar', () => {
  let container: HTMLDivElement;
  let root: Root;
  let observed: Element[];
  let disconnect: ReturnType<typeof vi.fn>;
  let options: IntersectionObserverInit | undefined;
  let notify: (entry: { isIntersecting: boolean; top: number }) => void;

  beforeEach(() => {
    observed = [];
    disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(
          callback: IntersectionObserverCallback,
          init?: IntersectionObserverInit,
        ) {
          options = init;
          notify = ({ isIntersecting, top }) =>
            callback(
              [
                {
                  isIntersecting,
                  boundingClientRect: { top },
                } as IntersectionObserverEntry,
              ],
              this as unknown as IntersectionObserver,
            );
        }
        observe = (element: Element) => observed.push(element);
        disconnect = disconnect;
      },
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  /** 見出しとバーを、閲覧ページと同じ順で描画する。 */
  async function render(): Promise<void> {
    await act(async () => {
      root.render(
        <>
          <DocumentHeading title="設計メモ" />
          <PinnedTitleBar title="設計メモ" />
        </>,
      );
    });
  }

  const findBar = () =>
    container.querySelector<HTMLElement>('[data-pinned-title]')!;

  it('題名の見出しを、ヘッダーの高さを除いた範囲で監視する。', async () => {
    await render();

    expect(observed).toEqual([document.getElementById(DOCUMENT_TITLE_ID)]);
    expect(observed[0].tagName).toBe('H1');
    expect(options?.rootMargin).toBe('-57px 0px 0px 0px');
    expect(findBar().hidden).toBe(true);
  });

  it('題名がヘッダーより上へ出たら固定し、戻ったら隠す。', async () => {
    await render();

    act(() => notify({ isIntersecting: false, top: -40 }));
    expect(findBar().hidden).toBe(false);

    act(() => notify({ isIntersecting: true, top: 80 }));
    expect(findBar().hidden).toBe(true);
  });

  it('目次のボタンは、固定している間だけバーに置く。', async () => {
    const body = document.createElement('div');
    body.id = DOCUMENT_BODY_CONTAINER_ID;
    body.innerHTML = '<article><h2 id="a">一</h2><h2 id="b">二</h2></article>';
    document.body.appendChild(body);
    try {
      await render();
      expect(findBar().querySelector('button')).toBeNull();

      await act(async () => notify({ isIntersecting: false, top: -40 }));
      expect(findBar().querySelector('button')?.textContent).toBe('目次');

      await act(async () => notify({ isIntersecting: true, top: 80 }));
      expect(findBar().querySelector('button')).toBeNull();
    } finally {
      body.remove();
    }
  });

  it('題名の一部がヘッダーの下に見えている間は、固定しない。', async () => {
    await render();

    act(() => notify({ isIntersecting: true, top: 30 }));

    expect(findBar().hidden).toBe(true);
  });

  it('描画したヘッダーの高さに合わせて監視し、固定する位置は rem で指定する。', async () => {
    const header = document.createElement('header');
    header.setAttribute('data-site-header', '');
    vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({
      height: 71,
    } as DOMRect);
    document.body.prepend(header);
    try {
      await render();

      expect(options?.rootMargin).toBe('-71px 0px 0px 0px');
      act(() => notify({ isIntersecting: false, top: 60 }));
      expect(findBar().hidden).toBe(false);
      expect(findBar().classList).toContain('top-[calc(3.5rem+1px)]');
    } finally {
      header.remove();
    }
  });

  it('題名が画面の下に外れている場合は、固定しない。', async () => {
    await render();

    act(() => notify({ isIntersecting: false, top: 900 }));

    expect(findBar().hidden).toBe(true);
  });

  it('題名の文字は読み上げの対象にせず、バーの要素は隠さない。印刷には出さない。', async () => {
    await render();
    act(() => notify({ isIntersecting: false, top: -40 }));

    const bar = findBar();
    expect(bar.hasAttribute('aria-hidden')).toBe(false);
    expect(bar.querySelector('p')?.getAttribute('aria-hidden')).toBe('true');
    expect(bar.querySelector('p')?.textContent).toBe('設計メモ');
    expect(bar.classList).toContain('print:hidden');
  });

  it('アンマウントすると、監視をやめる。', async () => {
    await render();

    await act(async () => {
      root.unmount();
    });

    expect(disconnect).toHaveBeenCalledTimes(1);
    root = createRoot(container);
  });
});
