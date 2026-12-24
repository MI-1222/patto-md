/**
 * 閲覧ページの横の目次を閉じたかを、ブラウザに保存する。
 *
 * @module
 */

/** `localStorage` の保存キー名。閉じている間だけ値を持つ。 */
export const OUTLINE_CLOSED_STORAGE_KEY = 'patto_md_outline_closed';

/**
 * 横の目次を開いて出すかを返す。保存を読めない場合は開く。
 *
 * @returns 開いて出す場合は `true`。
 */
export function isOutlineOpen(): boolean {
  try {
    return window.localStorage.getItem(OUTLINE_CLOSED_STORAGE_KEY) === null;
  } catch (error) {
    console.warn('localStorage からの目次の状態の読み込みに失敗。', error);
    return true;
  }
}

/**
 * 横の目次の開閉を保存する。
 *
 * @param isOpen - 開いているか。
 */
export function saveOutlineOpen(isOpen: boolean): void {
  try {
    if (isOpen) {
      window.localStorage.removeItem(OUTLINE_CLOSED_STORAGE_KEY);
    } else {
      window.localStorage.setItem(OUTLINE_CLOSED_STORAGE_KEY, '1');
    }
  } catch (error) {
    console.warn('localStorage への目次の状態の保存に失敗。', error);
  }
}
