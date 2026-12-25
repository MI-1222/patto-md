import { describe, expect, it } from 'vitest';
import { createCli } from '../src/index.ts';
import {
  collectRawOptionValues,
  restoreRawStringOptions,
} from '../src/lib/raw-options.ts';

const FLAGS = { folder: ['--folder', '-f'], tag: ['--tag'] };

/** `node patto-md` に続く引数を、`process.argv` の形にする。 */
const argv = (...rest: string[]) => ['node', 'patto-md', ...rest];

describe('生の引数からのオプションの取り出し(`collectRawOptionValues`)', () => {
  it.each([
    ['空白区切り', argv('publish', 'a.md', '--tag', '007'), { tag: ['007'] }],
    ['等号区切り', argv('publish', 'a.md', '--tag=007'), { tag: ['007'] }],
    [
      '短い形',
      argv('publish', 'a.md', '-f', 'team-notes'),
      { folder: ['team-notes'] },
    ],
    [
      '短い形の等号区切り',
      argv('publish', 'a.md', '-f=00123'),
      { folder: ['00123'] },
    ],
    ['繰り返し', argv('--tag', 'a', '--tag', 'b,c'), { tag: ['a', 'b,c'] }],
    [
      '複数のオプションの混在',
      argv('--folder', '00123', '--tag', '1e3', '--title', 'x'),
      { folder: ['00123'], tag: ['1e3'] },
    ],
    ['等号の後が空', argv('--tag='), { tag: [''] }],
    ['値の後ろの等号を含む値', argv('--tag=a=b'), { tag: ['a=b'] }],
  ])('%sの値を、書かれたとおりに取り出す。', (_name, input, expected) => {
    expect(collectRawOptionValues(input, FLAGS)).toEqual(expected);
  });

  it.each([
    ['末尾で値が無い', argv('--tag')],
    ['次がフラグ', argv('--tag', '--no-copy')],
    ['次が短いフラグ', argv('--tag', '-t', 'x')],
    ['次が区切りの --', argv('--tag', '--', 'a.md')],
  ])('%sときは、空文字列を値にする。', (_name, input) => {
    expect(collectRawOptionValues(input, FLAGS).tag).toEqual(['']);
  });

  it('空文字列の値を、空文字列として取り出す。', () => {
    expect(collectRawOptionValues(argv('--tag', ''), FLAGS)).toEqual({
      tag: [''],
    });
  });

  it('-- より後ろと、対象でないフラグは読まない。', () => {
    expect(
      collectRawOptionValues(
        argv('--other', '--tag', 'a', '--', '--tag', 'b'),
        FLAGS,
      ),
    ).toEqual({ tag: ['a'] });
  });

  it('実行ファイルとスクリプトの位置は、フラグとして読まない。', () => {
    expect(collectRawOptionValues(['--tag', 'x', 'a.md'], FLAGS)).toEqual({});
  });

  it('対象のフラグが無ければ、空の結果を返す。', () => {
    expect(collectRawOptionValues(argv('publish', 'a.md'), FLAGS)).toEqual({});
  });
});

describe('数値に変換された指定の復元(`restoreRawStringOptions`)', () => {
  /** 実際の解析の結果に、復元をかけたオプションを返す。 */
  function parseAndRestore(...rest: string[]) {
    const cli = createCli();
    cli.parse(argv(...rest), { run: false });
    // 解析の結果は、先頭の 0 や指数表記が失われた数値になっている。
    const before = { ...cli.options };
    restoreRawStringOptions(cli.options, argv(...rest));
    return { before, after: cli.options };
  }

  it('先頭の 0 や指数表記を含む指定を、元の文字列に戻す。', () => {
    const { before, after } = parseAndRestore(
      'publish',
      'a.md',
      '--folder',
      '00123',
      '--tag',
      '007',
      '--tag',
      '1e3',
    );

    expect(before.folder).toBe(123);
    expect(before.tag).toEqual([7, 1000]);
    expect(after.folder).toBe('00123');
    expect(after.tag).toEqual(['007', '1e3']);
  });

  it('1 回だけの指定は文字列、繰り返しの指定は配列にする。', () => {
    expect(parseAndRestore('a.md', '-f', 'x').after.folder).toBe('x');
    expect(
      parseAndRestore('a.md', '--folder', 'x', '--folder', 'y').after.folder,
    ).toEqual(['x', 'y']);
  });

  it('空文字列の指定が、数値の 0 に変わらない。', () => {
    const { before, after } = parseAndRestore('a.md', '--tag', '');

    expect(before.tag).toBe(0);
    expect(after.tag).toBe('');
  });

  it('短い形の等号区切りも、元の文字列に戻す。', () => {
    const { before, after } = parseAndRestore('a.md', '-f=00123');

    expect(before.folder).toBe(123);
    expect(after.folder).toBe('00123');
  });

  it('値の無い指定を、真偽値ではなく空文字列にする。', () => {
    const { before, after } = parseAndRestore('a.md', '--tag');

    expect(before.tag).toBe(true);
    expect(after.tag).toBe('');
  });

  it('指定の無いオプションには触れない。', () => {
    const { after } = parseAndRestore('a.md', '--expiration', '2026');

    expect('folder' in after).toBe(false);
    expect('tag' in after).toBe(false);
    expect(after.expiration).toBe(2026);
  });
});
