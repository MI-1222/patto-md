/** 衝突の印の、開始の行。 */
const CONFLICT_START_PATTERN = /^<{7} /m;

/**
 * 統合した本文の、最初の衝突の印の位置を返す。
 *
 * @param text - 衝突の印を含みうる本文。
 * @returns 開始の行の先頭の位置。印が無ければ `null`。
 */
export function findFirstConflictOffset(text: string): number | null {
  const index = text.search(CONFLICT_START_PATTERN);
  return index === -1 ? null : index;
}

/**
 * 複数行の入力欄で、指定の位置にカーソルを置き、その行が見えるように欄の中をスクロールする。
 *
 * ブラウザは、カーソルを動かしただけでは欄の中をスクロールしない。長い行の折り返しも含めて位置を測るため、
 * 値を指定の位置までに一時的に縮めて、内容の高さを読む。値は、戻る前に元へ戻す。
 * ページはスクロールしない。フォーカスは、呼び出し側が移す。
 *
 * @param textarea - 対象の入力欄。
 * @param offset - 見せる位置 (行の先頭)。
 */
export function revealTextareaOffset(
  textarea: HTMLTextAreaElement,
  offset: number,
): void {
  const { value } = textarea;
  textarea.value = value.slice(0, offset);
  const lineBottom = textarea.scrollHeight;
  textarea.value = value;
  textarea.setSelectionRange(offset, offset);
  // 欄の高さに収まる位置なら先頭から、収まらなければ、上から 3 分の 1 の高さに行を置く。
  textarea.scrollTop =
    lineBottom > textarea.clientHeight
      ? lineBottom - textarea.clientHeight / 3
      : 0;
}
