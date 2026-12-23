/**
 * タグの入力欄で、入力中の語に合う候補を出すための純粋なロジック。
 *
 * 入力中の語の範囲の判定、候補の絞り込み、候補の確定だけを持つ。通信と描画は呼び出し側が行う。
 *
 * @module
 */
import { normalizeTag, splitTagList } from '@patto-md/shared';

/** 候補を出す件数の既定の上限。 */
export const DEFAULT_TAG_SUGGESTION_LIMIT = 8;

/**
 * 複数の文書に付いているタグを、付いている文書の多い順に並べる。同数ならタグの順 (日本語の照合順) である。
 *
 * 一括整理の「外すタグ」の候補に使う。タグが分からない文書 (`undefined`) は数えない。
 *
 * @param documents - 文書ごとのタグ。
 * @returns 重複を除いたタグ。
 */
export function collectRemovableTags(
  documents: readonly { tags?: readonly string[] }[],
): string[] {
  const counts = new Map<string, number>();
  for (const document of documents) {
    for (const tag of new Set(document.tags ?? [])) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort(
      ([a, countA], [b, countB]) => countB - countA || a.localeCompare(b, 'ja'),
    )
    .map(([tag]) => tag);
}

/** 入力欄の中で、いま入力している 1 語の範囲。 */
export interface ActiveTagRange {
  /** 語の先頭の位置 (UTF-16 の添字)。 */
  start: number;
  /** 語の末尾の次の位置。カーソルより後ろの続きも含む。 */
  end: number;
  /** 候補の検索に使う文字列。語の先頭からカーソルまで。 */
  query: string;
}

/** 候補を確定した後の入力欄の状態。 */
export interface AppliedTagSuggestion {
  /** 確定後の入力欄の文字列。 */
  text: string;
  /** 確定後のカーソルの位置。 */
  caret: number;
}

/** 1 文字が、タグの区切り (空白、カンマ、読点など) か。区切りの定義は `splitTagList` に合わせる。 */
function isSeparator(char: string): boolean {
  return splitTagList(char).length === 0;
}

/**
 * カーソルの位置にある、入力中の語の範囲を返す。
 *
 * 語は、空白、カンマ、読点で区切られた 1 区間である。検索語はカーソルの手前までで、
 * 語の途中にカーソルがあるときも、その後ろの続きは検索に使わない (置き換えるときは含める)。
 *
 * @param text - 入力欄の文字列。
 * @param caret - カーソルの位置。範囲外のときは、入力の長さに丸める。
 * @returns 入力中の語の範囲。語が無い位置では、空の範囲 (`start === end`、または検索語が空) になる。
 */
export function findActiveTagRange(
  text: string,
  caret: number,
): ActiveTagRange {
  const position = Math.min(Math.max(caret, 0), text.length);
  let start = position;
  while (start > 0 && !isSeparator(text[start - 1])) {
    start -= 1;
  }
  let end = position;
  while (end < text.length && !isSeparator(text[end])) {
    end += 1;
  }
  return { start, end, query: text.slice(start, position) };
}

/** `suggestTags` の設定。 */
export interface SuggestTagsOptions {
  /** 提案から外すタグ。すでに入力済みのタグを渡す。表記ゆれは正規化してから比べる。 */
  exclude?: readonly string[];
  /** 返す件数の上限。既定は `DEFAULT_TAG_SUGGESTION_LIMIT`。 */
  limit?: number;
}

/**
 * 検索語に合う候補を、前方一致、部分一致の順で返す。
 *
 * 比較は、タグの登録時と同じ正規化 (NFKC、小文字化) で行う。同じ順位の中では、渡された順 (件数の多い順) を保つ。
 * 検索語と同じタグそのものは、提案しても入力が変わらないため返さない。
 *
 * @param candidates - 候補のタグ。
 * @param query - 入力中の検索語。空 (空白のみを含む) のときは、何も返さない。
 * @param options - 除外するタグと、件数の上限。
 * @returns 候補のタグ (表示用に、渡された表記のまま)。
 */
export function suggestTags(
  candidates: readonly string[],
  query: string,
  options: SuggestTagsOptions = {},
): string[] {
  const { exclude = [], limit = DEFAULT_TAG_SUGGESTION_LIMIT } = options;
  const needle = normalizeTag(query);
  if (needle === '') return [];
  const excluded = new Set(exclude.map(normalizeTag));
  excluded.add(needle);

  const prefixMatches: string[] = [];
  const partialMatches: string[] = [];
  for (const candidate of candidates) {
    const normalized = normalizeTag(candidate);
    if (excluded.has(normalized)) continue;
    if (normalized.startsWith(needle)) {
      prefixMatches.push(candidate);
    } else if (normalized.includes(needle)) {
      partialMatches.push(candidate);
    }
  }
  return [...prefixMatches, ...partialMatches].slice(0, limit);
}

/**
 * 入力中の語を候補に置き換える。
 *
 * 後ろに区切りが続かないときは、次のタグを続けて入力できるよう、空白を 1 つ足す。
 *
 * @param text - 入力欄の文字列。
 * @param range - 置き換える語の範囲 (`findActiveTagRange` の戻り値)。
 * @param tag - 確定する候補。
 * @returns 確定後の文字列と、カーソルの位置 (確定したタグの後ろ)。
 */
export function applyTagSuggestion(
  text: string,
  range: ActiveTagRange,
  tag: string,
): AppliedTagSuggestion {
  const before = text.slice(0, range.start);
  const after = text.slice(range.end);
  const needsSpace = after === '' || !isSeparator(after[0]);
  const inserted = needsSpace ? `${tag} ` : tag;
  return {
    text: `${before}${inserted}${after}`,
    caret: before.length + tag.length + (needsSpace ? 1 : 0),
  };
}
