import { describe, expect, test } from 'vitest';
import type { DiffChangeRow, DiffContextRow, DiffRow } from '../diff';
import { foldContextRows } from '../diffFold';

/** 変更の無い行を n 個作る。 */
const contexts = (count: number, start = 1): DiffContextRow[] =>
  Array.from({ length: count }, (_, i) => ({
    kind: 'context',
    oldLine: start + i,
    newLine: start + i,
    text: `c${start + i}`,
  }));

/** 変更の行を作る。 */
const change = (): DiffChangeRow => ({
  kind: 'change',
  removed: null,
  added: { lineNumber: 0, text: '+', parts: null },
});

describe('foldContextRows', () => {
  test('変更の行が無い場合は、折りたたまずにそのまま返す。', () => {
    const rows = contexts(20);

    expect(foldContextRows(rows)).toEqual(rows);
  });

  test('変更の無い行が少ない場合は、折りたたまない。', () => {
    const rows: DiffRow[] = [...contexts(3), change(), ...contexts(3, 4)];

    expect(foldContextRows(rows)).toEqual(rows);
  });

  test('間に長く続く変更の無い行は、前後 3 行を残して折りたたむ。', () => {
    const rows: DiffRow[] = [change(), ...contexts(10), change()];

    const folded = foldContextRows(rows);

    expect(folded.map((row) => row.kind)).toEqual([
      'change',
      'context',
      'context',
      'context',
      'fold',
      'context',
      'context',
      'context',
      'change',
    ]);
    const fold = folded[4];
    expect(fold.kind === 'fold' && fold.hiddenRows).toHaveLength(4);
    expect(fold.kind === 'fold' && fold.hiddenRows[0].text).toBe('c4');
  });

  test('先頭の長い変更の無い行は、変更の行の直前の 3 行だけを残す。', () => {
    const rows: DiffRow[] = [...contexts(10), change()];

    const folded = foldContextRows(rows);

    expect(folded.map((row) => row.kind)).toEqual([
      'fold',
      'context',
      'context',
      'context',
      'change',
    ]);
    const fold = folded[0];
    expect(fold.kind === 'fold' && fold.hiddenRows).toHaveLength(7);
  });

  test('末尾の長い変更の無い行は、変更の行の直後の 3 行だけを残す。', () => {
    const rows: DiffRow[] = [change(), ...contexts(10)];

    const folded = foldContextRows(rows);

    expect(folded.map((row) => row.kind)).toEqual([
      'change',
      'context',
      'context',
      'context',
      'fold',
    ]);
  });

  test('隠す行が最小の数に満たない場合は折りたたまず、達した場合は折りたたむ。', () => {
    // 前後の 6 行を残し、隠す行が 2 行になる並び。
    const below: DiffRow[] = [change(), ...contexts(8), change()];
    // 隠す行が 3 行になる並び。
    const reached: DiffRow[] = [change(), ...contexts(9), change()];

    expect(foldContextRows(below)).toEqual(below);
    expect(foldContextRows(reached).map((row) => row.kind)).toContain('fold');
  });

  test('残す行数と最小の数の指定が、結果に反映される。', () => {
    const rows: DiffRow[] = [change(), ...contexts(10), change()];

    const folded = foldContextRows(rows, { contextLines: 1, minHidden: 2 });

    expect(folded.map((row) => row.kind)).toEqual([
      'change',
      'context',
      'fold',
      'context',
      'change',
    ]);
  });

  test('折りたたみが隠した行は、展開用に元の順で保持される。', () => {
    const rows: DiffRow[] = [change(), ...contexts(10), change()];

    const folded = foldContextRows(rows);
    const rebuilt = folded.flatMap((row) =>
      row.kind === 'fold' ? row.hiddenRows : [row],
    );

    expect(rebuilt).toEqual(rows);
  });
});
