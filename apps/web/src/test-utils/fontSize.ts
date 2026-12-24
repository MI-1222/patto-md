/**
 * 要素に効く文字サイズのクラスを調べる補助。
 *
 * @module
 */

/** 文字の大きさを指定する Tailwind CSS のクラス。色の `text-*` は含まない。 */
const FONT_SIZE_CLASS =
  /^text-(?:xs|sm|base|lg|[2-9]?xl|\[[\d.]+(?:px|rem)\])(?:\/.+)?$/;

/**
 * 要素の文字の大きさを決めるクラスを返す。
 *
 * 文字の大きさは親から引き継ぐため、要素自身から順にたどり、最初に指定のある要素のクラスを返す。
 * 画面幅などの条件 (`sm:` など) を付けたクラスは対象にしない。
 *
 * @param element - 調べる要素。
 * @returns 文字の大きさのクラス。どの祖先にも指定が無ければ `null`。
 */
export function findFontSizeClass(element: Element): string | null {
  for (
    let current: Element | null = element;
    current;
    current = current.parentElement
  ) {
    const found = Array.from(current.classList).find((name) =>
      FONT_SIZE_CLASS.test(name),
    );
    if (found) {
      return found;
    }
  }
  return null;
}
