/**
 * フォルダのページの表示に使う、純粋な関数と定数。
 *
 * @module
 */
import { validateFolderSlug, type FolderVisibility } from '@patto-md/shared';
import type { FolderTreeState, TreeFolder } from './folderTree';

/** フォルダの公開範囲の表示名。 */
export const FOLDER_VISIBILITY_LABELS: Record<FolderVisibility, string> = {
  public: '全体公開',
  unlisted: '限定公開',
  protected: 'パスコード保護',
};

/** 公開範囲ごとの、選択肢の補足。 */
export const FOLDER_VISIBILITY_HINTS: Record<FolderVisibility, string> = {
  public: '一覧に載り、URLを知る人なら誰でも見られます。',
  unlisted: '一覧には載らず、URLを知る人だけが見られます。',
  protected: 'パスコードを知る人だけが見られます。',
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
 * @param folder - フォルダの情報。
 * @returns 例: `文書 3 件 ・ 子フォルダ 2 件`。子フォルダが無ければ `文書 3 件` だけを返す。
 */
export function describeFolderCounts(folder: TreeFolder): string {
  const counts = [`文書 ${folder.documentCount} 件`];
  if (folder.childCount > 0) {
    counts.push(`子フォルダ ${folder.childCount} 件`);
  }
  return counts.join(' ・ ');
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
 * フォルダのページのパス (`/f/<slug>`) から、slug を取り出す。
 *
 * 末尾のスラッシュは許す。slug は URL 符号化を戻す。形式 (長さと文字種) の検査は、
 * 共有の規則 (`validateFolderSlug`、予約語は許す) に一致し、正規化で変わらない slug だけを受け取る。
 *
 * @param pathname - URL のパス。
 * @returns slug。フォルダのページのパスでない場合や、形式が正しくない場合は `null`。
 */
export function parseFolderSlugFromPath(pathname: string): string | null {
  const match = /^\/f\/([^/]+)\/?$/.exec(pathname);
  if (!match) {
    return null;
  }
  let slug: string;
  try {
    slug = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  return isFolderSlug(slug) ? slug : null;
}

/**
 * フォルダの slug として、長さと文字種が正しいかを判定する。
 *
 * @param slug - 検査する文字列。
 * @returns 正しければ `true`。
 */
export function isFolderSlug(slug: string): boolean {
  const result = validateFolderSlug(slug, { allowReserved: true });
  return result.ok && result.slug === slug;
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

/** フォルダのページの表示。文書の一覧か、所有者向けの設定。 */
export type FolderPageView = 'documents' | 'settings';

/**
 * URL の `view` パラメータの値を、表示にする。
 *
 * @param value - `view` パラメータの値。
 * @returns `settings` のときだけ設定、それ以外は文書。
 */
export function parseFolderView(
  value: string | null | undefined,
): FolderPageView {
  return value === 'settings' ? 'settings' : 'documents';
}

/**
 * 現在のクエリ文字列の `view` だけを差し替えた、新しいクエリ文字列を返す。
 *
 * ほかのパラメータは保つ。文書の表示なら、`view` を消す。
 *
 * @param search - 現在のクエリ文字列(`?` の有無は問わない)。
 * @param view - 表示。
 * @returns 先頭に `?` を付けたクエリ文字列。パラメータが無ければ空文字。
 */
export function withViewQuery(search: string, view: FolderPageView): string {
  const params = new URLSearchParams(search);
  if (view === 'settings') {
    params.set('view', 'settings');
  } else {
    params.delete('view');
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}
