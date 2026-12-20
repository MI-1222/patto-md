import { describe, expect, it } from 'vitest';
import {
  EXPIRATION_APPROACHING_DAYS,
  EXPIRATION_GRACE_PERIOD_DAYS,
  EXPIRATION_PRESETS,
  EXPIRATION_R2_PREFIX_MAP,
  EXPIRATION_SECONDS_MAP,
  R2_LIFECYCLE_DELETE_DAYS_MAP,
} from '../../constants/expiration.ts';
import {
  calculateApproachingCutoff,
  calculateGraceCutoff,
  calculateGraceEndsAt,
  extractExpirationPrefix,
  inferExpirationPresetFromDates,
  resolveExpirationPresetFromKey,
  resolveExpiryState,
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

describe('猶予の期間', () => {
  const EXPIRES_AT = '2026-12-14T00:00:00.000Z';
  const expiresMs = new Date(EXPIRES_AT).getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  it('猶予は 7 日で、R2 のライフサイクルの日数は 8、14、37 日、無期限は削除しない。', () => {
    expect(EXPIRATION_GRACE_PERIOD_DAYS).toBe(7);
    expect(R2_LIFECYCLE_DELETE_DAYS_MAP).toEqual({
      '1day': 8,
      '7days': 14,
      '30days': 37,
      never: null,
    });
  });

  it('無期限の文書は permanent。', () => {
    expect(resolveExpiryState(null, new Date(expiresMs))).toBe('permanent');
  });

  it('有効期限の直前は active、ちょうどは grace。', () => {
    expect(resolveExpiryState(EXPIRES_AT, new Date(expiresMs - 1))).toBe(
      'active',
    );
    expect(resolveExpiryState(EXPIRES_AT, new Date(expiresMs))).toBe('grace');
  });

  it('猶予の終わりの直前は grace、ちょうどは purged。', () => {
    const graceMs = EXPIRATION_GRACE_PERIOD_DAYS * dayMs;
    expect(
      resolveExpiryState(EXPIRES_AT, new Date(expiresMs + graceMs - 1)),
    ).toBe('grace');
    expect(resolveExpiryState(EXPIRES_AT, new Date(expiresMs + graceMs))).toBe(
      'purged',
    );
  });

  it('不正な有効期限は、安全側の purged。', () => {
    expect(resolveExpiryState('不正', new Date())).toBe('purged');
    expect(calculateGraceEndsAt('不正')).toBeNull();
  });

  it('猶予の終わりと、猶予内の文書を引く下限を求める。', () => {
    const graceMs = EXPIRATION_GRACE_PERIOD_DAYS * dayMs;
    expect(calculateGraceEndsAt(EXPIRES_AT)).toBe(
      new Date(expiresMs + graceMs).toISOString(),
    );
    expect(calculateGraceCutoff(new Date(expiresMs + graceMs))).toBe(
      EXPIRES_AT,
    );
  });

  it('R2 のライフサイクルの日数は、有効期限の日数に猶予の日数を足した値で、無期限は削除しない。', () => {
    for (const preset of EXPIRATION_PRESETS) {
      const seconds = EXPIRATION_SECONDS_MAP[preset];
      expect(R2_LIFECYCLE_DELETE_DAYS_MAP[preset]).toBe(
        seconds === null
          ? null
          : seconds / 86400 + EXPIRATION_GRACE_PERIOD_DAYS,
      );
    }
  });
});

describe('calculateApproachingCutoff', () => {
  it('現在日時の 3 日後を返す。', () => {
    expect(EXPIRATION_APPROACHING_DAYS).toBe(3);
    expect(
      calculateApproachingCutoff(new Date('2026-12-01T00:00:00.000Z')),
    ).toBe('2026-12-04T00:00:00.000Z');
  });
});
