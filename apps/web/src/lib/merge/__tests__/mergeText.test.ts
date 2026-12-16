import { describe, expect, it } from 'vitest';
import {
  countSeparatorLines,
  hasConflictMarkers,
  mergeText,
  renderMergedText,
} from '../mergeText';

/** 行の並びを改行でつないだ本文を作る。 */
const lines = (...items: string[]) => items.join('\n') + '\n';

/**
 * 差分の探索が上限まで走る最悪ケースのテストに与えるタイムアウト (ミリ秒)。
 * 探索の費用は編集数の 2 乗に比例し、低速な CI では既定の 5 秒を超えるため、余裕を持たせる。
 */
const WORST_CASE_TIMEOUT_MS = 30_000;

describe('mergeText 3 方向の統合', () => {
  const base = lines('見出し', '', '一段落目', '二段落目', '三段落目');

  it('どちらも変更していない場合は、元の本文のまま、衝突なしで返すことに成功。', () => {
    const result = mergeText(base, base, base);

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(base);
  });

  it('自分だけが変更した場合は、自分の本文を返すことに成功。', () => {
    const mine = lines('見出し', '', '一段落目 (自分)', '二段落目', '三段落目');

    const result = mergeText(base, mine, base);

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(mine);
  });

  it('最新の本文だけが変更した場合は、最新の本文を返すことに成功。', () => {
    const theirs = lines(
      '見出し',
      '',
      '一段落目',
      '二段落目',
      '三段落目 (最新)',
    );

    const result = mergeText(base, base, theirs);

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(theirs);
  });

  it('離れた行をそれぞれが変更した場合は、両方の変更を取り込むことに成功。', () => {
    const mine = lines('見出し (自分)', '', '一段落目', '二段落目', '三段落目');
    const theirs = lines(
      '見出し',
      '',
      '一段落目',
      '二段落目',
      '三段落目 (最新)',
    );

    const result = mergeText(base, mine, theirs);

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(
      lines('見出し (自分)', '', '一段落目', '二段落目', '三段落目 (最新)'),
    );
  });

  it('離れた位置への追記と削除を、それぞれ取り込むことに成功。', () => {
    const mine = lines(
      '見出し',
      '',
      '一段落目',
      '二段落目',
      '三段落目',
      '追記',
    );
    const theirs = lines('見出し', '', '二段落目', '三段落目');

    const result = mergeText(base, mine, theirs);

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(
      lines('見出し', '', '二段落目', '三段落目', '追記'),
    );
  });

  it('同じ行を同じ内容に変更した場合は、衝突にしないことに成功。', () => {
    const changed = lines('見出し', '', '同じ変更', '二段落目', '三段落目');

    const result = mergeText(base, changed, changed);

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(changed);
  });

  it('同じ行を別の内容に変更した場合は、衝突として 3 者の内容を保つことに成功。', () => {
    const mine = lines('見出し', '', '自分の変更', '二段落目', '三段落目');
    const theirs = lines('見出し', '', '最新の変更', '二段落目', '三段落目');

    const result = mergeText(base, mine, theirs);

    expect(result.hasConflict).toBe(true);
    expect(result.segments.filter((s) => s.kind === 'conflict')).toEqual([
      {
        kind: 'conflict',
        base: ['一段落目'],
        mine: ['自分の変更'],
        theirs: ['最新の変更'],
      },
    ]);
  });

  it('隣り合う行をそれぞれが変更した場合は、衝突として扱うことに成功。', () => {
    const mine = lines('見出し', '', '自分の変更', '二段落目', '三段落目');
    const theirs = lines('見出し', '', '一段落目', '最新の変更', '三段落目');

    const result = mergeText(base, mine, theirs);

    expect(result.hasConflict).toBe(true);
  });

  it('一方が削除し、他方が同じ行を変更した場合は、衝突として扱うことに成功。', () => {
    const mine = lines('見出し', '', '二段落目', '三段落目');
    const theirs = lines(
      '見出し',
      '',
      '一段落目 (最新)',
      '二段落目',
      '三段落目',
    );

    const result = mergeText(base, mine, theirs);

    expect(result.hasConflict).toBe(true);
    expect(result.segments.filter((s) => s.kind === 'conflict')).toEqual([
      {
        kind: 'conflict',
        base: ['一段落目'],
        mine: [],
        theirs: ['一段落目 (最新)'],
      },
    ]);
  });

  it('同じ位置への別々の追記は、衝突として両方の内容を保つことに成功。', () => {
    const mine = lines(
      '見出し',
      '',
      '一段落目',
      '自分の追記',
      '二段落目',
      '三段落目',
    );
    const theirs = lines(
      '見出し',
      '',
      '一段落目',
      '最新の追記',
      '二段落目',
      '三段落目',
    );

    const result = mergeText(base, mine, theirs);

    expect(result.hasConflict).toBe(true);
    const conflict = result.segments.find((s) => s.kind === 'conflict');
    expect(conflict).toMatchObject({
      mine: ['自分の追記'],
      theirs: ['最新の追記'],
    });
  });

  it('改行コードが CRLF の本文でも、LF にそろえて統合することに成功。', () => {
    const mine = '見出し (自分)\r\n\r\n一段落目\r\n二段落目\r\n三段落目\r\n';
    const theirs = lines(
      '見出し',
      '',
      '一段落目',
      '二段落目',
      '三段落目 (最新)',
    );

    const result = mergeText(base, mine, theirs);

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(
      lines('見出し (自分)', '', '一段落目', '二段落目', '三段落目 (最新)'),
    );
  });

  it('衝突の区間は、前後の変更のない行を含めず、範囲内の行の並びを保つことに成功。', () => {
    const wide = lines('a', 'b', 'c', 'd', 'e', 'f');
    const mine = lines('a', 'B1', 'c', 'D1', 'e', 'f');
    const theirs = lines('a', 'B2', 'c', 'd', 'e', 'f');

    const result = mergeText(wide, mine, theirs);

    expect(result.segments).toEqual([
      { kind: 'text', lines: ['a'] },
      { kind: 'conflict', base: ['b'], mine: ['B1'], theirs: ['B2'] },
      { kind: 'text', lines: ['c', 'D1', 'e', 'f'] },
    ]);
  });

  it('片側が連なる複数の変更で範囲が広がる場合も、範囲内の行をすべて保つことに成功。', () => {
    const wide = lines('a', 'b', 'c', 'd', 'e', 'f', 'g');
    const mine = lines('a', 'B1', 'c', 'D1', 'e', 'f', 'g');
    const theirs = lines('a', 'b', 'C2', 'd', 'e', 'f', 'g');

    const result = mergeText(wide, mine, theirs);

    expect(result.segments).toEqual([
      { kind: 'text', lines: ['a'] },
      {
        kind: 'conflict',
        base: ['b', 'c', 'd'],
        mine: ['B1', 'c', 'D1'],
        theirs: ['b', 'C2', 'd'],
      },
      { kind: 'text', lines: ['e', 'f', 'g'] },
    ]);
  });

  it('離れた 2 か所の衝突を、それぞれ別の区間として返すことに成功。', () => {
    const wide = lines('a', 'b', 'c', 'd', 'e');
    const mine = lines('a1', 'b', 'c', 'd', 'e1');
    const theirs = lines('a2', 'b', 'c', 'd', 'e2');

    const result = mergeText(wide, mine, theirs);

    expect(
      result.segments.filter((segment) => segment.kind === 'conflict'),
    ).toHaveLength(2);
  });

  it('base と theirs が CRLF の本文でも、LF にそろえて統合することに成功。', () => {
    const crlf = (text: string) => text.replace(/\n/g, '\r\n');
    const mine = lines('見出し (自分)', '', '一段落目', '二段落目', '三段落目');

    const result = mergeText(
      crlf(base),
      mine,
      crlf(lines('見出し', '', '一段落目', '二段落目', '三段落目 (最新)')),
    );

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(
      lines('見出し (自分)', '', '一段落目', '二段落目', '三段落目 (最新)'),
    );
  });

  it('元の本文が空の場合は、両方の内容を保った衝突を返すことに成功。', () => {
    const result = mergeText('', '自分\n', '最新\n');

    expect(result.segments).toEqual([
      {
        kind: 'conflict',
        base: [],
        mine: ['自分'],
        theirs: ['最新'],
      },
    ]);
  });

  it('末尾の改行の有無だけが違う場合は、偽の衝突にしないことに成功。', () => {
    const result = mergeText('a\nb\n', 'a\nb', 'a\nb\nc\n');

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe('a\nb\nc');
  });

  it('自分の編集後の本文が改行で終わる場合は、出力も改行で終わることに成功。', () => {
    const result = mergeText('a\nb', 'a\nb\n', 'a\nb\nc');

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe('a\nb\nc\n');
  });

  it('最新の本文が先に始まる範囲で、自分の変更と重なる場合は、衝突として両方を保つことに成功。', () => {
    const wide = lines('a', 'b', 'c', 'd');
    const mine = lines('a', 'b', 'C1', 'D1');
    const theirs = lines('a', 'B2', 'C2', 'd');

    const result = mergeText(wide, mine, theirs);

    expect(result.segments).toEqual([
      { kind: 'text', lines: ['a'] },
      {
        kind: 'conflict',
        base: ['b', 'c', 'd'],
        mine: ['b', 'C1', 'D1'],
        theirs: ['B2', 'C2', 'd'],
      },
    ]);
  });

  it('自分が変更し、最新の本文が同じ行を削除した場合は、衝突として両方を保つことに成功。', () => {
    const mine = lines('見出し', '', '一段落目 (自分)', '二段落目', '三段落目');
    const theirs = lines('見出し', '', '二段落目', '三段落目');

    const result = mergeText(base, mine, theirs);

    expect(result.segments.filter((s) => s.kind === 'conflict')).toEqual([
      {
        kind: 'conflict',
        base: ['一段落目'],
        mine: ['一段落目 (自分)'],
        theirs: [],
      },
    ]);
  });

  it(
    '編集の数が探索の上限を超える大きな書き換えは、捨てずに取り込むことに成功。',
    () => {
      const many = Array.from({ length: 6000 }, (_, i) => `元 ${i}`);
      const rewritten = many.map((_, i) => `最新 ${i}`);
      const bigBase = lines(...many);
      const bigTheirs = lines(...rewritten);

      const result = mergeText(bigBase, bigBase, bigTheirs);

      expect(result.hasConflict).toBe(false);
      expect(renderMergedText(result)).toBe(bigTheirs);
    },
    WORST_CASE_TIMEOUT_MS,
  );

  it(
    '編集の数が探索の上限を超える書き換えを双方が行った場合は、衝突として両方を保つことに成功。',
    () => {
      const many = Array.from({ length: 6000 }, (_, i) => `元 ${i}`);
      const bigBase = lines(...many);
      const bigMine = lines(...many.map((_, i) => `自分 ${i}`));
      const bigTheirs = lines(...many.map((_, i) => `最新 ${i}`));

      const result = mergeText(bigBase, bigMine, bigTheirs);

      expect(result.hasConflict).toBe(true);
      const conflict = result.segments.find((s) => s.kind === 'conflict');
      expect(conflict).toMatchObject({
        mine: expect.arrayContaining(['自分 0', '自分 5999']),
        theirs: expect.arrayContaining(['最新 0', '最新 5999']),
      });
    },
    WORST_CASE_TIMEOUT_MS,
  );

  it('双方が同じ段落を追加し、片側が別の行も変更した場合は、段落を重複させないことに成功。', () => {
    const doc = lines('見出し', '', '末尾の段落', '最終行');
    const mine = lines('見出し', '', '追加', '', '末尾の段落', '最終行');
    const theirs = lines('新見出し', '', '追加', '', '末尾の段落', '最終行');

    const result = mergeText(doc, mine, theirs);

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(theirs);
  });

  it('双方が同じ行の並びを削除した場合は、1 回だけ反映し、衝突にしないことに成功。', () => {
    const doc = lines('a', '', 'b', '', 'c');
    const result = mergeText(doc, lines('a', '', 'c'), lines('a', '', 'c'));

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(lines('a', '', 'c'));
  });

  it('片側だけが、空行を挟んだ段落を追加した場合は、追加した段落を 1 つだけ取り込むことに成功。', () => {
    const doc = lines('見出し', '', '末尾の段落');
    const mine = lines('見出し', '', '追加', '', '末尾の段落');
    const theirs = lines('新見出し', '', '末尾の段落');

    const result = mergeText(doc, mine, theirs);

    expect(result.hasConflict).toBe(false);
    expect(renderMergedText(result)).toBe(
      lines('新見出し', '', '追加', '', '末尾の段落'),
    );
  });

  it('空行 1 行だけの本文は、そのまま返すことに成功。', () => {
    const result = mergeText('\n', '\n', '\n');

    expect(renderMergedText(result)).toBe('\n');
  });

  it('元の本文が空で、自分だけが空行 1 行を足した場合は、その行を保つことに成功。', () => {
    const result = mergeText('', '\n', '');

    expect(renderMergedText(result)).toBe('\n');
  });

  it('隣り合う行の衝突は、両側の内容を保つことに成功。', () => {
    const mine = lines('見出し', '', '自分の変更', '二段落目', '三段落目');
    const theirs = lines('見出し', '', '一段落目', '最新の変更', '三段落目');

    const result = mergeText(base, mine, theirs);

    expect(result.segments.filter((s) => s.kind === 'conflict')).toEqual([
      {
        kind: 'conflict',
        base: ['一段落目', '二段落目'],
        mine: ['自分の変更', '二段落目'],
        theirs: ['一段落目', '最新の変更'],
      },
    ]);
  });

  it('衝突のない統合の結果は、衝突のない箇所を 1 つにまとめた 1 区間として返すことに成功。', () => {
    const mine = lines('見出し (自分)', '', '一段落目', '二段落目', '三段落目');
    const theirs = lines(
      '見出し',
      '',
      '一段落目',
      '二段落目',
      '三段落目 (最新)',
    );

    const result = mergeText(base, mine, theirs);

    expect(result.segments).toHaveLength(1);
    expect(result.segments[0].kind).toBe('text');
  });
});

describe('renderMergedText 衝突の印の出力', () => {
  const base = lines('見出し', '', '一段落目', '二段落目');
  const mine = lines('見出し', '', '自分の変更', '二段落目');
  const theirs = lines('見出し', '', '最新の変更', '二段落目');

  it('衝突を、自分と最新の本文を区切る印で囲んで出力することに成功。', () => {
    const rendered = renderMergedText(mergeText(base, mine, theirs));

    expect(rendered).toBe(
      lines(
        '見出し',
        '',
        '<<<<<<< 自分の編集',
        '自分の変更',
        '=======',
        '最新の変更',
        '>>>>>>> 最新の本文',
        '二段落目',
      ),
    );
  });

  it('印の名前を指定した場合は、その名前で出力することに成功。', () => {
    const rendered = renderMergedText(mergeText(base, mine, theirs), {
      mineLabel: 'A',
      theirsLabel: 'B',
    });

    expect(rendered).toContain('<<<<<<< A\n');
    expect(rendered).toContain('>>>>>>> B\n');
  });

  it('開始か終了の印が 1 行でも残っていれば、残っていると判定し、無ければ判定しないことに成功。', () => {
    const rendered = renderMergedText(mergeText(base, mine, theirs));
    const withoutStart = rendered.replace('<<<<<<< 自分の編集\n', '');
    const withoutEnd = rendered.replace('>>>>>>> 最新の本文\n', '');
    const resolved = lines('見出し', '', '自分の変更', '二段落目');

    expect(hasConflictMarkers(rendered)).toBe(true);
    expect(hasConflictMarkers(withoutStart)).toBe(true);
    expect(hasConflictMarkers(withoutEnd)).toBe(true);
    expect(hasConflictMarkers(resolved)).toBe(false);
  });

  it('見出しの下線と同じ形の区切りだけの本文は、印として判定しないことに成功。', () => {
    expect(hasConflictMarkers(lines('題', '=======', '本文'))).toBe(false);
  });

  it('印の名前を指定した出力は、同じ名前を指定した場合に判定することに成功。', () => {
    const options = { mineLabel: 'A', theirsLabel: 'B' };
    const rendered = renderMergedText(mergeText(base, mine, theirs), options);

    expect(hasConflictMarkers(rendered, options)).toBe(true);
    expect(hasConflictMarkers(rendered)).toBe(false);
  });

  it('行数が非常に多い本文でも、例外にならず統合することに成功。', () => {
    const many = Array.from({ length: 300_000 }, (_, i) => `行 ${i}`);
    const bigBase = many.join('\n');
    const bigMine = ['先頭の追記', ...many].join('\n');
    const bigTheirs = [...many, '末尾の追記'].join('\n');

    const result = mergeText(bigBase, bigMine, bigTheirs);

    expect(result.hasConflict).toBe(false);
    const rendered = renderMergedText(result).split('\n');
    expect(rendered.length).toBe(300_002);
    expect(rendered[0]).toBe('先頭の追記');
    expect(rendered.at(-1)).toBe('末尾の追記');
  });

  it('区切りの行の数を、見出しの下線を含めて数えることに成功。', () => {
    expect(
      countSeparatorLines(lines('題', '=======', '本文', '=======', '末')),
    ).toBe(2);
    expect(countSeparatorLines('====== \n========\n')).toBe(0);
    expect(countSeparatorLines('')).toBe(0);
  });
});
