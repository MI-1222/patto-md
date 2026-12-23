/**
 * D1 が投げるエラーの種類の判定。
 *
 * D1 のエラーは種類を表すコードを持たないため、メッセージの断片で判定する。
 * `isForeignKeyError` は、フォルダの操作と、文書の所属先を書き込む経路 (作成、更新、整理) で共有する。
 *
 * @module
 */

/** フォルダの slug と別名の重複を表す、D1 のエラーメッセージの断片。 */
const SLUG_CONFLICT_MESSAGES = [
  'UNIQUE constraint failed: folders.slug',
  'UNIQUE constraint failed: folder_aliases.alias_slug',
  'conflicts with an existing folder alias',
  'conflicts with an existing folder slug',
] as const;

/**
 * D1 のエラーが、slug または別名の重複によるものかを判定する。
 *
 * @param error - 捕捉したエラー。
 * @returns slug または別名の重複の場合は `true`。
 */
export function isSlugConflictError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return SLUG_CONFLICT_MESSAGES.some((fragment) => message.includes(fragment));
}

/**
 * 外部キー制約の違反を表すエラーかを判定する。
 *
 * @param error - 捕捉したエラー。
 * @returns 外部キー制約の違反の場合は `true`。
 */
export function isForeignKeyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /FOREIGN KEY constraint failed/i.test(message);
}
