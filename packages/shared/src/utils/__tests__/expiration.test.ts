import { describe, expect, it } from 'vitest';
import {
  EXPIRATION_PRESETS,
  EXPIRATION_R2_PREFIX_MAP,
} from '../../constants/limits.ts';
import {
  extractExpirationPrefix,
  inferExpirationPresetFromDates,
  resolveExpirationPresetFromKey,
} from '../expiration.ts';

describe('extractExpirationPrefix', () => {
  it.each(EXPIRATION_PRESETS)(
    '%s のプレフィックスを、キーの先頭から取り出す。',
    (preset) => {
      const prefix = EXPIRATION_R2_PREFIX_MAP[preset];
      expect(extractExpirationPrefix(`${prefix}uploads/abc/a.png`)).toBe(
        prefix,
      );
    },
  );

  it.each([
    ['旧形式のキー', 'temp/uploads/abc/a.png'],
    ['プレフィックスの無いキー', 'uploads/abc/a.png'],
    ['途中にプレフィックスを含むキー', 'x/exp-1d/a.png'],
    ['スラッシュの無い文字列', 'exp-1d'],
    ['空文字列', ''],
  ])('%s からは取り出さない。', (_name, key) => {
    expect(extractExpirationPrefix(key)).toBeNull();
  });
});

describe('resolveExpirationPresetFromKey', () => {
  it.each(EXPIRATION_PRESETS)(
    '%s のキーから、同じプリセットを求める。',
    (preset) => {
      const key = `${EXPIRATION_R2_PREFIX_MAP[preset]}uploads/abc/a.png`;
      expect(resolveExpirationPresetFromKey(key)).toBe(preset);
    },
  );

  it('プレフィックスを含まないキーは undefined。', () => {
    expect(resolveExpirationPresetFromKey('temp/uploads/abc/a.png')).toBe(
      undefined,
    );
  });
});

describe('inferExpirationPresetFromDates', () => {
  const createdAt = '2026-10-01T00:00:00.000Z';

  /** 作成日時から指定の時間だけ後の有効期限を返す。 */
  function after(hours: number): string {
    return new Date(Date.parse(createdAt) + hours * 3_600_000).toISOString();
  }

  it.each([
    ['1 時間後', 1, '1day'],
    ['24 時間後', 24, '1day'],
    ['36 時間後 (境界)', 36, '1day'],
    ['36 時間と 1 ミリ秒後', 36 + 1 / 3_600_000, '7days'],
    ['7 日後', 7 * 24, '7days'],
    ['14 日後 (境界)', 14 * 24, '7days'],
    ['14 日と 1 ミリ秒後', 14 * 24 + 1 / 3_600_000, '30days'],
    ['30 日後', 30 * 24, '30days'],
    ['1 年後', 365 * 24, '30days'],
  ] as const)('有効期限が作成の%sなら %s。', (_name, hours, expected) => {
    expect(inferExpirationPresetFromDates(after(hours), createdAt)).toBe(
      expected,
    );
  });

  it('有効期限が null なら、作成日時が無くても never。', () => {
    expect(inferExpirationPresetFromDates(null, createdAt)).toBe('never');
    expect(inferExpirationPresetFromDates(null, undefined)).toBe('never');
  });

  it.each([
    ['作成日時が無い', after(24), undefined],
    ['作成日時が不正', after(24), 'invalid'],
    ['有効期限が不正', 'invalid', createdAt],
    ['有効期限が作成日時と同じ', createdAt, createdAt],
    ['有効期限が作成日時より前', after(-1), createdAt],
  ])('%s場合は undefined。', (_name, expiresAt, created) => {
    expect(inferExpirationPresetFromDates(expiresAt, created)).toBe(undefined);
  });
});
