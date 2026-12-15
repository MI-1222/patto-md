/**
 * リビジョンの差分の計算。
 *
 * 2 つの版の Markdown 本文から、行単位の差分と、変更された行の中の単語単位の差分を求める。
 * 画面の描画は行わず、描画に必要な行の並びと統計だけを返す。
 */

import { diffArrays, diffWordsWithSpace } from 'diff';

/** 行の中の、変更の有無で分けた一続きの文字列。 */
export interface DiffPart {
  /** 文字列。 */
  text: string;
  /** 対の行と比べて、変更された部分か。 */
  changed: boolean;
}

/** 変更された行。 */
export interface DiffLine {
  /** 行番号。1 から数える。比較元では削除された行の、比較先では追加された行の番号。 */
  lineNumber: number;
  /** 行の本文。 */
  text: string;
  /**
   * 対になる行がある場合の、単語単位の差分。
   * 対が無い場合と、行が長い、編集が多い、対の数が多い、計算に時間がかかる場合は `null`。
   */
  parts: DiffPart[] | null;
}

/** 変更の無い行。 */
export interface DiffContextRow {
  kind: 'context';
  /** 比較元での行番号。 */
  oldLine: number;
  /** 比較先での行番号。 */
  newLine: number;
  /** 行の本文。 */
  text: string;
}

/** 変更のある行。削除と追加が対になる場合は両方、どちらか一方だけの場合はもう一方が `null`。 */
export interface DiffChangeRow {
  kind: 'change';
  /** 比較元から削除された行。 */
  removed: DiffLine | null;
  /** 比較先で追加された行。 */
  added: DiffLine | null;
  /**
   * 削除と追加が対になるが、単語単位の差分を求めていない場合に `true`。
   * `computeDiff` に `deferWordDiff` を指定した場合に、対の行へ付く。求めるときは `computeWordParts` を使う。
   */
  wordDiffPending?: boolean;
}

/** 差分の 1 行分。 */
export type DiffRow = DiffContextRow | DiffChangeRow;

/** 差分の統計。 */
export interface DiffStats {
  /** 追加された行数。 */
  added: number;
  /** 削除された行数。 */
  removed: number;
}

/** 差分の計算結果。 */
export interface DiffResult {
  /** 行の並び。比較先の順に並べ、変更の行は、削除と追加を同じ位置の行ごとに対にする。 */
  rows: DiffRow[];
  /** 差分の統計。 */
  stats: DiffStats;
}

/** 差分の計算の打ち切りの上限を超えた場合の例外。 */
export class DiffTooLargeError extends Error {
  constructor() {
    super('差分が大きすぎるため、計算を打ち切りました。');
    this.name = 'DiffTooLargeError';
  }
}

/** 行単位の編集の数の既定の上限。すべての行が変わる 3,000 行 (編集 6,000) の計算が、約 0.7 秒である。 */
export const DEFAULT_MAX_EDIT_LENGTH = 6000;

/** 行単位の計算を打ち切る既定の時間 (ミリ秒)。 */
export const DEFAULT_TIMEOUT_MS = 3000;

/** 単語単位の差分を求める、行の長さ (文字数) の上限。対の片方でも超えると、単語単位の差分を付けない。 */
const MAX_WORD_DIFF_LINE_LENGTH = 2000;

/** 単語単位の編集の数の上限。超えると、その対には単語単位の差分を付けない。 */
const MAX_WORD_DIFF_EDIT_LENGTH = 400;

/** 単語単位の差分を試みる、対の数の上限。打ち切られた対も数える。超えた分の対には、単語単位の差分を付けない。 */
const MAX_WORD_DIFF_PAIRS = 2000;

/** 単語単位の差分の計算全体にかける時間の上限 (ミリ秒)。超えた後の対には、単語単位の差分を付けない。 */
const MAX_WORD_DIFF_TOTAL_MS = 1000;

/** 単語単位の差分を付けられる残りの対の数と、計算を打ち切る時刻。 */
interface WordDiffBudget {
  /** 残りの対の数。 */
  remaining: number;
  /** 計算を打ち切る時刻 (エポックからのミリ秒)。 */
  deadline: number;
}

/** 差分の計算の指定。 */
export interface ComputeDiffOptions {
  /** 行単位の編集の数の上限。超えると `DiffTooLargeError` を送出する。既定は `DEFAULT_MAX_EDIT_LENGTH`。 */
  maxEditLength?: number;
  /** 行単位の計算を打ち切る時間 (ミリ秒)。超えると `DiffTooLargeError` を送出する。既定は `DEFAULT_TIMEOUT_MS`。 */
  timeoutMs?: number;
  /**
   * 単語単位の差分を求めずに、対の行を `wordDiffPending` にする。既定は `false`。
   * 表示する行だけを後から `computeWordParts` で求めるときに指定する。
   */
  deferWordDiff?: boolean;
}

/**
 * 2 つの本文の差分を求める。
 *
 * 改行は `\r\n` を `\n` にそろえて比べ、末尾の改行の有無は差分にしない。単独の `\r` は改行として扱わない。
 * 削除と追加が続く部分は、同じ位置の行どうしを対にし、対の行には単語単位の差分を付ける。
 * 行が長い対、単語単位の編集が多い対には、単語単位の差分を付けず、`parts` を `null` にする。
 * 単語単位の差分を試みる対の数と、その計算全体の時間にも上限があり、超えた後の対も `parts` が `null` になる。
 *
 * @param oldText - 比較元の本文。
 * @param newText - 比較先の本文。
 * @param options - 計算の指定。
 * @returns 行の並びと統計。
 * 先頭と末尾の一致する行を除いた残りの片側が空 (追記だけ、削除だけ) の場合は、探索が要らないため、`maxEditLength` を適用しない。
 *
 * @throws {DiffTooLargeError} 両側に変更が残る状態で、編集の数が `maxEditLength` を超えた場合と、計算が `timeoutMs` を超えた場合。
 */
export function computeDiff(
  oldText: string,
  newText: string,
  options: ComputeDiffOptions = {},
): DiffResult {
  const oldLines = splitLines(normalizeText(oldText));
  const newLines = splitLines(normalizeText(newText));

  // 先頭と末尾で一致する行は、比較から除く。小さな編集の差分が、本文の長さに依らず速くなる。
  const maxCommon = Math.min(oldLines.length, newLines.length);
  let headCount = 0;
  while (headCount < maxCommon && oldLines[headCount] === newLines[headCount]) {
    headCount++;
  }
  let tailCount = 0;
  while (
    tailCount < maxCommon - headCount &&
    oldLines[oldLines.length - 1 - tailCount] ===
      newLines[newLines.length - 1 - tailCount]
  ) {
    tailCount++;
  }
  const oldMiddle = oldLines.slice(headCount, oldLines.length - tailCount);
  const newMiddle = newLines.slice(headCount, newLines.length - tailCount);

  // 残りの行を整数の ID に写し、文字列の比較を整数の比較にする。
  const lineIds = new Map<string, number>();
  const toIds = (lines: string[]): number[] =>
    lines.map((line) => {
      let id = lineIds.get(line);
      if (id === undefined) {
        id = lineIds.size;
        lineIds.set(line, id);
      }
      return id;
    });
  /** 中間の行の変更。片側だけにある場合は比べる必要が無いため、上限にかけずにそのまま変更にする。 */
  let changes:
    Array<{ count?: number; added?: boolean; removed?: boolean }> | undefined;
  if (oldMiddle.length === 0 && newMiddle.length === 0) {
    changes = [];
  } else if (oldMiddle.length === 0) {
    changes = [{ added: true, count: newMiddle.length }];
  } else if (newMiddle.length === 0) {
    changes = [{ removed: true, count: oldMiddle.length }];
  } else {
    changes = diffArrays(toIds(oldMiddle), toIds(newMiddle), {
      maxEditLength: options.maxEditLength ?? DEFAULT_MAX_EDIT_LENGTH,
      timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
  }
  if (changes === undefined) {
    throw new DiffTooLargeError();
  }

  const rows: DiffRow[] = [];
  const stats: DiffStats = { added: 0, removed: 0 };
  /** 単語単位の差分の、残りの対の数と打ち切る時刻。 */
  const wordDiffBudget: WordDiffBudget = {
    remaining: MAX_WORD_DIFF_PAIRS,
    deadline: Date.now() + MAX_WORD_DIFF_TOTAL_MS,
  };
  const deferWordDiff = options.deferWordDiff === true;
  let oldLine = 1;
  let newLine = 1;
  /** 次の変更の無い行までに集めた、削除された行と追加された行。 */
  let removedTexts: string[] = [];
  let addedTexts: string[] = [];

  const pushContext = (text: string) => {
    rows.push({ kind: 'context', oldLine, newLine, text });
    oldLine++;
    newLine++;
  };
  const flushChanges = () => {
    for (const row of pairChangedLines(
      removedTexts,
      addedTexts,
      oldLine,
      newLine,
      wordDiffBudget,
      deferWordDiff,
    )) {
      rows.push(row);
    }
    stats.removed += removedTexts.length;
    stats.added += addedTexts.length;
    oldLine += removedTexts.length;
    newLine += addedTexts.length;
    removedTexts = [];
    addedTexts = [];
  };

  for (let index = 0; index < headCount; index++) {
    pushContext(oldLines[index]);
  }
  // 中間の行の位置。ID の並びは行の本文を持たないため、元の行の並びから本文を引く。
  let oldCursor = 0;
  let newCursor = 0;
  for (const change of changes) {
    const count = change.count ?? 0;
    if (change.removed) {
      for (let index = 0; index < count; index++) {
        removedTexts.push(oldMiddle[oldCursor++]);
      }
    } else if (change.added) {
      for (let index = 0; index < count; index++) {
        addedTexts.push(newMiddle[newCursor++]);
      }
    } else {
      flushChanges();
      for (let index = 0; index < count; index++) {
        pushContext(oldMiddle[oldCursor]);
        oldCursor++;
        newCursor++;
      }
    }
  }
  flushChanges();
  for (
    let index = oldLines.length - tailCount;
    index < oldLines.length;
    index++
  ) {
    pushContext(oldLines[index]);
  }

  return { rows, stats };
}

/**
 * 改行を `\n` にそろえ、空でない本文の末尾に改行を足す。
 * 末尾の改行の有無が、最終行の差分として現れないようにする。
 */
function normalizeText(text: string): string {
  const unified = text.replaceAll('\r\n', '\n');
  return unified === '' || unified.endsWith('\n') ? unified : `${unified}\n`;
}

/** 末尾が改行の文字列を、行の配列に分ける。 */
function splitLines(value: string): string[] {
  const lines = value.split('\n');
  lines.pop();
  return lines;
}

/**
 * 連続した削除と追加を、同じ位置の行どうしで対にして、変更の行にする。
 *
 * @param removedTexts - 削除された行の本文。
 * @param addedTexts - 追加された行の本文。
 * @param oldStart - 削除された最初の行の、比較元での行番号。
 * @param newStart - 追加された最初の行の、比較先での行番号。
 * @param wordDiffBudget - 単語単位の差分の予算。対に単語単位の差分を試みるたびに、残りの対の数を減らす。
 * @param deferWordDiff - `true` なら単語単位の差分を求めず、対の行を `wordDiffPending` にする。
 * @returns 変更の行。対にできない行は、片方が `null` になる。
 */
function pairChangedLines(
  removedTexts: string[],
  addedTexts: string[],
  oldStart: number,
  newStart: number,
  wordDiffBudget: WordDiffBudget,
  deferWordDiff: boolean,
): DiffChangeRow[] {
  const rows: DiffChangeRow[] = [];
  const count = Math.max(removedTexts.length, addedTexts.length);
  for (let index = 0; index < count; index++) {
    const removedText = removedTexts[index];
    const addedText = addedTexts[index];
    if (removedText !== undefined && addedText !== undefined) {
      let words: ReturnType<typeof diffWords> = null;
      if (!deferWordDiff && wordDiffBudget.remaining > 0) {
        // 打ち切られた対も数え、失敗する対が続いても計算が際限なく増えないようにする。
        wordDiffBudget.remaining--;
        words = diffWords(removedText, addedText, wordDiffBudget.deadline);
      }
      rows.push({
        kind: 'change',
        removed: {
          lineNumber: oldStart + index,
          text: removedText,
          parts: words?.removedParts ?? null,
        },
        added: {
          lineNumber: newStart + index,
          text: addedText,
          parts: words?.addedParts ?? null,
        },
        ...(deferWordDiff ? { wordDiffPending: true } : {}),
      });
    } else {
      rows.push({
        kind: 'change',
        removed:
          removedText === undefined
            ? null
            : { lineNumber: oldStart + index, text: removedText, parts: null },
        added:
          addedText === undefined
            ? null
            : { lineNumber: newStart + index, text: addedText, parts: null },
      });
    }
  }
  return rows;
}

/**
 * 対になる 2 行の、単語単位の差分を、行ごとの部分の並びにする。
 *
 * @param deadline - 計算を打ち切る時刻 (エポックからのミリ秒)。
 * @returns 行ごとの部分の並び。行が長い場合と、編集が多い場合、時刻を過ぎた場合は `null`。
 */
function diffWords(
  removedText: string,
  addedText: string,
  deadline: number,
): { removedParts: DiffPart[]; addedParts: DiffPart[] } | null {
  if (
    removedText.length > MAX_WORD_DIFF_LINE_LENGTH ||
    addedText.length > MAX_WORD_DIFF_LINE_LENGTH
  ) {
    return null;
  }
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    return null;
  }
  const changes = diffWordsWithSpace(removedText, addedText, {
    maxEditLength: MAX_WORD_DIFF_EDIT_LENGTH,
    timeout: remainingMs,
  });
  if (changes === undefined) {
    return null;
  }
  const removedParts: DiffPart[] = [];
  const addedParts: DiffPart[] = [];
  for (const change of changes) {
    if (!change.added) {
      appendPart(removedParts, change.value, change.removed === true);
    }
    if (!change.removed) {
      appendPart(addedParts, change.value, change.added === true);
    }
  }
  return { removedParts, addedParts };
}

/** 単語単位の差分を、1 つの対だけ求めるときに、計算を打ち切る時間 (ミリ秒)。 */
const WORD_DIFF_PAIR_TIMEOUT_MS = 100;

/**
 * 対になる 2 行の、単語単位の差分を求める。`computeDiff` に `deferWordDiff` を指定した場合に、表示する行だけに使う。
 *
 * 行が長い場合と、編集が多い場合、`timeoutMs` を過ぎた場合は `null` を返す。
 *
 * @param removedText - 削除された行の本文。
 * @param addedText - 追加された行の本文。
 * @param timeoutMs - 計算を打ち切る時間 (ミリ秒)。
 * @returns 行ごとの部分の並び。求められない場合は `null`。
 */
export function computeWordParts(
  removedText: string,
  addedText: string,
  timeoutMs: number = WORD_DIFF_PAIR_TIMEOUT_MS,
): { removedParts: DiffPart[]; addedParts: DiffPart[] } | null {
  return diffWords(removedText, addedText, Date.now() + timeoutMs);
}

/** 直前の部分と変更の有無が同じなら、文字列をつなげて追加する。 */
function appendPart(parts: DiffPart[], text: string, changed: boolean): void {
  const last = parts.at(-1);
  if (last && last.changed === changed) {
    last.text += text;
  } else {
    parts.push({ text, changed });
  }
}

/** 折りたたんだ変更の無い行。 */
export interface DiffFoldRow {
  kind: 'fold';
  /** 隠した変更の無い行。展開するときは、この行に置き換える。 */
  hiddenRows: DiffContextRow[];
}

/** 折りたたみを含む差分の 1 行分。 */
export type FoldedDiffRow = DiffRow | DiffFoldRow;

/** 折りたたみの指定。 */
export interface FoldOptions {
  /** 変更の行の前後に残す、変更の無い行の数。 */
  contextLines?: number;
  /** 隠す行がこの数に満たない場合は、折りたたまずに残す。 */
  minHidden?: number;
}

/**
 * 変更の無い行が続く部分を、変更の行の前後だけ残して折りたたむ。
 *
 * 変更の行が 1 つも無い場合は、折りたたまずにそのまま返す。
 *
 * @param rows - `computeDiff` が返した行の並び。
 * @param options - 折りたたみの指定。
 * @returns 折りたたみを含む行の並び。
 */
export function foldContextRows(
  rows: DiffRow[],
  options: FoldOptions = {},
): FoldedDiffRow[] {
  const { contextLines = 3, minHidden = 3 } = options;
  if (!rows.some((row) => row.kind === 'change')) {
    return rows;
  }

  const result: FoldedDiffRow[] = [];
  let index = 0;
  while (index < rows.length) {
    const row = rows[index];
    if (row.kind === 'change') {
      result.push(row);
      index++;
      continue;
    }

    let end = index;
    while (end < rows.length && rows[end].kind === 'context') {
      end++;
    }
    const run = rows.slice(index, end) as DiffContextRow[];
    // 変更の行に接する側だけに、前後の行を残す。
    const headCount = index > 0 ? contextLines : 0;
    const tailCount = end < rows.length ? contextLines : 0;
    const hiddenCount = run.length - headCount - tailCount;
    if (hiddenCount >= minHidden) {
      for (const head of run.slice(0, headCount)) result.push(head);
      result.push({
        kind: 'fold',
        hiddenRows: run.slice(headCount, headCount + hiddenCount),
      });
      for (const tail of run.slice(run.length - tailCount)) result.push(tail);
    } else {
      // 引数に展開すると、行数が多い場合に引数の上限を超えるため、1 行ずつ追加する。
      for (const contextRow of run) result.push(contextRow);
    }
    index = end;
  }
  return result;
}
