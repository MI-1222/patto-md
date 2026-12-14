import { normalizeMatchKey } from './path.ts';
import type { ImageDestinationRef } from './types.ts';

/**
 * URL を、Markdown のリンク先 (destination) として元の値に戻る形に書き直す。
 *
 * 空白や制御文字を含む場合は山括弧 (`<...>`) で囲む。それ以外は括弧をエスケープして裸のまま書く。
 * どちらの形でも、バックスラッシュ、山括弧、`|` をエスケープし、文字参照として読まれうる `&` を `&amp;` にする。
 * `|` は、表のセルの中で列の区切りとして読まれないようにエスケープする (表の外でも元の値に戻る)。
 * 改行は山括弧の中に書けないため、パーセントエンコードする。
 *
 * @param url - 書き出す URL (エスケープや文字参照を解いた値)。
 * @returns リンク先の記述。
 */
export function serializeMarkdownDestination(url: string): string {
  const escaped = url
    .replace(/\\/g, '\\\\')
    .replace(/[<>|]/g, '\\$&')
    .replace(/&(?=#\d+;|#[xX][0-9a-fA-F]+;|[A-Za-z][A-Za-z0-9]*;)/g, '&amp;')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A');

  // 空白、制御文字、空の URL は、山括弧で囲まないとリンク先として読まれない。
  if (escaped.length === 0 || /[\s\u0000-\u001f\u007f]/.test(escaped)) {
    return `<${escaped}>`;
  }
  return escaped.replace(/[()]/g, '\\$&');
}

/**
 * Markdown生テキスト内の画像URL文字列を置換する。
 *
 * 解析時に記録したリンク先の原文での範囲 (`destinationRange`) だけを書き換える。
 * 山括弧、title、エスケープ、文字参照を含む書き方でも、範囲はトークンから求めるため一致の検索に頼らない。
 * alt、本文、コードの中の同じ文字列や、画像ではないリンクのリンク先は書き換えない。
 * 参照形式の画像は、参照の定義のリンク先を書き換える。複数の画像が同じ定義を参照する場合は 1 回だけ書き換える。
 * 範囲を持たない参照 (`parseMarkdown` と `scanImageReferences` 以外で作った参照) は書き換えない。
 *
 * @param content - 原本Markdown生テキスト (`imageRefs` を抽出したときと同じ文字列)。
 * @param imageRefs - 抽出された画像参照情報一覧。
 * @param urlMap - 置換先URLマップ(キー: `normalizeMatchKey(cleanPath)`)。元の URL のクエリとハッシュは置換先の末尾に付け直す。
 *   公開済みの画像の配信パスの参照 (`hostedAssetRefs`) は、`cleanPath` がクエリとハッシュを含み、`queryParams` が空である。
 * @returns 画像URLが置換されたMarkdownテキスト。
 */
export function replaceMarkdownImageUrls(
  content: string,
  imageRefs: readonly ImageDestinationRef[],
  urlMap: ReadonlyMap<string, string>,
): string {
  /** 書き換える範囲と、その位置に書くリンク先。キーは範囲の開始位置。 */
  const replacements = new Map<number, { end: number; destination: string }>();

  for (const ref of imageRefs) {
    const replacement = urlMap.get(normalizeMatchKey(ref.cleanPath));
    const range = ref.destinationRange;
    if (
      !replacement ||
      !range ||
      range.start < 0 ||
      range.end > content.length ||
      range.start >= range.end ||
      replacements.has(range.start)
    ) {
      continue;
    }

    replacements.set(range.start, {
      end: range.end,
      destination: serializeMarkdownDestination(
        `${replacement}${ref.queryParams}`,
      ),
    });
  }

  // 前方から、変えない部分と書き換えた部分を順につなぐ。
  // 範囲ごとに本文全体を作り直すと、画像の数と本文の長さの積に比例した時間がかかる。
  const parts: string[] = [];
  let cursor = 0;
  const starts = Array.from(replacements.keys()).sort((a, b) => a - b);
  for (const start of starts) {
    const { end, destination } = replacements.get(start)!;
    if (start < cursor) {
      continue;
    }
    parts.push(content.slice(cursor, start), destination);
    cursor = end;
  }
  parts.push(content.slice(cursor));

  return parts.join('');
}
