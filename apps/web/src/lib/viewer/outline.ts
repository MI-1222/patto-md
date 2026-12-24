/**
 * 閲覧ページの本文の目次を、描画済みの見出しから作る。
 *
 * 本文は Web Worker での描画や数式の描画で後から書き換わるため、Markdown ではなく DOM から作る。
 *
 * @module
 */
import { MATH_TEX_ATTRIBUTE } from '../math/constants';

/** 目次の 1 項目。 */
export interface OutlineItem {
  /** 見出しの `id` (`rehype-slug` が付けた値)。 */
  id: string;
  /** 見出しの段階。 */
  level: 1 | 2 | 3;
  /** 項目に出す文字。 */
  text: string;
}

/** 目次を出すのに必要な見出しの数。 */
const MIN_OUTLINE_ITEMS = 2;

/** 見出しの文字に含めない要素。行番号のアンカーと、脚注の参照の番号。 */
const EXCLUDED_SELECTOR = '.line-anchor, sup:has([data-footnote-ref])';

/**
 * 見出しから、項目に出す文字を取り出す。
 *
 * 数式は、描画の前後で同じ文字になるように TeX の原文を使う。画像は代替テキストにする。
 *
 * @param heading - 見出しの要素。
 * @returns 空白をまとめた文字列。
 */
function readHeadingText(heading: Element): string {
  const copy = heading.cloneNode(true) as Element;
  copy.querySelectorAll(EXCLUDED_SELECTOR).forEach((node) => node.remove());
  copy.querySelectorAll(`[${MATH_TEX_ATTRIBUTE}]`).forEach((node) => {
    node.replaceWith(node.getAttribute(MATH_TEX_ATTRIBUTE) ?? '');
  });
  copy.querySelectorAll('img').forEach((image) => {
    image.replaceWith(image.getAttribute('alt') ?? '');
  });
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * 本文の h1 から h3 で目次を作る。脚注の節の見出しと、題名と重なるため隠している先頭の h1 は含めない。
 *
 * @param container - 本文の `<article>` を含む要素。
 * @returns 目次の項目。見出しが 2 つ未満の場合は空。
 */
export function collectOutline(container: ParentNode): OutlineItem[] {
  const items = Array.from(
    container.querySelectorAll('article :is(h1, h2, h3)'),
  )
    .filter(
      (heading) =>
        heading.id !== '' &&
        !heading.matches('h1[data-title-heading]') &&
        !heading.closest('.footnotes'),
    )
    .map((heading) => ({
      id: heading.id,
      level: Number(heading.tagName.slice(1)) as OutlineItem['level'],
      text: readHeadingText(heading),
    }))
    .filter((item) => item.text !== '');
  return items.length < MIN_OUTLINE_ITEMS ? [] : items;
}

/**
 * 目次で選んだ見出しへ、フォーカスを移す。続けて、リンクの既定の動作で見出しへ移動する。
 *
 * @param id - 見出しの `id`。
 */
export function focusHeading(id: string): void {
  const heading = document.getElementById(id);
  if (!heading) return;
  // 見出しは操作の対象ではないため、Tab キーの移動先には含めない。
  heading.setAttribute('tabindex', '-1');
  heading.focus();
}
