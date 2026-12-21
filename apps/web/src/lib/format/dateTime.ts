/**
 * 日時を、年月日だけの形式(例: `2024/01/05`)に整形する。
 *
 * `toLocaleDateString` は不正な日時でも例外を投げず `Invalid Date` を返すため、例外の処理は持たない。
 *
 * @param value - ISO 8601 形式の日時文字列。
 * @returns 整形した文字列。
 */
export function formatDate(value: string): string {
  return new Date(value).toLocaleDateString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

/**
 * 日時を、画面に出す短い形式(例: `2024/01/05 9:07`)に整形する。
 *
 * @param value - ISO 8601 形式の日時文字列。
 * @returns 整形した文字列。
 */
export function formatShortDateTime(value: string): string {
  return new Date(value).toLocaleString('ja-JP', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

/**
 * 日時を、秒までの形式(例: `2024/1/5 9:07:03`)に整形する。
 *
 * @param value - ISO 8601 形式の日時文字列。
 * @returns 整形した文字列。読めない値は、そのまま返す。
 */
export function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('ja-JP');
}
