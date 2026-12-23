/**
 * `DocumentActionBar` のテストで使う、文書の ID、トークン、見えている文言の取り出し。
 */

/** テスト用のドキュメント ID。 */
export const DOCUMENT_ID = 'doc123456789';

/** テスト用の管理トークン (作成者の権限)。 */
export const EDIT_TOKEN = `pt_edt_${'x'.repeat(43)}`;

/** テスト用の修正トークン (共同編集の権限)。 */
export const MODIFY_TOKEN = `pt_mod_${'y'.repeat(43)}`;

/**
 * ボタンの中で、見えている文言を取り出す。
 *
 * `invisible` の要素の中の文言は、場所を取るだけで見えないため除く。
 *
 * @param element - 対象のボタン。
 * @returns 見えている文言。
 */
export function getVisibleLabel(element: Element | null | undefined): string {
  return Array.from(element?.querySelectorAll('span') ?? [])
    .filter((span) => span.children.length === 0 && !span.closest('.invisible'))
    .map((span) => span.textContent ?? '')
    .join('');
}
