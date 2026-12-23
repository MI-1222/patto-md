/**
 * OGP や文書の概要に使う、Markdown 本文の要約テキストの抽出。
 * 描画のパイプライン (`renderer.ts`) に依存しないため、描画を使わない経路から import できる。
 *
 * @module
 */

/** バッククォートで囲んだコードブロックの走査用正規表現。開始行は行頭 (インデント 3 つまで) に置き、情報文字列にバッククォートを含めない。閉じる行が無ければ末尾までを対象にする。 */
const BACKTICK_FENCED_CODE_PATTERN =
  /^ {0,3}(`{3,})[^`\n]*\n[\s\S]*?(?:^ {0,3}\1`*[ \t]*$|(?![\s\S]))/gm;

/** チルダで囲んだコードブロックの走査用正規表現。 */
const TILDE_FENCED_CODE_PATTERN =
  /^ {0,3}(~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1~*[ \t]*$|(?![\s\S]))/gm;

/** 行内コードの走査用正規表現。同じ長さのバッククォートの並びで囲んだ範囲を 1 つの行内コードとする。 */
const INLINE_CODE_PATTERN = /(?<!`)(`+)(?!`)([\s\S]+?)(?<!`)\1(?!`)/g;

/** 退避した行内コードの内容を、本文中で指す記号の走査用正規表現。私用領域の文字で挟み、Markdown の記法と衝突させない。 */
const INLINE_CODE_PLACEHOLDER_PATTERN = /\uE000(\d+)\uE001/g;

/**
 * 行内コードの内容を取り出す。
 *
 * 改行は空白に置き換える。前後が空白で、空白だけではない場合は、区切りとの間に入れた空白を 1 つずつ除く。
 *
 * @param content - 区切りの内側。
 * @returns 行内コードの内容。
 */
function unwrapInlineCode(content: string): string {
  const flattened = content.replace(/\r?\n/g, ' ');
  if (
    flattened.length > 2 &&
    flattened.startsWith(' ') &&
    flattened.endsWith(' ') &&
    flattened.trim().length > 0
  ) {
    return flattened.slice(1, -1);
  }
  return flattened;
}

/**
 * Markdown本文から装飾記号を除去し、OGP用の要約テキストを抽出する。
 *
 * コードブロックは取り除き、行内コードは内容だけを残す。
 * 行内コードの内容は記法として解釈しないため、`![](/a.png)` のような内容も除去せずに残す。
 * 行内コードの区切りは、Markdown の規則に合わせて同じ長さのバッククォートの並びで判定する。
 * このため、バッククォートを含むコードを `` ` `` や ` ``` ` で囲んだ本文も、概要に残る。
 *
 * @param markdown - 抽出元のMarkdown文字列。
 * @param maxLength - 抽出する最大文字数。デフォルトは 140 文字。
 * @returns 抽出したプレーンテキスト。
 */
export function extractDescription(
  markdown: string,
  maxLength: number = 140,
): string {
  if (!markdown || typeof markdown !== 'string') {
    return '';
  }

  /** 行内コードの内容。後続の記法除去から守るため、記号に置き換えて退避する。 */
  const inlineCodeContents: string[] = [];

  /** 各種Markdown装飾記号を除去したプレーンテキスト。 */
  const plainText = markdown
    .replace(BACKTICK_FENCED_CODE_PATTERN, '')
    .replace(TILDE_FENCED_CODE_PATTERN, '')
    .replace(INLINE_CODE_PATTERN, (_match, _delimiter, content: string) => {
      inlineCodeContents.push(unwrapInlineCode(content));
      return `\uE000${inlineCodeContents.length - 1}\uE001`;
    })
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/[*_]{1,3}([^*_]+)[*_]{1,3}/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(
      INLINE_CODE_PLACEHOLDER_PATTERN,
      (_match, index: string) => inlineCodeContents[Number(index)] ?? '',
    )
    .replace(/\s+/g, ' ')
    .trim();

  if (plainText.length <= maxLength) {
    return plainText;
  }

  return `${plainText.slice(0, maxLength)}...`;
}
