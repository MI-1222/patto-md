/** 表や一覧の行で、タグを個別に出す件数の既定値。 */
export const DEFAULT_VISIBLE_TAG_COUNT = 3;

/** 畳んだタグの表示用データ。 */
export interface FoldedTags {
  /** 個別に出すタグ。 */
  visible: string[];
  /** 畳んだタグの件数。畳まないときは 0。 */
  hiddenCount: number;
}

/**
 * タグを、先頭の数件と「ほか N 件」に畳む。
 *
 * 畳むのは、1 件だけが隠れるときを除く。「ほか 1 件」と出すより、そのタグを出した方が場所を取らず、分かりやすいためである。
 *
 * @param tags - タグの一覧。未指定は空として扱う。
 * @param maxVisible - 個別に出す最大件数。
 * @returns 個別に出すタグと、畳んだ件数。
 */
export function foldTags(
  tags: readonly string[] | undefined,
  maxVisible: number = DEFAULT_VISIBLE_TAG_COUNT,
): FoldedTags {
  const all = tags ?? [];
  const hidden = all.length - maxVisible;
  if (hidden <= 1) return { visible: [...all], hiddenCount: 0 };
  return { visible: all.slice(0, maxVisible), hiddenCount: hidden };
}
