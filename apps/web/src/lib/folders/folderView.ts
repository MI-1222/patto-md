/**
 * フォルダのページの表示に使う、純粋な関数と定数。
 */
import type { FolderVisibility } from '@patto-md/shared';
import type { FolderTreeState, TreeFolder } from './folderTree';

/** フォルダの公開範囲の表示名。 */
export const FOLDER_VISIBILITY_LABELS: Record<FolderVisibility, string> = {
  public: '全体公開',
  unlisted: '限定公開',
  protected: 'パスコード保護',
};

/**
 * 根から指定のフォルダまでの経路を返す。
 *
 * 読み込み済みの子だけをたどる。読み込んでいないフォルダは見つからない。
 *
 * @param state - ツリーの状態。
 * @param folderId - 経路の終点のフォルダの ID。
 * @returns 根から終点までのフォルダ。ツリーにない場合は `null`。
 */
export function findFolderPath(
  state: FolderTreeState,
  folderId: string,
): TreeFolder[] | null {
  const visit = (
    currentId: string,
    trail: TreeFolder[],
  ): TreeFolder[] | null => {
    const entry = state.entries[currentId];
    if (!entry) return null;
    const next = [...trail, entry.folder];
    if (currentId === folderId) return next;
    for (const childId of entry.childIds) {
      const found = visit(childId, next);
      if (found) return found;
    }
    return null;
  };
  return visit(state.rootId, []);
}

/**
 * 文書と子フォルダの件数を、1 行の文字列にする。
 *
 * 文書の件数が不明(`null`)なときは、文書を省く。件数がどちらも無ければ `null` を返す。
 *
 * @param folder - フォルダの情報。
 * @returns 例: `文書 3 件 ・ 子フォルダ 2 件`。出すものが無ければ `null`。
 */
export function describeFolderCounts(folder: TreeFolder): string | null {
  const counts: string[] = [];
  if (folder.documentCount !== null) {
    counts.push(`文書 ${folder.documentCount} 件`);
  }
  if (folder.childCount > 0) {
    counts.push(`子フォルダ ${folder.childCount} 件`);
  }
  return counts.length > 0 ? counts.join(' ・ ') : null;
}

/**
 * フォルダのページのパスを返す。
 *
 * @param slug - フォルダの slug。
 * @returns `/f/<slug>`。slug は URL 用に符号化する。
 */
export function buildFolderPath(slug: string): string {
  return `/f/${encodeURIComponent(slug)}`;
}

/**
 * 現在のクエリ文字列の `tag` だけを差し替えた、新しいクエリ文字列を返す。
 *
 * ほかのパラメータは保つ。タグの式が空なら、`tag` を消す。
 *
 * @param search - 現在のクエリ文字列(`?` の有無は問わない)。
 * @param tagQuery - タグの絞り込みの式。空なら `tag` を消す。
 * @returns 先頭に `?` を付けたクエリ文字列。パラメータが無ければ空文字。
 */
export function withTagQuery(search: string, tagQuery: string): string {
  const params = new URLSearchParams(search);
  if (tagQuery) {
    params.set('tag', tagQuery);
  } else {
    params.delete('tag');
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}
