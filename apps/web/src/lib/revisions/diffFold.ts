/**
 * 差分の行の折りたたみ。
 *
 * 変更の無い行が続く部分を、変更の行の前後だけ残して隠す。差分そのものの計算は `diff.ts` に置く。
 *
 * @module
 */

import type { DiffContextRow, DiffRow } from './diff';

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
