/**
 * 描画済みの本文 (`<article>`) に、閲覧ページの機能を取り付ける処理。
 *
 * サーバーで描画した本文と、ブラウザの Web Worker で描画した本文の、どちらにも同じ処理を適用する。
 *
 * @module
 */

import { MATH_SOURCE_CLASS, renderAllMathBlocks } from '../math';
import { renderAllMermaidBlocks } from '../mermaid';
import { createLineLinkToast } from './lineLinkToast';
import { initLineNumbersViewer } from './lineNumbers';
import { initTableOverflow } from './tableOverflow';

/**
 * 描画済みの本文に、行番号リンク、横にはみ出した表の目印、Mermaid、数式の描画を適用する。
 *
 * 行番号リンクは `article` に付ける。Mermaid と数式は、`article` に限らず、文書 (`document`) 全体の要素を描画する。
 *
 * @param article - 描画済みの本文の要素。
 * @returns 行番号リンクと表の監視を解除するクリーンアップ関数。
 */
export function initRenderedArticle(article: HTMLElement): () => void {
  const lineLinkToast = createLineLinkToast(document);
  const cleanup = initLineNumbersViewer(article, (message) => {
    lineLinkToast.show(message);
  });

  const cleanupTableOverflow = initTableOverflow(article);

  if (document.querySelector('.mermaid-block')) {
    void renderAllMermaidBlocks();
  }

  if (document.querySelector(`.${MATH_SOURCE_CLASS}`)) {
    void renderAllMathBlocks();
  }

  return () => {
    cleanup();
    cleanupTableOverflow();
  };
}
