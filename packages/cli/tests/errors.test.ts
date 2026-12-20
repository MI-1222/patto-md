import { describe, expect, it } from 'vitest';
import { CliUserError, toCliUserError } from '../src/lib/errors.ts';

describe('CliUserError', () => {
  it('渡した文言を行ごとに保持し、メッセージを改行でつなぐことに成功。', () => {
    const error = new CliUserError('1 行目', '2 行目');
    expect(error.lines).toEqual(['1 行目', '2 行目']);
    expect(error.message).toBe('1 行目\n2 行目');
    expect(error).toBeInstanceOf(Error);
  });
});

describe('toCliUserError', () => {
  it('例外のメッセージの前に、接頭辞を付けた文言の取得に成功。', () => {
    const error = toCliUserError(new Error('原因'), '失敗しました: ');
    expect(error).toBeInstanceOf(CliUserError);
    expect(error.lines).toEqual(['失敗しました: 原因']);
  });

  it('接頭辞を省略した場合に、例外のメッセージだけの取得に成功。', () => {
    expect(toCliUserError(new Error('原因')).lines).toEqual(['原因']);
  });

  it('Error でない値を投げられた場合に、文字列に変えた文言の取得に成功。', () => {
    expect(toCliUserError('文字列の例外').lines).toEqual(['文字列の例外']);
    expect(toCliUserError(undefined).lines).toEqual(['undefined']);
  });
});
