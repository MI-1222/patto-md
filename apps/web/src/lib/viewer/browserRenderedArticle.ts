/**
 * サーバーで描画しなかった本文を、ブラウザで描画して差し替える制御。
 *
 * サーバーは、大きい文書と深い入れ子の文書では、本文の描画を行わず、原文の要素 (`SOURCE_SELECTOR`) と
 * 状況の要素 (`STATUS_SELECTOR`) を持つ `<article>` を返す。ここで原文を取り出し、Web Worker で描画した HTML に差し替える。
 * 描画に失敗した場合は、原文の表示を残して、状況の要素にその旨を示す。
 *
 * @module
 */

import {
  startBrowserRender,
  type BrowserRenderJob,
} from '../markdown/browserRenderClient';

/** 描画をブラウザで行う `<article>` に付ける、データ属性の名前と値。 */
export const BROWSER_RENDER_ATTRIBUTE = 'data-render-placement';

/** 画像のパスに前置する API のベース URL を持つ、データ属性の名前。 */
export const ASSET_BASE_URL_ATTRIBUTE = 'data-asset-base-url';

/** 画面が本文の上に出すタイトルを持つ、データ属性の名前。 */
export const DOCUMENT_TITLE_ATTRIBUTE = 'data-document-title';

/** 原文を持つ要素に付ける、データ属性の名前。 */
export const SOURCE_ATTRIBUTE = 'data-render-source';

/** 描画の状況を示す要素に付ける、データ属性の名前。 */
export const STATUS_ATTRIBUTE = 'data-render-status';

/** 原文を持つ要素のセレクタ。 */
export const SOURCE_SELECTOR = `[${SOURCE_ATTRIBUTE}]`;

/** 描画の状況を示す要素のセレクタ。 */
export const STATUS_SELECTOR = `[${STATUS_ATTRIBUTE}]`;

/** サーバーが原文を返した時点で示す文言。スクリプトが動かない環境では、この文言のまま残る。 */
export const ORIGINAL_TEXT_MESSAGE = '原文を表示しています。';

/** 描画の途中に示す文言。 */
export const RENDERING_MESSAGE = '本文を描画しています。';

/** 描画に失敗したときに示す文言。 */
export const RENDER_FAILED_MESSAGE =
  '本文を描画できなかったため、原文を表示しています。';

/** 描画の依存。テストで差し替える。 */
export interface MountBrowserRenderDependencies {
  /** 描画を始める。 */
  startRender?: (
    markdown: string,
    options: { assetBaseUrl?: string; documentTitle?: string },
  ) => BrowserRenderJob;
}

/**
 * `<article>` が、ブラウザでの描画を待つ状態かを返す。
 *
 * @param article - 本文の要素。
 * @returns ブラウザでの描画を待つ場合は `true`。
 */
export function isBrowserRenderPending(article: HTMLElement): boolean {
  return article.getAttribute(BROWSER_RENDER_ATTRIBUTE) === 'browser';
}

/**
 * 原文を Web Worker で描画し、`<article>` の中身を差し替える。
 *
 * 描画に成功すると、中身をサニタイズ済みの HTML に置き換え、ブラウザでの描画を待つ印の属性を外す。
 * 失敗した場合は、中身を変えず、状況の要素に失敗を示す。
 *
 * @param article - 本文の要素。
 * @param dependencies - 差し替え可能な依存。
 * @returns 描画して差し替えたときは `true`、失敗して原文を残したときは `false`。
 */
export async function mountBrowserRender(
  article: HTMLElement,
  dependencies: MountBrowserRenderDependencies = {},
): Promise<boolean> {
  const startRender = dependencies.startRender ?? startBrowserRender;
  const status = article.querySelector<HTMLElement>(STATUS_SELECTOR);
  const source = article.querySelector<HTMLElement>(SOURCE_SELECTOR);
  if (source === null) {
    return false;
  }

  if (status !== null) {
    status.textContent = RENDERING_MESSAGE;
  }
  try {
    const assetBaseUrl =
      article.getAttribute(ASSET_BASE_URL_ATTRIBUTE) ?? undefined;
    const documentTitle =
      article.getAttribute(DOCUMENT_TITLE_ATTRIBUTE) ?? undefined;
    const html = await startRender(source.textContent ?? '', {
      assetBaseUrl,
      documentTitle,
    }).result;
    article.innerHTML = html;
    article.removeAttribute(BROWSER_RENDER_ATTRIBUTE);
    return true;
  } catch (error) {
    console.error('本文のブラウザでの描画に失敗:', error);
    if (status !== null) {
      status.textContent = RENDER_FAILED_MESSAGE;
    }
    return false;
  }
}
