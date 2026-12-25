// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OUTLINE_CLOSED_STORAGE_KEY } from '../../../lib/storage/outlinePreference';
import { DOCUMENT_BODY_CONTAINER_ID } from '../../../lib/viewer/viewerLayout';
import { DocumentOutline } from '../DocumentOutline';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('閲覧ページの横の目次 (`DocumentOutline`)', () => {
  let body: HTMLDivElement;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    body = document.createElement('div');
    body.id = DOCUMENT_BODY_CONTAINER_ID;
    body.innerHTML =
      '<article><h2 id="first">はじめ</h2><h3 id="second">次</h3></article>';
    container = document.createElement('div');
    document.body.append(container, body);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    document.body.replaceChildren();
    window.localStorage.clear();
  });

  const render = () =>
    act(async () => {
      root.render(<DocumentOutline />);
    });
  const links = () =>
    Array.from(container.querySelectorAll('a'), (a) => [
      a.getAttribute('href'),
      a.textContent,
    ]);
  const toggle = () => container.querySelector('button')!;
  const nav = () => container.querySelector('nav')!;

  it('見出しへのリンクを並べ、1280px 以上でだけ、印刷を除いて出す。', async () => {
    await render();

    expect(links()).toEqual([
      ['#first', 'はじめ'],
      ['#second', '次'],
    ]);
    expect(nav().getAttribute('aria-label')).toBe('目次');
    expect([...container.querySelector('aside')!.classList]).toEqual(
      expect.arrayContaining(['hidden', 'xl:block', 'print:hidden']),
    );
  });

  it('閉じると一覧を隠して状態を保存し、次に開いたページでも閉じておく。', async () => {
    await render();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');

    await act(async () => toggle().click());

    expect(nav().hidden).toBe(true);
    expect(toggle().textContent).toBe('目次を開く');
    expect(window.localStorage.getItem(OUTLINE_CLOSED_STORAGE_KEY)).toBe('1');

    await act(async () => root.unmount());
    root = createRoot(container);
    await render();
    expect(nav().hidden).toBe(true);

    await act(async () => toggle().click());
    expect(nav().hidden).toBe(false);
    expect(window.localStorage.getItem(OUTLINE_CLOSED_STORAGE_KEY)).toBeNull();
  });

  it('項目を選ぶと、見出しへフォーカスを移す。', async () => {
    await render();

    await act(async () => container.querySelectorAll('a')[1].click());

    expect(document.activeElement?.id).toBe('second');
  });

  it('本文が後から書き換わると、目次を取り直す。', async () => {
    body.innerHTML = '<article><pre>原文</pre></article>';
    await render();
    expect(container.querySelector('aside')).toBeNull();

    await act(async () => {
      body.querySelector('article')!.innerHTML =
        '<h2 id="x">X</h2><h2 id="y">Y</h2>';
    });

    expect(links()).toEqual([
      ['#x', 'X'],
      ['#y', 'Y'],
    ]);
  });

  it('本文を解析している途中で動き出しても、解析の後に目次を作る。', async () => {
    body.remove();
    const readyState = vi
      .spyOn(document, 'readyState', 'get')
      .mockReturnValue('loading');
    await render();
    expect(container.querySelector('aside')).toBeNull();

    document.body.appendChild(body);
    readyState.mockRestore();
    await act(async () => {
      document.dispatchEvent(new Event('DOMContentLoaded'));
    });

    expect(links()).toHaveLength(2);
  });

  it('本文を隠している間 (変更履歴のタブ) は、出さない。', async () => {
    await render();

    await act(async () => {
      body.hidden = true;
    });
    expect(container.querySelector('aside')).toBeNull();

    await act(async () => {
      body.hidden = false;
    });
    expect(links()).toHaveLength(2);
  });
});
