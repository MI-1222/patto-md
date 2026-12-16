import { describe, expect, test } from 'vitest';
import {
  computeDiff,
  computeWordParts,
  DiffTooLargeError,
  foldContextRows,
  type DiffChangeRow,
  type DiffContextRow,
  type DiffRow,
} from '../diff';

/** 変更の行だけを取り出す。 */
const changesOf = (rows: DiffRow[]) =>
  rows.filter((row): row is DiffChangeRow => row.kind === 'change');

/**
 * 差分の探索が編集の数の上限まで走る最悪ケースのテストに与える、計算とテストのタイムアウト (ミリ秒)。
 * 探索の費用は編集数の 2 乗に比例し、低速な CI では既定の計算の打ち切り (3 秒) と
 * テストの既定 (5 秒) を超えるため、編集の数の上限だけを検証できるよう余裕を持たせる。
 */
const WORST_CASE_TIMEOUT_MS = 60_000;

describe('computeDiff', () => {
  test('同じ本文の、変更の無い行だけと統計 0 の取得に成功。', () => {
    const result = computeDiff('a\nb\n', 'a\nb\n');

    expect(result.stats).toEqual({ added: 0, removed: 0 });
    expect(result.rows).toEqual([
      { kind: 'context', oldLine: 1, newLine: 1, text: 'a' },
      { kind: 'context', oldLine: 2, newLine: 2, text: 'b' },
    ]);
  });

  test('両方が空の場合の、行が無い結果の取得に成功。', () => {
    expect(computeDiff('', '')).toEqual({
      rows: [],
      stats: { added: 0, removed: 0 },
    });
  });

  test('空から本文への変更で、すべての行が追加になる。', () => {
    const result = computeDiff('', 'a\nb');

    expect(result.stats).toEqual({ added: 2, removed: 0 });
    expect(changesOf(result.rows).map((row) => row.added?.text)).toEqual([
      'a',
      'b',
    ]);
    expect(changesOf(result.rows).every((row) => row.removed === null)).toBe(
      true,
    );
  });

  test('本文から空への変更で、すべての行が削除になる。', () => {
    const result = computeDiff('a\nb', '');

    expect(result.stats).toEqual({ added: 0, removed: 2 });
    expect(changesOf(result.rows).map((row) => row.removed?.text)).toEqual([
      'a',
      'b',
    ]);
  });

  test('1 行の置き換えで、削除と追加が対になり、単語単位の差分が付く。', () => {
    const result = computeDiff('abc def\n', 'abc xyz\n');

    expect(result.stats).toEqual({ added: 1, removed: 1 });
    const [change] = changesOf(result.rows);
    expect(change.removed?.lineNumber).toBe(1);
    expect(change.added?.lineNumber).toBe(1);
    expect(change.removed?.parts).toEqual([
      { text: 'abc ', changed: false },
      { text: 'def', changed: true },
    ]);
    expect(change.added?.parts).toEqual([
      { text: 'abc ', changed: false },
      { text: 'xyz', changed: true },
    ]);
  });

  test('日本語の行の、単語単位の差分の取得に成功。', () => {
    const result = computeDiff('認証は不要で', '認証は任意で');

    const [change] = changesOf(result.rows);
    expect(
      change.removed?.parts?.filter((part) => part.changed).map((p) => p.text),
    ).toEqual(['不要']);
    expect(
      change.added?.parts?.filter((part) => part.changed).map((p) => p.text),
    ).toEqual(['任意']);
  });

  test('途中への行の追加で、後続の行番号が比較元と比較先でずれる。', () => {
    const result = computeDiff('a\nc\n', 'a\nb\nc\n');

    expect(result.stats).toEqual({ added: 1, removed: 0 });
    expect(result.rows).toEqual([
      { kind: 'context', oldLine: 1, newLine: 1, text: 'a' },
      {
        kind: 'change',
        removed: null,
        added: { lineNumber: 2, text: 'b', parts: null },
      },
      { kind: 'context', oldLine: 2, newLine: 3, text: 'c' },
    ]);
  });

  test('削除が追加より多い場合は、同じ位置の行だけが対になり、残りは削除だけの行になる。', () => {
    const result = computeDiff('x\ny\nz\n', 'X\n');

    expect(result.stats).toEqual({ added: 1, removed: 3 });
    const changes = changesOf(result.rows);
    expect(changes).toHaveLength(3);
    expect(changes[0].removed?.text).toBe('x');
    expect(changes[0].added?.text).toBe('X');
    expect(changes[0].removed?.parts).not.toBeNull();
    expect(changes[1].added).toBeNull();
    expect(changes[1].removed?.parts).toBeNull();
    expect(changes[2].added).toBeNull();
  });

  test('改行コードの違いを、差分にしない。', () => {
    const result = computeDiff('a\r\nb\r\n', 'a\nb\n');

    expect(result.stats).toEqual({ added: 0, removed: 0 });
  });

  test('末尾の改行の有無を、差分にしない。', () => {
    expect(computeDiff('a\nb', 'a\nb\n').stats).toEqual({
      added: 0,
      removed: 0,
    });
    expect(computeDiff('a\nb\n', 'a\nb').stats).toEqual({
      added: 0,
      removed: 0,
    });
  });

  test('空行の追加を、追加された行として数える。', () => {
    const result = computeDiff('a\nb\n', 'a\n\nb\n');

    expect(result.stats).toEqual({ added: 1, removed: 0 });
    expect(changesOf(result.rows)[0].added?.text).toBe('');
  });

  test('編集の数が上限を超えた場合の、DiffTooLargeError の送出に成功。', () => {
    const oldText = Array.from({ length: 50 }, (_, i) => `旧 ${i}`).join('\n');
    const newText = Array.from({ length: 50 }, (_, i) => `新 ${i}`).join('\n');

    expect(() => computeDiff(oldText, newText, { maxEditLength: 5 })).toThrow(
      DiffTooLargeError,
    );
  });

  test('上限の指定が無い場合は、既定の上限の範囲で、編集の数が多くても計算に成功。', () => {
    const oldText = Array.from({ length: 200 }, (_, i) => `旧 ${i}`).join('\n');
    const newText = Array.from({ length: 200 }, (_, i) => `新 ${i}`).join('\n');

    expect(computeDiff(oldText, newText).stats).toEqual({
      added: 200,
      removed: 200,
    });
  });

  test('複数の変更の塊で、比較元と比較先の行番号が、それぞれ正しく進む。', () => {
    const result = computeDiff('a\nb\nc\nd\ne\n', 'a\nB1\nB2\nc\nd\n');

    expect(result.stats).toEqual({ added: 2, removed: 2 });
    expect(result.rows).toEqual([
      { kind: 'context', oldLine: 1, newLine: 1, text: 'a' },
      expect.objectContaining({
        kind: 'change',
        removed: expect.objectContaining({ lineNumber: 2, text: 'b' }),
        added: expect.objectContaining({ lineNumber: 2, text: 'B1' }),
      }),
      expect.objectContaining({
        kind: 'change',
        removed: null,
        added: expect.objectContaining({ lineNumber: 3, text: 'B2' }),
      }),
      { kind: 'context', oldLine: 3, newLine: 4, text: 'c' },
      { kind: 'context', oldLine: 4, newLine: 5, text: 'd' },
      expect.objectContaining({
        kind: 'change',
        removed: expect.objectContaining({ lineNumber: 5, text: 'e' }),
        added: null,
      }),
    ]);
  });

  test('先頭の行と末尾の行の変更の取得に成功。', () => {
    const result = computeDiff('a\nb\nc', 'A\nb\nC');

    expect(result.stats).toEqual({ added: 2, removed: 2 });
    const changes = changesOf(result.rows);
    expect(changes.map((row) => row.removed?.lineNumber)).toEqual([1, 3]);
    expect(changes.map((row) => row.added?.lineNumber)).toEqual([1, 3]);
    expect(result.rows[1]).toEqual({
      kind: 'context',
      oldLine: 2,
      newLine: 2,
      text: 'b',
    });
  });

  test('サロゲートペアと結合文字を含む行でも、部分の文字列が壊れない。', () => {
    const result = computeDiff('😀 ok 👍🏽 é', '😀 ng 👍🏽 é');

    const [change] = changesOf(result.rows);
    const joined = (parts: { text: string }[] | null | undefined) =>
      (parts ?? []).map((part) => part.text).join('');
    expect(joined(change.removed?.parts)).toBe('😀 ok 👍🏽 é');
    expect(joined(change.added?.parts)).toBe('😀 ng 👍🏽 é');
    for (const part of [
      ...(change.removed?.parts ?? []),
      ...(change.added?.parts ?? []),
    ]) {
      // 孤立したサロゲートがあると、文字列の符号化で置換文字に変わる。
      expect(part.text.isWellFormed()).toBe(true);
    }
  });

  test('改行だけの本文は空行 1 行として扱い、空の本文との差分になる。', () => {
    expect(computeDiff('\n', '').stats).toEqual({ added: 0, removed: 1 });
    expect(computeDiff('', '\n').stats).toEqual({ added: 1, removed: 0 });
    expect(computeDiff('\n', '\n').stats).toEqual({ added: 0, removed: 0 });
  });

  test('編集の数が上限ちょうどの場合は成功し、1 つ下げると失敗する。', () => {
    const oldText = 'a\nb\nc';
    const newText = 'a\nX\nc';
    // 削除 1 と追加 1 の編集の数は 2 である。
    expect(computeDiff(oldText, newText, { maxEditLength: 2 }).stats).toEqual({
      added: 1,
      removed: 1,
    });
    expect(() => computeDiff(oldText, newText, { maxEditLength: 1 })).toThrow(
      DiffTooLargeError,
    );
  });

  test('長い行の対には、単語単位の差分を付けず、行の差分は取得できる。', () => {
    const longLine = (word: string) => `${'あ '.repeat(1500)}${word}`;
    const result = computeDiff(longLine('x'), longLine('y'));

    const [change] = changesOf(result.rows);
    expect(result.stats).toEqual({ added: 1, removed: 1 });
    expect(change.removed?.parts).toBeNull();
    expect(change.added?.parts).toBeNull();
  });

  test('行長の上限に収まっても、単語単位の編集が多い対には、単語単位の差分を付けない。', () => {
    const words = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => `${prefix}${i}`).join(' ');

    const many = changesOf(computeDiff(words('a', 300), words('b', 300)).rows);
    expect(many[0].removed?.text.length).toBeLessThan(2000);
    expect(many[0].removed?.parts).toBeNull();
    expect(many[0].added?.parts).toBeNull();

    const few = changesOf(computeDiff(words('a', 150), words('b', 150)).rows);
    expect(few[0].removed?.parts).not.toBeNull();
    expect(few[0].added?.parts).not.toBeNull();
  });

  test('単語単位の差分を付ける対の数に上限があり、超えた分は parts が null になる。', () => {
    const count = 2100;
    const oldText = Array.from({ length: count }, (_, i) => `x${i} old`).join(
      '\n',
    );
    const newText = Array.from({ length: count }, (_, i) => `x${i} new`).join(
      '\n',
    );
    const changes = changesOf(
      computeDiff(oldText, newText, { maxEditLength: 10_000 }).rows,
    );

    expect(changes).toHaveLength(count);
    expect(changes[0].added?.parts).not.toBeNull();
    expect(changes[1999].added?.parts).not.toBeNull();
    expect(changes[2000].added?.parts).toBeNull();
    expect(changes[count - 1].removed?.parts).toBeNull();
  });

  test(
    '既定の上限は、3000 行の全変更を計算し、3001 行の全変更で DiffTooLargeError を送出。',
    () => {
      const lines = (prefix: string, count: number) =>
        Array.from({ length: count }, (_, i) => `${prefix}${i}`).join('\n');

      const options = { timeoutMs: WORST_CASE_TIMEOUT_MS };

      expect(
        computeDiff(lines('o', 3000), lines('n', 3000), options).stats,
      ).toEqual({
        added: 3000,
        removed: 3000,
      });
      expect(() =>
        computeDiff(lines('o', 3001), lines('n', 3001), options),
      ).toThrow(DiffTooLargeError);
    },
    WORST_CASE_TIMEOUT_MS,
  );

  test('失敗する対が続いても、単語単位の差分を試みる対の数に上限があり、計算が長引かない。', () => {
    // 行長の上限に収まり、編集の上限を超える対を、行数の上限いっぱいまで並べる。
    const line = (prefix: string) =>
      Array.from({ length: 300 }, (_, i) => `${prefix}${i}`).join(' ');
    const oldText = Array.from({ length: 2500 }, () => line('a')).join('\n');
    const newText = Array.from({ length: 2500 }, () => line('b')).join('\n');

    const startedAt = performance.now();
    const result = computeDiff(oldText, newText);
    const elapsed = performance.now() - startedAt;

    expect(result.stats).toEqual({ added: 2500, removed: 2500 });
    // 単語単位の差分の打ち切りが無い場合は、10 秒を超える。
    expect(elapsed).toBeLessThan(5000);
  });

  test('大きな追加だけの本文でも、引数の上限を超えず、計算に成功。', () => {
    const lineCount = 150_000;
    const newText = Array.from({ length: lineCount }, (_, i) => `l${i}`).join(
      '\n',
    );

    const result = computeDiff('', newText, {
      maxEditLength: 1_000_000,
      timeoutMs: 60_000,
    });

    expect(result.stats).toEqual({ added: lineCount, removed: 0 });
    expect(result.rows).toHaveLength(lineCount);
  });

  test('計算の時間の上限を超えた場合の、DiffTooLargeError の送出に成功。', () => {
    const oldText = Array.from({ length: 4000 }, (_, i) => `旧 ${i}`).join(
      '\n',
    );
    const newText = Array.from({ length: 4000 }, (_, i) => `新 ${i}`).join(
      '\n',
    );

    expect(() =>
      computeDiff(oldText, newText, { maxEditLength: 100_000, timeoutMs: 1 }),
    ).toThrow(DiffTooLargeError);
  });
});

describe('computeDiff の先頭と末尾の一致する行の除外', () => {
  /** 行の並びから、比較元と比較先の本文を復元する。 */
  const restore = (rows: DiffRow[]) => {
    const oldLines: string[] = [];
    const newLines: string[] = [];
    for (const row of rows) {
      if (row.kind === 'context') {
        oldLines.push(row.text);
        newLines.push(row.text);
      } else {
        if (row.removed) oldLines.push(row.removed.text);
        if (row.added) newLines.push(row.added.text);
      }
    }
    return { oldLines, newLines };
  };

  test('先頭と末尾が一致する本文で、中間の変更の行番号が、元の本文での位置になる。', () => {
    const result = computeDiff('a\nb\nc\nd\ne\n', 'a\nb\nX\nd\ne\n');

    expect(result.rows).toEqual([
      { kind: 'context', oldLine: 1, newLine: 1, text: 'a' },
      { kind: 'context', oldLine: 2, newLine: 2, text: 'b' },
      expect.objectContaining({
        kind: 'change',
        removed: expect.objectContaining({ lineNumber: 3, text: 'c' }),
        added: expect.objectContaining({ lineNumber: 3, text: 'X' }),
      }),
      { kind: 'context', oldLine: 4, newLine: 4, text: 'd' },
      { kind: 'context', oldLine: 5, newLine: 5, text: 'e' },
    ]);
  });

  test('行数が変わる変更で、末尾の変更の無い行の行番号が、比較元と比較先で別々になる。', () => {
    const result = computeDiff('a\nb\nz\n', 'a\nb\nx\ny\nz\n');

    expect(result.stats).toEqual({ added: 2, removed: 0 });
    const tail = result.rows.at(-1);
    expect(tail).toEqual({
      kind: 'context',
      oldLine: 3,
      newLine: 5,
      text: 'z',
    });
  });

  test('同じ行が繰り返される本文でも、行の並びから両方の本文を復元できる。', () => {
    const oldText = 'x\nx\nx\ny\nx\nx\n';
    const newText = 'x\nx\nz\nx\nx\nx\n';

    const { oldLines, newLines } = restore(computeDiff(oldText, newText).rows);

    expect(oldLines.join('\n') + '\n').toBe(oldText);
    expect(newLines.join('\n') + '\n').toBe(newText);
  });

  test('比較元が比較先の先頭の部分だけの場合は、残りがすべて追加になる。', () => {
    const result = computeDiff('a\nb\n', 'a\nb\nc\nd\n');

    expect(result.stats).toEqual({ added: 2, removed: 0 });
    expect(result.rows.slice(0, 2).every((row) => row.kind === 'context')).toBe(
      true,
    );
  });
});

describe('computeDiff の単語単位の差分の後回し (`deferWordDiff`)', () => {
  test('対の行は parts が null で、wordDiffPending が true になる。', () => {
    const result = computeDiff('abc def\n', 'abc xyz\n', {
      deferWordDiff: true,
    });

    const [change] = changesOf(result.rows);
    expect(change.removed?.parts).toBeNull();
    expect(change.added?.parts).toBeNull();
    expect(change.wordDiffPending).toBe(true);
  });

  test('対にならない行と、指定しない場合の対の行には、wordDiffPending が付かない。', () => {
    const deferred = changesOf(
      computeDiff('a\n', 'a\nb\n', { deferWordDiff: true }).rows,
    );
    expect(deferred[0].wordDiffPending).toBeUndefined();

    const eager = changesOf(computeDiff('abc def\n', 'abc xyz\n').rows);
    expect(eager[0].wordDiffPending).toBeUndefined();
    expect(eager[0].added?.parts).not.toBeNull();
  });

  test('後回しにしても、行の本文と行番号と統計は変わらない。', () => {
    const oldText = 'a\nb\nc\nd\n';
    const newText = 'a\nB\nc\nD\nE\n';
    /** 単語単位の差分と、後回しの印を除いた、行の内容。 */
    const essence = (rows: DiffRow[]) =>
      rows.map((row) =>
        row.kind === 'context'
          ? row
          : {
              removed: row.removed && [
                row.removed.lineNumber,
                row.removed.text,
              ],
              added: row.added && [row.added.lineNumber, row.added.text],
            },
      );

    const eager = computeDiff(oldText, newText);
    const deferred = computeDiff(oldText, newText, { deferWordDiff: true });

    expect(deferred.stats).toEqual(eager.stats);
    expect(essence(deferred.rows)).toEqual(essence(eager.rows));
  });

  test('片側だけが増える本文は、編集の数の上限にかからず、すべて追加になる。', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `l${i}`).join('\n');

    const result = computeDiff('head\ntail', `head\n${lines}\ntail`, {
      maxEditLength: 1,
    });

    expect(result.stats).toEqual({ added: 50, removed: 0 });
  });
});

describe('computeWordParts', () => {
  test('対の行の、変更された語の部分を求める。', () => {
    const parts = computeWordParts('abc def', 'abc xyz');

    expect(parts?.removedParts).toEqual([
      { text: 'abc ', changed: false },
      { text: 'def', changed: true },
    ]);
    expect(parts?.addedParts).toEqual([
      { text: 'abc ', changed: false },
      { text: 'xyz', changed: true },
    ]);
  });

  test('長い行の対と、打ち切りの時間が 0 の場合は、null を返す。', () => {
    expect(
      computeWordParts('あ '.repeat(1500) + 'x', 'あ '.repeat(1500) + 'y'),
    ).toBeNull();
    expect(computeWordParts('abc def', 'abc xyz', 0)).toBeNull();
  });
});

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
