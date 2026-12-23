/** 1 KiB あたりのバイト数。 */
const BYTES_PER_KIB = 1024;

/**
 * ファイルサイズを人間が読みやすい形式に変換する。
 *
 * 1 KiB 未満は `B`、1 MiB 未満は `KB`、それ以上は `MB` で示す。KB と MB は小数第 1 位までとする。
 *
 * @param bytes - バイト数。
 * @returns 整形した文字列(例: `1.2 MB`)。
 */
export function formatFileSize(bytes: number): string {
  if (bytes < BYTES_PER_KIB) {
    return `${bytes} B`;
  }
  const kib = bytes / BYTES_PER_KIB;
  if (kib < BYTES_PER_KIB) {
    return `${kib.toFixed(1)} KB`;
  }
  return `${(kib / BYTES_PER_KIB).toFixed(1)} MB`;
}
