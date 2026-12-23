/**
 * クエリ文字列を読むスキーマが共有する前処理。
 *
 * @module
 */

/**
 * クエリ文字列の項目を、空文字列を未指定として扱いながら読むための前処理。
 * 他の絞り込みの値と同じく、指定のない項目は結果に含めない。
 */
export function emptyToUndefined(value: unknown): unknown {
  return value === '' ? undefined : value;
}
