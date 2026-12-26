/**
 * フォルダの設定の保存と削除の完了を、ページの移動をまたいで伝える印。
 *
 * タブごとの `sessionStorage` に、直前の操作と移動先のフォルダを 1 件だけ持つ。
 *
 * @module
 */

/** 完了を伝える操作。 */
export type FolderNotice = 'saved' | 'deleted';

/** 印を保存する `sessionStorage` のキー。 */
export const FOLDER_NOTICE_STORAGE_KEY = 'patto_md_folder_notice';

/**
 * 操作の完了を記録する。保存できないブラウザでは何もしない。
 *
 * @param notice - 完了した操作。
 * @param slug - 移動先のフォルダの slug。
 */
export function markFolderNotice(notice: FolderNotice, slug: string): void {
  try {
    window.sessionStorage.setItem(
      FOLDER_NOTICE_STORAGE_KEY,
      `${notice}:${slug}`,
    );
  } catch (error) {
    console.warn('フォルダの操作の完了の印の保存に失敗。', error);
  }
}

/**
 * 記録した操作の完了を読み、印を消す。
 *
 * @param slug - 表示しているフォルダの slug。
 * @returns 移動した直後の 1 回目なら、完了した操作。記録が無いか、別のフォルダの記録なら `null`。
 */
export function consumeFolderNotice(slug: string): FolderNotice | null {
  try {
    const marked = window.sessionStorage.getItem(FOLDER_NOTICE_STORAGE_KEY);
    const notice = (['saved', 'deleted'] as const).find(
      (candidate) => marked === `${candidate}:${slug}`,
    );
    if (!notice) return null;
    window.sessionStorage.removeItem(FOLDER_NOTICE_STORAGE_KEY);
    return notice;
  } catch (error) {
    console.warn('フォルダの操作の完了の印の読み取りに失敗。', error);
    return null;
  }
}
