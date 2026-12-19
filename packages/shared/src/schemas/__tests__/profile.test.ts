import { describe, expect, it } from 'vitest';
import { MAX_DISPLAY_NAME_LENGTH } from '../../constants/profile.ts';
import {
  displayNameSchema,
  updateUserProfileRequestSchema,
} from '../profile.ts';

describe('displayNameSchema', () => {
  it('前後の空白を除き、連続する空白を 1 つにまとめた値の検証に成功。', () => {
    expect(displayNameSchema.parse('  山田   太郎 ')).toBe('山田 太郎');
  });

  it('全角の空白も、1 つの空白にまとめて検証に成功。', () => {
    expect(displayNameSchema.parse('山田\u3000\u3000太郎')).toBe('山田 太郎');
  });

  it('空、空白だけの値の検証に失敗。', () => {
    expect(displayNameSchema.safeParse('').success).toBe(false);
    expect(displayNameSchema.safeParse('   ').success).toBe(false);
  });

  it('上限ちょうどの検証に成功し、超えると失敗。サロゲートペアは 1 文字と数える。', () => {
    expect(
      displayNameSchema.safeParse('あ'.repeat(MAX_DISPLAY_NAME_LENGTH)).success,
    ).toBe(true);
    expect(
      displayNameSchema.safeParse('😀'.repeat(MAX_DISPLAY_NAME_LENGTH)).success,
    ).toBe(true);
    expect(
      displayNameSchema.safeParse('あ'.repeat(MAX_DISPLAY_NAME_LENGTH + 1))
        .success,
    ).toBe(false);
  });

  it('制御文字と双方向の書式制御の文字を含む値の検証に失敗。', () => {
    expect(displayNameSchema.safeParse('a\u0000b').success).toBe(false);
    expect(displayNameSchema.safeParse('a\u202Eb').success).toBe(false);
    expect(displayNameSchema.safeParse('a\u2066b').success).toBe(false);
  });

  it('見えない文字、空白に見える埋め草、結合子だけの値の検証に失敗。', () => {
    for (const hex of [
      '200B',
      '2060',
      '3164',
      '115F',
      'FEFF',
      '00AD',
      '200D',
    ]) {
      const value = String.fromCodePoint(parseInt(hex, 16));
      expect(displayNameSchema.safeParse(value).success, hex).toBe(false);
    }
  });

  it('文字の間に入った見えない文字は、使えない文字として検証に失敗。結合子だけは許す。', () => {
    for (const hex of [
      '200B',
      '2060',
      '3164',
      '115F',
      '00AD',
      '2800',
      'FFFC',
      'E0041',
    ]) {
      const value = String.fromCodePoint(parseInt(hex, 16));
      expect(displayNameSchema.safeParse('a' + value + 'b').success, hex).toBe(
        false,
      );
    }
    expect(
      displayNameSchema.safeParse('a' + String.fromCodePoint(0x200d) + 'b')
        .success,
    ).toBe(true);
  });

  it('絵文字の結合 (ゼロ幅の結合子) を含む値の検証に成功。', () => {
    expect(displayNameSchema.safeParse('👨\u200D👩\u200D👧 家族').success).toBe(
      true,
    );
  });
});

describe('updateUserProfileRequestSchema', () => {
  it('表示名と `null` の検証に成功。`null` は未設定に戻す指定。', () => {
    expect(
      updateUserProfileRequestSchema.parse({ displayName: ' 太郎 ' }),
    ).toEqual({ displayName: '太郎' });
    expect(updateUserProfileRequestSchema.parse({ displayName: null })).toEqual(
      { displayName: null },
    );
  });

  it('`displayName` の省略の検証に失敗。', () => {
    expect(updateUserProfileRequestSchema.safeParse({}).success).toBe(false);
  });
});
