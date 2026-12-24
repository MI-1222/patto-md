/**
 * 公開した直後であることを、閲覧ページへの移動をまたいで伝える印。
 *
 * タブごとの `sessionStorage` に、直前に公開した文書の ID を 1 件だけ持つ。
 *
 * @module
 */

/** 印を保存する `sessionStorage` のキー。 */
export const PUBLISHED_MARKER_STORAGE_KEY = 'patto_md_just_published';

/**
 * 文書を公開した直後であることを記録する。
 * 保存できないブラウザでは何もせず、公開の処理は続ける。
 *
 * @param documentId - 公開した文書の ID。
 */
export function markPublished(documentId: string): void {
  try {
    window.sessionStorage.setItem(PUBLISHED_MARKER_STORAGE_KEY, documentId);
  } catch (error) {
    console.warn('公開直後の印の保存に失敗。', error);
  }
}

/**
 * 文書を公開した直後かを調べ、直後であれば印を消す。
 *
 * @param documentId - 表示している文書の ID。
 * @returns 公開した直後の 1 回目なら `true`。
 */
export function consumePublishedMarker(documentId: string): boolean {
  try {
    const marked = window.sessionStorage.getItem(PUBLISHED_MARKER_STORAGE_KEY);
    if (marked !== documentId) {
      return false;
    }
    window.sessionStorage.removeItem(PUBLISHED_MARKER_STORAGE_KEY);
    return true;
  } catch (error) {
    console.warn('公開直後の印の読み取りに失敗。', error);
    return false;
  }
}
