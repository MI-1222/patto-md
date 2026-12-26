import { EXPIRATION_APPROACHING_DAYS } from '@patto-md/shared';
import { describe, expect, it } from 'vitest';
import {
  formatGraceNote,
  formatRemainingTime,
  isExpiringSoon,
} from '../expiry';

/** 固定の現在時刻。 */
const NOW = Date.parse('2026-12-15T00:00:00.000Z');

/** 現在から指定の分数だけ後の日時を返す。 */
function after(minutes: number): string {
  return new Date(NOW + minutes * 60000).toISOString();
}

describe('有効期限の表示(`formatRemainingTime`)', () => {
  it('期限がなければ、無期限と表示。', () => {
    expect(formatRemainingTime(null, NOW)).toBe('無期限');
  });

  it('日時として読めない値と空文字は、無期限と区別して `-` と表示。', () => {
    expect(formatRemainingTime('不正な値', NOW)).toBe('-');
    expect(formatRemainingTime('', NOW)).toBe('-');
  });

  it('期限を過ぎていれば、期限切れと表示。', () => {
    expect(formatRemainingTime(after(-1), NOW)).toBe('期限切れ');
    expect(formatRemainingTime(after(0), NOW)).toBe('期限切れ');
  });

  it('残りが 1 分未満でも、1 分と表示。', () => {
    expect(formatRemainingTime(new Date(NOW + 1000).toISOString(), NOW)).toBe(
      '残り 1分',
    );
  });

  it('残りに応じて、分、時間、日の単位で表示。', () => {
    expect(formatRemainingTime(after(59), NOW)).toBe('残り 59分');
    expect(formatRemainingTime(after(60), NOW)).toBe('残り 1時間');
    expect(formatRemainingTime(after(60 * 24 - 1), NOW)).toBe('残り 23時間');
    expect(formatRemainingTime(after(60 * 24), NOW)).toBe('残り 1日');
    expect(formatRemainingTime(after(60 * 24 * 30), NOW)).toBe('残り 30日');
  });
});

describe('期限が近い判定(`isExpiringSoon`)', () => {
  /** 期限が近いとみなす期間の分数。 */
  const APPROACHING_MINUTES = EXPIRATION_APPROACHING_DAYS * 24 * 60;

  it('一覧の絞り込みと同じく、期限接近の日数ちょうどまでを近いと判定。', () => {
    expect(isExpiringSoon(after(1), NOW)).toBe(true);
    expect(isExpiringSoon(after(APPROACHING_MINUTES), NOW)).toBe(true);
  });

  it('期限接近の日数を超える文書、期限切れ、無期限は近くないと判定。', () => {
    expect(isExpiringSoon(after(APPROACHING_MINUTES + 1), NOW)).toBe(false);
    expect(isExpiringSoon(after(0), NOW)).toBe(false);
    expect(isExpiringSoon(after(-5), NOW)).toBe(false);
    expect(isExpiringSoon(null, NOW)).toBe(false);
  });
});

describe('猶予の期間中の表示(`formatGraceNote`)', () => {
  /** 猶予の期間(7 日)の分数。 */
  const GRACE_MINUTES = 7 * 24 * 60;

  it('期限ちょうどは猶予の全体の 7 日、1 分後は 6 日と表示。', () => {
    expect(formatGraceNote(after(0), NOW)).toBe('猶予期間中 (残り 7日)');
    expect(formatGraceNote(after(-1), NOW)).toBe('猶予期間中 (残り 6日)');
  });

  it('猶予の終わりに近づくと、時間、分の単位で表示。', () => {
    expect(formatGraceNote(after(-(GRACE_MINUTES - 120)), NOW)).toBe(
      '猶予期間中 (残り 2時間)',
    );
    expect(formatGraceNote(after(-(GRACE_MINUTES - 30)), NOW)).toBe(
      '猶予期間中 (残り 30分)',
    );
  });

  it('期限の内、無期限、不正な日時には、表示しない。', () => {
    expect(formatGraceNote(after(1), NOW)).toBeNull();
    expect(formatGraceNote(null, NOW)).toBeNull();
    expect(formatGraceNote('不正な値', NOW)).toBeNull();
  });

  it('猶予の終わりちょうどと、その後は、表示しない。', () => {
    expect(formatGraceNote(after(-GRACE_MINUTES), NOW)).toBeNull();
    expect(formatGraceNote(after(-GRACE_MINUTES - 1), NOW)).toBeNull();
  });

  it('猶予の終わりの 1 分前は、表示する。', () => {
    expect(formatGraceNote(after(-(GRACE_MINUTES - 1)), NOW)).toBe(
      '猶予期間中 (残り 1分)',
    );
  });
});
