// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const renderAllMermaidBlocksMock = vi.fn(async () => undefined);
vi.mock('../../mermaid', () => ({
  renderAllMermaidBlocks: () => renderAllMermaidBlocksMock(),
}));

const renderAllMathBlocksMock = vi.fn(async () => undefined);
vi.mock('../../math', () => ({
  MATH_SOURCE_CLASS: 'math-source',
  renderAllMathBlocks: () => renderAllMathBlocksMock(),
}));

const showToastMock = vi.fn();
vi.mock('../lineLinkToast', () => ({
  createLineLinkToast: () => ({ show: showToastMock }),
}));

const cleanupMock = vi.fn();
const initLineNumbersViewerMock = vi.fn(
  (_container: HTMLElement, _onCopySuccess?: (message: string) => void) =>
    cleanupMock,
);
vi.mock('../lineNumbers', () => ({
  initLineNumbersViewer: (
    container: HTMLElement,
    onCopySuccess?: (message: string) => void,
  ) => initLineNumbersViewerMock(container, onCopySuccess),
}));

const cleanupTableOverflowMock = vi.fn();
const initTableOverflowMock = vi.fn(
  (_article: HTMLElement) => cleanupTableOverflowMock,
);
vi.mock('../tableOverflow', () => ({
  initTableOverflow: (article: HTMLElement) => initTableOverflowMock(article),
}));

import { initRenderedArticle } from '../renderedArticle';

describe('描画済みの本文への機能の取り付け', () => {
  let article: HTMLElement;

  beforeEach(() => {
    article = document.createElement('article');
    document.body.appendChild(article);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.clearAllMocks();
  });

  it('本文に行番号リンクを取り付け、取り外す関数を返す。', () => {
    const cleanup = initRenderedArticle(article);

    expect(initLineNumbersViewerMock).toHaveBeenCalledWith(
      article,
      expect.any(Function),
    );
    cleanup();
    expect(cleanupMock).toHaveBeenCalledTimes(1);
  });

  it('本文の表の目印を取り付け、返す関数で取り外す。', () => {
    const cleanup = initRenderedArticle(article);

    expect(initTableOverflowMock).toHaveBeenCalledWith(article);
    cleanup();
    expect(cleanupTableOverflowMock).toHaveBeenCalledTimes(1);
  });

  it('行番号リンクのコピーに成功したら、通知を表示する。', () => {
    initRenderedArticle(article);

    const onCopySuccess = initLineNumbersViewerMock.mock.calls[0][1];
    onCopySuccess?.('コピーしました。');

    expect(showToastMock).toHaveBeenCalledWith('コピーしました。');
  });

  it('Mermaid と数式が無い本文では、どちらの描画も始めない。', () => {
    initRenderedArticle(article);

    expect(renderAllMermaidBlocksMock).not.toHaveBeenCalled();
    expect(renderAllMathBlocksMock).not.toHaveBeenCalled();
  });

  it('Mermaid のブロックがある場合だけ、Mermaid を描画する。', () => {
    article.innerHTML = '<div class="mermaid-block"></div>';

    initRenderedArticle(article);

    expect(renderAllMermaidBlocksMock).toHaveBeenCalledTimes(1);
    expect(renderAllMathBlocksMock).not.toHaveBeenCalled();
  });

  it('数式のブロックがある場合だけ、数式を描画する。', () => {
    article.innerHTML = '<span class="math-source"></span>';

    initRenderedArticle(article);

    expect(renderAllMathBlocksMock).toHaveBeenCalledTimes(1);
    expect(renderAllMermaidBlocksMock).not.toHaveBeenCalled();
  });
});
