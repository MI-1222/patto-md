import { describe, expect, it } from 'vitest';
import {
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
} from '../../constants/auth.ts';
import { isValidPasscodeLength } from '../passcode.ts';

describe('isValidPasscodeLength', () => {
  it.each([
    ['最小の文字数', MIN_PASSCODE_LENGTH, true],
    ['最小の文字数より 1 文字少ない場合', MIN_PASSCODE_LENGTH - 1, false],
    ['最大の文字数', MAX_PASSCODE_LENGTH, true],
    ['最大の文字数より 1 文字多い場合', MAX_PASSCODE_LENGTH + 1, false],
    ['空文字', 0, false],
  ])('%s(%d 文字)は、`%s` を返却。', (_name, length, expected) => {
    expect(isValidPasscodeLength('a'.repeat(length))).toBe(expected);
  });

  it('前後の空白も、文字数に数える。', () => {
    expect(isValidPasscodeLength(' '.repeat(MIN_PASSCODE_LENGTH))).toBe(true);
    expect(isValidPasscodeLength(' '.repeat(MAX_PASSCODE_LENGTH + 1))).toBe(
      false,
    );
  });
});
