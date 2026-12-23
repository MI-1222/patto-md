/**
 * 3 方向 (3-way) の本文の統合。
 *
 * 編集の元にした版 (`base`)、自分の編集後の本文 (`mine`)、他者が保存した最新の本文 (`theirs`) から、
 * 行単位で、双方の変更を取り込んだ本文を作る。
 * 片方だけが変更した行は、そのまま取り込む。双方が同じ範囲を別の内容に変更した場合は、どちらも捨てず、衝突として返す。
 *
 * @module
 */

import { diffArrays } from 'diff';

/**
 * 差分の探索で許す、編集の数の上限。
 * 超えた場合は、先頭の一致する行を除いた残り全体を 1 つの置き換えとして扱う (双方が残りを変更していれば衝突になる)。
 */
const MAX_EDIT_LENGTH = 5000;

/** 衝突の印の、自分の編集側の既定の名前。 */
const DEFAULT_MINE_LABEL = '自分の編集';
/** 衝突の印の、最新の本文側の既定の名前。 */
const DEFAULT_THEIRS_LABEL = '最新の本文';

/** 衝突の印の、開始の行の接頭辞。 */
const MARKER_START = '<<<<<<<';
/** 衝突の印の、両側を区切る行。 */
const MARKER_SEPARATOR = '=======';
/** 衝突の印の、終了の行の接頭辞。 */
const MARKER_END = '>>>>>>>';

/** 統合の結果のうち、衝突のない行の並び。 */
export interface MergedTextSegment {
  /** 区間の種類。 */
  kind: 'text';
  /** 統合した行。 */
  lines: string[];
}

/** 統合の結果のうち、双方が同じ範囲を別の内容に変更した区間。 */
export interface MergeConflictSegment {
  /** 区間の種類。 */
  kind: 'conflict';
  /** 編集の元にした版の行。 */
  base: string[];
  /** 自分の編集後の行。 */
  mine: string[];
  /** 最新の本文の行。 */
  theirs: string[];
}

/** 統合の結果の区間。 */
export type MergeSegment = MergedTextSegment | MergeConflictSegment;

/** 統合の結果。 */
export interface MergeResult {
  /** 先頭から順に並べた区間。 */
  segments: MergeSegment[];
  /** 衝突の区間を含むか。 */
  hasConflict: boolean;
  /** 出力の末尾に改行を付けるか。自分の編集後の本文が、改行で終わるかに合わせる。 */
  endsWithNewline: boolean;
}

/** `renderMergedText` の指定。 */
export interface RenderMergedTextOptions {
  /** 自分の編集側の印に付ける名前。 */
  mineLabel?: string;
  /** 最新の本文側の印に付ける名前。 */
  theirsLabel?: string;
}

/** 編集の元にした版の行の範囲の置き換え。 */
interface Hunk {
  /** 置き換える範囲の開始 (含む)。 */
  start: number;
  /** 置き換える範囲の終了 (含まない)。追加だけの場合は `start` と同じ。 */
  end: number;
  /** 置き換えた後の行。削除だけの場合は空。 */
  lines: string[];
}

/**
 * 改行を `\n` にそろえて、行の並びに分ける。
 * 末尾の改行は行の区切りとして扱い、空の最終行にしない (末尾の改行の有無だけの違いを、変更にしないため)。
 * 空の本文は、行を持たない。
 */
function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n');
  if (normalized === '') return [];
  return (
    normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
  ).split('\n');
}

/**
 * 行を末尾に追加する。
 * 行数が非常に多い本文でも例外にならないよう、引数の展開 (`push(...lines)`) を使わない。
 */
function appendLines(target: string[], lines: readonly string[]): void {
  for (const line of lines) target.push(line);
}

/**
 * 編集の元にした版の行から、変更後の行へ変わる箇所を、元の行の範囲の置き換えとして求める。
 *
 * 先頭の一致する行を除いてから比べる。残りの片側が空 (追記だけ、削除だけ) なら、探索しない。
 * 探索が上限を超えた場合は、残りの範囲全体を 1 つの置き換えとして扱う。
 */
function collectHunks(baseLines: string[], otherLines: string[]): Hunk[] {
  const limit = Math.min(baseLines.length, otherLines.length);
  let head = 0;
  while (head < limit && baseLines[head] === otherLines[head]) head++;
  const baseMiddle = baseLines.slice(head);
  const otherMiddle = otherLines.slice(head);
  if (baseMiddle.length === 0 && otherMiddle.length === 0) return [];

  const wholeMiddle: Hunk = {
    start: head,
    end: baseLines.length,
    lines: otherMiddle,
  };
  if (baseMiddle.length === 0 || otherMiddle.length === 0) return [wholeMiddle];

  const changes = diffArrays(baseMiddle, otherMiddle, {
    maxEditLength: MAX_EDIT_LENGTH,
  });
  if (changes === undefined) return [wholeMiddle];

  const hunks: Hunk[] = [];
  let baseIndex = head;
  let pending: Hunk | null = null;
  for (const change of changes) {
    const count = change.count ?? change.value.length;
    if (change.added || change.removed) {
      pending ??= { start: baseIndex, end: baseIndex, lines: [] };
      if (change.added) {
        appendLines(pending.lines, change.value);
      } else {
        baseIndex += count;
        pending.end = baseIndex;
      }
      continue;
    }
    if (pending) {
      hunks.push(pending);
      pending = null;
    }
    baseIndex += count;
  }
  if (pending) hunks.push(pending);
  return hunks;
}

/**
 * 元の行の範囲 `[start, end)` に含まれる置き換えを適用した行を返す。
 *
 * @param baseLines - 編集の元にした版の行。
 * @param hunks - 範囲に含まれる置き換え (開始の昇順)。
 * @param start - 範囲の開始。
 * @param end - 範囲の終了。
 */
function applyHunks(
  baseLines: string[],
  hunks: Hunk[],
  start: number,
  end: number,
): string[] {
  const result: string[] = [];
  let cursor = start;
  for (const hunk of hunks) {
    appendLines(result, baseLines.slice(cursor, hunk.start));
    appendLines(result, hunk.lines);
    cursor = hunk.end;
  }
  appendLines(result, baseLines.slice(cursor, end));
  return result;
}

/** 2 つの行の並びが同じか。 */
function isSameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((line, index) => line === b[index]);
}

/**
 * 2 つの置き換えが、同じ範囲を触るか。
 * 範囲が重なる場合と、接する場合 (隣り合う行、同じ位置への追加) は、触るものとして扱う。
 */
function isTouching(a: Hunk, b: Hunk): boolean {
  return a.start <= b.end && b.start <= a.end;
}

/**
 * 3 つの本文を、行単位で統合する。
 *
 * 置き換えのまとめ方と、衝突の判定を次の図に示す。
 *
 * ```mermaid
 * flowchart TD
 *   Diff["base との置き換えを<br>mine と theirs の<br>それぞれで求める"] --> Next{{"残りの置き換えがある"}}
 *   Next -->|"ない"| Rest["残りの base の行を加えて終了"]
 *   Next -->|"ある"| Group["直前の base の行を加え<br>重なるか接する<br>置き換えを集める"]
 *   Group --> Side{{"置き換えがある側"}}
 *   Side -->|"mine だけ"| Mine["mine の内容を取り込む"]
 *   Side -->|"theirs だけ"| Theirs["theirs の内容を取り込む"]
 *   Side -->|"両方"| Same{{"結果が同じ"}}
 *   Same -->|"はい"| Mine
 *   Same -->|"いいえ"| Conflict["衝突の区間にする<br>（3 つの内容を保持）"]
 *   Mine --> Next
 *   Theirs --> Next
 *   Conflict --> Next
 * ```
 *
 * 改行は `\r\n` を `\n` にそろえて比べ、結果は `\n` で返す。末尾の改行の有無は、変更にしない (出力は、自分の編集後の本文に合わせる)。
 * 同じ行の並びへの追加が、双方で別の位置として扱われる場合 (置き換えを伴う変更と重なる場合など) は、
 * 内容は失われず、重複として現れる。結果は、利用者が確かめてから保存する前提である。
 *
 * @param base - 編集の元にした版の本文。
 * @param mine - 自分の編集後の本文。
 * @param theirs - 最新の本文。
 * @returns 統合の結果。衝突のない箇所は 1 つの区間にまとめる。
 */
export function mergeText(
  base: string,
  mine: string,
  theirs: string,
): MergeResult {
  const baseLines = splitLines(base);
  const mineHunks = collectHunks(baseLines, splitLines(mine));
  const theirsHunks = collectHunks(baseLines, splitLines(theirs));

  const segments: MergeSegment[] = [];
  const pushText = (lines: string[]) => {
    if (lines.length === 0) return;
    const last = segments.at(-1);
    if (last?.kind === 'text') {
      appendLines(last.lines, lines);
    } else {
      segments.push({ kind: 'text', lines: [...lines] });
    }
  };

  let cursor = 0;
  let mineIndex = 0;
  let theirsIndex = 0;
  while (mineIndex < mineHunks.length || theirsIndex < theirsHunks.length) {
    // 先に始まる置き換えから、触れ合う置き換えを両側から集めて、1 つの範囲にまとめる。
    const nextMine = mineHunks[mineIndex];
    const nextTheirs = theirsHunks[theirsIndex];
    const startsWithMine =
      nextTheirs === undefined ||
      (nextMine !== undefined && nextMine.start <= nextTheirs.start);
    const first = startsWithMine ? nextMine : nextTheirs;
    let start = first.start;
    let end = first.end;
    const mineGroup: Hunk[] = [];
    const theirsGroup: Hunk[] = [];
    let grew = true;
    while (grew) {
      grew = false;
      const range = { start, end, lines: [] };
      while (
        mineIndex < mineHunks.length &&
        isTouching(range, mineHunks[mineIndex])
      ) {
        const hunk = mineHunks[mineIndex++];
        mineGroup.push(hunk);
        start = Math.min(start, hunk.start);
        end = Math.max(end, hunk.end);
        range.start = start;
        range.end = end;
        grew = true;
      }
      while (
        theirsIndex < theirsHunks.length &&
        isTouching(range, theirsHunks[theirsIndex])
      ) {
        const hunk = theirsHunks[theirsIndex++];
        theirsGroup.push(hunk);
        start = Math.min(start, hunk.start);
        end = Math.max(end, hunk.end);
        range.start = start;
        range.end = end;
        grew = true;
      }
    }

    pushText(baseLines.slice(cursor, start));
    cursor = end;

    const baseRange = baseLines.slice(start, end);
    if (theirsGroup.length === 0) {
      pushText(applyHunks(baseLines, mineGroup, start, end));
    } else if (mineGroup.length === 0) {
      pushText(applyHunks(baseLines, theirsGroup, start, end));
    } else {
      const mineRange = applyHunks(baseLines, mineGroup, start, end);
      const theirsRange = applyHunks(baseLines, theirsGroup, start, end);
      if (isSameLines(mineRange, theirsRange)) {
        pushText(mineRange);
      } else {
        segments.push({
          kind: 'conflict',
          base: baseRange,
          mine: mineRange,
          theirs: theirsRange,
        });
      }
    }
  }
  pushText(baseLines.slice(cursor));

  return {
    segments,
    hasConflict: segments.some((segment) => segment.kind === 'conflict'),
    endsWithNewline: mine.replace(/\r\n/g, '\n').endsWith('\n'),
  };
}

/**
 * 統合の結果を、本文として出力する。
 *
 * 衝突の区間は、`<<<<<<<`、`=======`、`>>>>>>>` の印で囲み、自分の編集と最新の本文を並べる。
 * 利用者は、印の行と不要な側を消して、衝突を解消する。
 *
 * @param result - 統合の結果。
 * @param options - 印に付ける名前の指定。
 * @returns 本文。
 */
export function renderMergedText(
  result: MergeResult,
  options: RenderMergedTextOptions = {},
): string {
  const mineLabel = options.mineLabel ?? DEFAULT_MINE_LABEL;
  const theirsLabel = options.theirsLabel ?? DEFAULT_THEIRS_LABEL;
  const lines: string[] = [];
  for (const segment of result.segments) {
    if (segment.kind === 'text') {
      appendLines(lines, segment.lines);
    } else {
      lines.push(`${MARKER_START} ${mineLabel}`);
      appendLines(lines, segment.mine);
      lines.push(MARKER_SEPARATOR);
      appendLines(lines, segment.theirs);
      lines.push(`${MARKER_END} ${theirsLabel}`);
    }
  }
  const joined = lines.join('\n');
  return result.endsWithNewline && lines.length > 0 ? `${joined}\n` : joined;
}

/**
 * 本文に、`renderMergedText` が出力した衝突の印が残っているかを判定する。
 *
 * 開始の行 (`<<<<<<< <自分側の名前>`) か終了の行 (`>>>>>>> <最新側の名前>`) が 1 行でも残っていれば、真とする。
 * 開始か終了の一方だけを消し忘れた場合も検出する。区切りの行 (`=======`) は、Markdown の見出しの下線と
 * 同じ形のため、判定に使わない。
 * 統合の前から本文が同じ行を含む場合 (衝突の出力を引用した文書など) も真になるため、
 * 呼び出し側は、統合の結果に衝突があったときだけ、保存の可否に使う。
 *
 * @param text - 本文。
 * @param options - 出力のときに指定した、印に付けた名前。
 * @returns 衝突の印が残っていれば `true`。
 */
export function hasConflictMarkers(
  text: string,
  options: RenderMergedTextOptions = {},
): boolean {
  const startLine = `${MARKER_START} ${options.mineLabel ?? DEFAULT_MINE_LABEL}`;
  const endLine = `${MARKER_END} ${options.theirsLabel ?? DEFAULT_THEIRS_LABEL}`;
  return splitLines(text).some(
    (line) => line === startLine || line === endLine,
  );
}

/**
 * 本文にある、区切りの行 (`=======`) の数を返す。
 *
 * 区切りの行は、Markdown の見出しの下線と同じ形のため、`hasConflictMarkers` の判定には使わない。
 * 呼び出し側は、衝突を取り込んだ直後の数を基準にし、それを超えて残る場合に、印の消し忘れとして扱える。
 *
 * @param text - 本文。
 * @returns 区切りの行の数。
 */
export function countSeparatorLines(text: string): number {
  return splitLines(text).filter((line) => line === MARKER_SEPARATOR).length;
}
