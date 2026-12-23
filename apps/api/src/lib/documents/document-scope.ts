/**
 * 文書の一覧が使う、対象の文書を絞る条件。
 *
 * 同じ範囲の文書を数える処理でも使えるよう、一覧のルートから取り出した。
 *
 * @module
 */

import { type FolderRecord, getSubtreePathRange } from '@patto-md/shared';

/** 所有者の文書に絞るときの、ログイン中の利用者の識別。 */
export interface ScopeOwner {
  provider: string;
  providerUserId: string;
}

/** 文書を絞る条件の入力。 */
export interface DocumentScopeOptions {
  /** 指定すると、この利用者の文書 (削除済みを除く) に絞る。公開状態と期限は問わない。 */
  mineUser: ScopeOwner | null;
  /** ID を指定した一覧の ID 群。空なら ID では絞らない。`mineUser` を指定した場合は使わない。 */
  targetIds: readonly string[];
  /** 絞り込み先のフォルダ。指定しなければ、フォルダでは絞らない。 */
  folder: FolderRecord | null;
  /** 呼び出し元が `folder` の管理者か。管理者には、公開範囲によらず文書を含める。 */
  isFolderAdmin: boolean;
  /**
   * `folder` の子孫のフォルダの文書も含める場合の指定。含めない場合は省くか `null`。
   * `showAll` は、子孫のフォルダをすべて対象にするか (フォルダの所有者と、自分の文書の一覧)。
   * `includeBoundary` は、`folder` と同じパスコードの境界を持つ保護のフォルダも対象にするか (パスコードを通した閲覧者)。
   * どちらでもなければ、実効の公開範囲が公開のフォルダだけを対象にする。
   * `showAll` でなければ、子孫のフォルダの文書は、管理者にも公開の文書だけを含める。
   */
  descendants?: { showAll: boolean; includeBoundary: boolean } | null;
  /** 題名に含まれる文字列。指定すると、題名にこの文字列を含む文書に絞る (ASCII の英字の大文字と小文字は区別しない)。 */
  titleQuery?: string;
  /** 期限の判定に使う現在の日時 (ISO 8601 文字列)。 */
  nowIso: string;
}

/** 組み立てた条件と、`?` に先頭から順に束縛する値。文書の表の別名は `d` である。 */
export interface DocumentScope {
  where: string;
  params: unknown[];
}

/**
 * 文書を絞る `WHERE` 句の条件を組み立てる。
 *
 * - `mineUser` あり: その利用者の、削除済みでない文書。
 * - ID の指定あり: 公開中で期限内の、指定した ID の文書。フォルダを指定しなければ、パスコード保護のフォルダの文書を除く。
 * - それ以外: 公開中で期限内の文書。フォルダ管理者でなければ、公開範囲が `public` のものだけ。
 *   フォルダを指定しなければ、公開でないフォルダの文書を除く。
 * - `folder` あり: そのフォルダの文書に絞る (上の条件と AND)。`descendants` があれば、見せてよい子孫のフォルダの文書も含める。
 * - `titleQuery` あり: 題名にその文字列を含む文書に絞る (上の条件と AND)。`LIKE` の記号や長さの制限を避けるため、`instr` で照合する。
 *
 * パスコード保護のフォルダの閲覧認証と、管理者の判定は、呼び出し側が済ませてから渡す。
 * パスコード保護の文書のタグを伏せる条件は含まない。タグを照合や集計に使う呼び出し側が、`mineUser` なしのときに足す。
 *
 * @param options - 絞り込みの入力。
 * @returns 条件と束縛値。
 */
export function buildDocumentScope(
  options: DocumentScopeOptions,
): DocumentScope {
  const { mineUser, targetIds, folder, isFolderAdmin, nowIso } = options;
  let where: string;
  const params: unknown[] = [];

  if (mineUser) {
    where =
      "d.owner_user_id = ? AND d.owner_provider = ? AND d.status != 'deleted'";
    params.push(mineUser.providerUserId, mineUser.provider);
  } else {
    where =
      "d.status = 'published' AND (d.expires_at IS NULL OR d.expires_at > ?)";
    params.push(nowIso);

    if (targetIds.length > 0) {
      // D1 は 1 クエリの bind 変数を 100 個までに制限するため、ID 群は JSON 配列の 1 個にまとめる。
      where += ' AND d.id IN (SELECT value FROM json_each(?))';
      params.push(JSON.stringify(targetIds));
      if (!folder) {
        // パスコード保護のフォルダの文書は、ID を指定しても一覧に出さない。
        where += ` AND (d.folder_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM folders f WHERE f.id = d.folder_id AND f.effective_visibility = 'protected'))`;
      }
    } else {
      if (!isFolderAdmin) {
        where += " AND d.visibility = 'public'";
      } else if (
        folder &&
        options.descendants &&
        !options.descendants.showAll
      ) {
        // 管理者の権限が及ぶのは、指定したフォルダだけである (管理用トークンはフォルダごとに照合する)。
        // 子孫のフォルダの文書は、公開のものだけを含める。
        where += " AND (d.folder_id = ? OR d.visibility = 'public')";
        params.push(folder.id);
      }
      if (!folder) {
        // 実効の公開範囲が公開でないフォルダ (限定公開、パスコード保護、それらの子孫) の文書は、全体の一覧に出さない。
        where += ` AND (d.folder_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM folders f WHERE f.id = d.folder_id AND f.effective_visibility != 'public'))`;
      }
    }
  }

  if (folder && options.descendants) {
    // 経路の範囲検索で、自分と子孫のフォルダを引く。見せてよいフォルダに絞る。
    const range = getSubtreePathRange(folder.path);
    const restrictions: string[] = [];
    const restrictionParams: unknown[] = [];
    if (!options.descendants.showAll) {
      restrictions.push('f.id = ?', "f.effective_visibility = 'public'");
      restrictionParams.push(folder.id);
      if (options.descendants.includeBoundary && folder.access_root_id) {
        restrictions.push(
          "(f.effective_visibility = 'protected' AND f.access_root_id = ?)",
        );
        restrictionParams.push(folder.access_root_id);
      }
    }
    where += ` AND d.folder_id IN (
      SELECT f.id FROM folders f WHERE f.path >= ? AND f.path < ?${
        restrictions.length > 0 ? ` AND (${restrictions.join(' OR ')})` : ''
      })`;
    params.push(range.lower, range.upper, ...restrictionParams);
  } else if (folder) {
    where += ' AND d.folder_id = ?';
    params.push(folder.id);
  }

  if (options.titleQuery) {
    where += ' AND instr(lower(d.title), lower(?)) > 0';
    params.push(options.titleQuery);
  }

  return { where, params };
}
