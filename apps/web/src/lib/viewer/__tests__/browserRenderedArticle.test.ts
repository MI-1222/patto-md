// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASSET_BASE_URL_ATTRIBUTE,
  BROWSER_RENDER_ATTRIBUTE,
  DOCUMENT_TITLE_ATTRIBUTE,
  RENDER_FAILED_MESSAGE,
  RENDERING_MESSAGE,
  isBrowserRenderPending,
  mountBrowserRender,
} from '../browserRenderedArticle';
import type { BrowserRenderJob } from '../../markdown/browserRenderClient';

/** ブラウザでの描画を待つ状態の `<article>` を作る。 */
function createPendingArticle(source: string, assetBaseUrl?: string) {
  const article = document.createElement('article');
  article.setAttribute(BROWSER_RENDER_ATTRIBUTE, 'browser');
  if (assetBaseUrl !== undefined) {
    article.setAttribute(ASSET_BASE_URL_ATTRIBUTE, assetBaseUrl);
  }
  const status = document.createElement('p');
  status.setAttribute('data-render-status', '');
  const pre = document.createElement('pre');
  pre.setAttribute('data-render-source', '');
  pre.textContent = source;
  article.append(status, pre);
  return article;
}

/** 結果を手元で決められる描画の仕事を作る。 */
function createJob(result: Promise<string>): BrowserRenderJob {
  return { result, cancel: vi.fn() };
}

describe('ブラウザでの描画の差し替え (`mountBrowserRender`)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('原文を渡して描画し、中身を HTML に差し替え、待ちの印を外すことに成功。', async () => {
    const article = createPendingArticle('# 題\n', 'https://api.example.test');
    const startRender = vi.fn(() => createJob(Promise.resolve('<h1>題</h1>')));

    const mounted = await mountBrowserRender(article, { startRender });

    expect(mounted).toBe(true);
    expect(startRender).toHaveBeenCalledWith('# 題\n', {
      assetBaseUrl: 'https://api.example.test',
    });
    expect(article.innerHTML).toBe('<h1>題</h1>');
    expect(isBrowserRenderPending(article)).toBe(false);
  });

  it('タイトルの属性を、描画へ渡すことに成功。', async () => {
    const article = createPendingArticle('# 題\n');
    article.setAttribute(DOCUMENT_TITLE_ATTRIBUTE, '題');
    const startRender = vi.fn(() => createJob(Promise.resolve('<h1>題</h1>')));

    await mountBrowserRender(article, { startRender });

    expect(startRender).toHaveBeenCalledWith('# 題\n', {
      assetBaseUrl: undefined,
      documentTitle: '題',
    });
  });

  it('API のベース URL の属性が無い場合は、未指定で描画することに成功。', async () => {
    const article = createPendingArticle('x');
    const startRender = vi.fn(() => createJob(Promise.resolve('<p>x</p>')));

    await mountBrowserRender(article, { startRender });

    expect(startRender).toHaveBeenCalledWith('x', { assetBaseUrl: undefined });
  });

  it('描画の間は、状況の要素に描画中の文言を示すことに成功。', async () => {
    const article = createPendingArticle('x');
    let resolveHtml: (html: string) => void = () => {};
    const startRender = () =>
      createJob(
        new Promise<string>((resolve) => {
          resolveHtml = resolve;
        }),
      );

    const mounting = mountBrowserRender(article, { startRender });
    expect(article.querySelector('[data-render-status]')?.textContent).toBe(
      RENDERING_MESSAGE,
    );
    resolveHtml('<p>x</p>');
    await mounting;
  });

  it('描画に失敗した場合は、原文を残し、失敗の文言を示して `false` を返すことに成功。', async () => {
    const article = createPendingArticle('> '.repeat(3));
    const startRender = () =>
      createJob(Promise.reject(new Error('スタックの溢れ')));

    const mounted = await mountBrowserRender(article, { startRender });

    expect(mounted).toBe(false);
    expect(article.querySelector('[data-render-status]')?.textContent).toBe(
      RENDER_FAILED_MESSAGE,
    );
    expect(article.querySelector('[data-render-source]')?.textContent).toBe(
      '> > > ',
    );
    expect(isBrowserRenderPending(article)).toBe(true);
  });

  it('原文の要素が無い場合は、何もせず `false` を返すことに成功。', async () => {
    const article = document.createElement('article');
    const startRender = vi.fn();

    const mounted = await mountBrowserRender(article, { startRender });

    expect(mounted).toBe(false);
    expect(startRender).not.toHaveBeenCalled();
  });

  it('待ちの印が無い `<article>` は、待ちの状態ではないと判定することに成功。', () => {
    expect(isBrowserRenderPending(document.createElement('article'))).toBe(
      false,
    );
  });
});
