import { describe, expect, test } from 'vitest';
import {
  DEFAULT_RENDER_PLACEMENT_LIMITS,
  decideRenderPlacement,
  estimateNestingDepth,
} from '../renderPlacement';

describe('estimateNestingDepth (入れ子の深さの見積もり)', () => {
  const cases: Array<{ name: string; markdown: string; expected: number }> = [
    { name: '空の本文は 0', markdown: '', expected: 0 },
    { name: '段落だけの本文は 0', markdown: '段落\n\n別の段落', expected: 0 },
    {
      name: '段落の字下げは 0',
      markdown: '        字下げした段落',
      expected: 0,
    },
    { name: '引用 1 段は 1', markdown: '> 引用', expected: 1 },
    {
      name: '空白を挟んで連なる引用の印は 3',
      markdown: '> > > 引用',
      expected: 3,
    },
    { name: '空白の無い引用の印は 3', markdown: '>>> 引用', expected: 3 },
    { name: 'リスト 1 段は 1', markdown: '- 項目', expected: 1 },
    { name: '番号付きリストも 1', markdown: '1. 項目\n2) 項目', expected: 1 },
    {
      name: '字下げしたリストの 3 段は 5',
      markdown: '- 親\n    - 子\n        - 孫',
      expected: 5,
    },
    {
      name: 'タブで字下げしたリストは 3',
      markdown: '\t- 子',
      expected: 3,
    },
    {
      name: '同じ行に連なるリストの印は 4',
      markdown: '- - - - 項目',
      expected: 4,
    },
    { name: '引用の中のリストは 2', markdown: '> - 項目', expected: 2 },
    {
      name: 'リストの中の引用は 2',
      markdown: '- > 項目',
      expected: 2,
    },
    {
      name: 'リストと引用を交互に重ねた 3 段は 3',
      markdown: '> - > 項目',
      expected: 3,
    },
    {
      name: 'リストの継続行の引用は字下げを足して 5',
      markdown: '- a\n\n    > > > b',
      expected: 5,
    },
    {
      name: '脚注の定義の中の引用は 4',
      markdown: '[^a]: > > > 脚注',
      expected: 4,
    },
    {
      name: '引用の中で字下げしたリストは、段を足して 4',
      markdown: '> - a\n>   - b\n>     - c',
      expected: 4,
    },
    { name: '中身が空のリストの印は 1', markdown: '-', expected: 1 },
    {
      name: '中身が空のリストを字下げして重ねた行は 4',
      markdown: '- a\n  - b\n    - c\n      -',
      expected: 4,
    },
    { name: '引用の印だけの行は 1', markdown: '>', expected: 1 },
    {
      name: '`]` をエスケープした脚注ラベルの定義の中の引用は 4',
      markdown: '[^a\\]]: > > > 脚注',
      expected: 4,
    },
    { name: '`+` のリストの印は 1', markdown: '+ 項目', expected: 1 },
    { name: '`*` のリストの印は 1', markdown: '* 項目', expected: 1 },
    {
      name: '`)` の番号付きリストを連ねた印は 3',
      markdown: '1) 2) 3) 項目',
      expected: 3,
    },
    {
      name: '`+` と `*` を連ねた印は 2',
      markdown: '+ * 項目',
      expected: 2,
    },
    {
      name: '最大の行の値の 3',
      markdown: '> a\n\n> > > b\n\nc',
      expected: 3,
    },
    {
      name: 'CRLF の改行を区切って 2',
      markdown: '> > a\r\n> b',
      expected: 2,
    },
    {
      name: '2 行目だけが深い CRLF の改行を区切って 2',
      markdown: 'a\r\n> > b',
      expected: 2,
    },
    {
      name: '水平線の後ろに CRLF が続いても 0',
      markdown: '- - -\r\n',
      expected: 0,
    },
    {
      name: '異なる印を混ぜた行は水平線にせず 3',
      markdown: '- * -',
      expected: 3,
    },
    {
      name: 'CR だけの改行を区切って 3',
      markdown: 'a\r\r> > > b',
      expected: 3,
    },
    {
      name: '先頭の BOM を読み飛ばして 3',
      markdown: '\uFEFF> > > b',
      expected: 3,
    },
    { name: '水平線 (ハイフン) は 0', markdown: '- - - - -', expected: 0 },
    { name: '水平線 (アスタリスク) は 0', markdown: '* * *', expected: 0 },
    { name: '水平線 (下線) は 0', markdown: '_ _ _', expected: 0 },
    { name: '詰めた水平線は 0', markdown: '-----', expected: 0 },
    {
      name: '字下げした水平線は 0',
      markdown: '  - - - -',
      expected: 0,
    },
    {
      name: '水平線の後ろの引用だけを数えて 1',
      markdown: '- - -\n\n> a',
      expected: 1,
    },
    {
      name: '印の直後に空白の無いハイフンは 0',
      markdown: '-項目',
      expected: 0,
    },
  ];
  test.each(cases)('$name を返すことに成功。', ({ markdown, expected }) => {
    expect(estimateNestingDepth(markdown)).toBe(expected);
  });

  const longCases: Array<{ name: string; markdown: string; expected: number }> =
    [
      {
        name: '5000 段の引用',
        markdown: '> '.repeat(5000) + 'x',
        expected: 5000,
      },
      {
        name: 'リストの後に 5000 段の引用',
        markdown: '- ' + '> '.repeat(5000) + 'x',
        expected: 5001,
      },
      {
        name: '引用とリストを交互に重ねた 4000 段',
        markdown: '> - '.repeat(2000) + 'x',
        expected: 4000,
      },
    ];
  test.each(longCases)(
    '$name の深さを、例外なく見積もることに成功。',
    ({ markdown, expected }) => {
      expect(estimateNestingDepth(markdown)).toBe(expected);
    },
  );

  test('10 万行の入れ子の無い本文で、例外なく 0 を返すことに成功。', () => {
    const markdown = Array.from(
      { length: 100000 },
      (_, index) => `行 ${index}`,
    ).join('\n');
    expect(estimateNestingDepth(markdown)).toBe(0);
  });

  test('10 万行の引用の本文で、1 段のまま例外なく数えることに成功。', () => {
    const markdown = Array.from(
      { length: 100000 },
      (_, index) => `> 行 ${index}`,
    ).join('\n');
    expect(estimateNestingDepth(markdown)).toBe(1);
  });

  test('空白だけが続く 10 万文字の行を、時間をかけず数えることに成功。', () => {
    const startedAt = performance.now();
    expect(estimateNestingDepth(' '.repeat(100000) + 'x')).toBe(0);
    expect(performance.now() - startedAt).toBeLessThan(500);
  });
});

describe('decideRenderPlacement (描画の置き場所の判定)', () => {
  const limits = { maxBytes: 100, maxNestingDepth: 3 };

  test('空の本文を、サーバーで描画すると判定することに成功。', () => {
    expect(decideRenderPlacement('', limits)).toEqual({ placement: 'server' });
  });

  test('ちょうど上限の大きさの本文を、サーバーで描画すると判定することに成功。', () => {
    expect(decideRenderPlacement('a'.repeat(100), limits)).toEqual({
      placement: 'server',
    });
  });

  test('上限より 1 バイト大きい本文を、大きさを理由にブラウザへ回すことに成功。', () => {
    expect(decideRenderPlacement('a'.repeat(101), limits)).toEqual({
      placement: 'browser',
      reason: 'too-large',
    });
  });

  test('日本語を、文字数ではなく UTF-8 のバイト数で比べることに成功 (33 文字は 99 バイト)。', () => {
    expect(decideRenderPlacement('あ'.repeat(33), limits)).toEqual({
      placement: 'server',
    });
  });

  test('日本語 34 文字 (102 バイト) が、上限を超えると判定されることに成功。', () => {
    expect(decideRenderPlacement('あ'.repeat(34), limits)).toEqual({
      placement: 'browser',
      reason: 'too-large',
    });
  });

  test('サロゲートペアの絵文字を、4 バイトで数えることに成功 (25 個は 100 バイト)。', () => {
    expect(decideRenderPlacement('😀'.repeat(25), limits)).toEqual({
      placement: 'server',
    });
    expect(decideRenderPlacement('😀'.repeat(26), limits)).toEqual({
      placement: 'browser',
      reason: 'too-large',
    });
  });

  test('ちょうど上限の入れ子の本文を、サーバーで描画すると判定することに成功。', () => {
    expect(decideRenderPlacement('> > > a', limits)).toEqual({
      placement: 'server',
    });
  });

  test('上限より 1 段深い本文を、深さを理由にブラウザへ回すことに成功。', () => {
    expect(decideRenderPlacement('> > > > a', limits)).toEqual({
      placement: 'browser',
      reason: 'too-deep',
    });
  });

  test('リストの後に続く引用の入れ子を、深さの上限で判定することに成功。', () => {
    expect(decideRenderPlacement('- > > > a', limits)).toEqual({
      placement: 'browser',
      reason: 'too-deep',
    });
  });

  test('大きさと深さの両方が上限を超える場合に、大きさを理由にすることに成功。', () => {
    expect(decideRenderPlacement('> '.repeat(60), limits)).toEqual({
      placement: 'browser',
      reason: 'too-large',
    });
  });

  test('既定の上限が、大きさ 8KiB、深さ 32 であることに成功。', () => {
    expect(DEFAULT_RENDER_PLACEMENT_LIMITS).toEqual({
      maxBytes: 8 * 1024,
      maxNestingDepth: 32,
    });
  });

  test('既定の深さちょうどの本文を、サーバーで描画すると判定することに成功。', () => {
    expect(decideRenderPlacement('> '.repeat(32) + 'x')).toEqual({
      placement: 'server',
    });
  });

  test('3000 段の引用 (約 6KB) を、深さを理由にブラウザへ回し、時間をかけないことに成功。', () => {
    const startedAt = performance.now();
    expect(decideRenderPlacement('> '.repeat(3000) + 'x')).toEqual({
      placement: 'browser',
      reason: 'too-deep',
    });
    expect(performance.now() - startedAt).toBeLessThan(500);
  });

  test('10 万行の本文を、大きさを理由にブラウザへ回し、時間をかけないことに成功。', () => {
    const markdown = Array.from(
      { length: 100000 },
      (_, index) => `行 ${index}`,
    ).join('\n');
    const startedAt = performance.now();
    expect(decideRenderPlacement(markdown)).toEqual({
      placement: 'browser',
      reason: 'too-large',
    });
    expect(performance.now() - startedAt).toBeLessThan(100);
  });

  test('上限を省略した場合に、既定の上限で判定することに成功。', () => {
    const { maxBytes, maxNestingDepth } = DEFAULT_RENDER_PLACEMENT_LIMITS;
    expect(decideRenderPlacement('a'.repeat(maxBytes))).toEqual({
      placement: 'server',
    });
    expect(decideRenderPlacement('a'.repeat(maxBytes + 1))).toEqual({
      placement: 'browser',
      reason: 'too-large',
    });
    expect(
      decideRenderPlacement('> '.repeat(maxNestingDepth + 1) + 'x'),
    ).toEqual({
      placement: 'browser',
      reason: 'too-deep',
    });
  });

  test('既定の上限が、通常の長さの文書 (約 3KB) をサーバーで描画すると判定することに成功。', () => {
    const markdown = '# 題\n\n' + '段落の本文。\n\n- 項目\n'.repeat(120);
    expect(markdown.length).toBeLessThan(
      DEFAULT_RENDER_PLACEMENT_LIMITS.maxBytes / 3,
    );
    expect(decideRenderPlacement(markdown)).toEqual({ placement: 'server' });
  });
});
