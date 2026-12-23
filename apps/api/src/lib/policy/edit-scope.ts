/**
 * 編集を、運用者が指定した保護フォルダの中に限るための判定。
 *
 * 保護フォルダは環境変数 `EDIT_PROTECTED_FOLDERS` に slug で指定し、子孫のフォルダも含める (`lib/policy/site-config.ts`)。
 * 未設定なら制限しない。この場合、D1 は読まない。
 *
 * @module
 */

import { resolveEditProtectedFolders } from './site-config.ts';

/** 判定に使う環境。 */
export interface EditScopeEnv {
  /** D1 データベース。 */
  DB: D1Database;
  /** 保護フォルダの slug のカンマ区切り。 */
  EDIT_PROTECTED_FOLDERS?: string;
}

/**
 * フォルダが、保護フォルダ (またはその子孫) の中にあるかを、D1 の 1 回の問い合わせで判定する。
 *
 * 保護フォルダは、正規の slug か別名で引く。別名でも引くのは、保護フォルダの slug を変えても、
 * 古い slug が別名として残り、保護が外れないようにするためである。
 * フォルダの経路 (`path`) は `/<祖先の ID>/.../<自分の ID>/` の形で、
 * 保護フォルダの経路を前方に持つフォルダが、その子孫である (自分自身を含む)。
 *
 * @param db - D1 データベース。
 * @param folderId - 判定するフォルダの ID。
 * @param slugs - 保護フォルダの slug (正規化済み)。
 * @returns 保護フォルダの中にある場合は `true`。
 * @throws {Error} D1 の参照に失敗した場合。
 */
export async function isFolderWithinProtectedFolders(
  db: D1Database,
  folderId: string,
  slugs: string[],
): Promise<boolean> {
  if (slugs.length === 0) {
    return false;
  }
  const marks = slugs.map((_, index) => `?${index + 2}`).join(', ');
  const row = await db
    .prepare(
      `SELECT 1 AS found
       FROM folders f
       JOIN folders p
         ON (p.slug IN (${marks})
             OR p.id IN (SELECT folder_id FROM folder_aliases WHERE alias_slug IN (${marks})))
       WHERE f.id = ?1
         AND substr(f.path, 1, length(p.path)) = p.path
       LIMIT 1`,
    )
    .bind(folderId, ...slugs)
    .first<{ found: number }>();
  return row !== null;
}

/**
 * 文書の作成と編集が、指定のフォルダで許されるかを判定する。
 *
 * 編集をフォルダで制限していなければ、常に `true` を返し、D1 を読まない。
 * 制限している場合は、フォルダを持たない文書 (`folderId` が `null`) と、保護フォルダの外の文書を拒否する。
 *
 * @param env - 判定に使う環境。
 * @param folderId - 文書が所属するフォルダの ID。所属しない場合は `null`。
 * @returns 許される場合は `true`。
 * @throws {InvalidSiteConfigError} 環境変数の値が不正な場合。
 * @throws {Error} D1 の参照に失敗した場合。
 */
export async function isEditAllowedInFolder(
  env: EditScopeEnv,
  folderId: string | null | undefined,
): Promise<boolean> {
  const slugs = resolveEditProtectedFolders(env);
  if (slugs === null) {
    return true;
  }
  if (!folderId) {
    return false;
  }
  return isFolderWithinProtectedFolders(env.DB, folderId, slugs);
}

/**
 * フォルダの slug (または別名) が、保護フォルダとして指定された slug かを判定する。
 *
 * 保護フォルダがまだ作られていない間に、別の利用者が同じ slug のフォルダを作り、
 * 保護フォルダの座を奪うことを防ぐために使う。
 *
 * @param env - 環境変数。
 * @param slug - 判定する slug。
 * @returns 保護フォルダとして指定されている場合は `true`。制限していない場合は `false`。
 * @throws {InvalidSiteConfigError} 環境変数の値が不正な場合。
 */
export function isReservedProtectedFolderSlug(
  env: { EDIT_PROTECTED_FOLDERS?: string },
  slug: string,
): boolean {
  return (
    resolveEditProtectedFolders(env)?.includes(slug.toLowerCase()) ?? false
  );
}
