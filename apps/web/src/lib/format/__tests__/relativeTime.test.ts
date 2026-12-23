import { describe, expect, it } from 'vitest';

import { formatRelativeTime } from '../relativeTime';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 実行環境のタイムゾーンによらず同じ日時を指す、ローカル時刻からの現在時刻。 */
const NOW = new Date(2024, 0, 20, 12, 0, 0).getTime();

/** 現在から指定のミリ秒だけ前の日時を、ISO 8601 形式で返す。 */
const agoIso = (ms: number): string => new Date(NOW - ms).toISOString();

describe('相対時間の整形(src/lib/format/relativeTime.ts)', () => {
  it.each([
    ['0 秒前', 0, 'たった今'],
    ['59 秒前', 59_000, 'たった今'],
    ['1 分前', MINUTE, '1分前'],
    ['59 分前', 59 * MINUTE, '59分前'],
    ['1 時間前', HOUR, '1時間前'],
    ['23 時間前', 23 * HOUR, '23時間前'],
    ['1 日前', DAY, '1日前'],
    ['6 日前', 6 * DAY, '6日前'],
    ['7 日前', 7 * DAY, '2024/01/13'],
    ['30 日前', 30 * DAY, '2023/12/21'],
  ])('%s は `%s` を返却。', (_name, ms, expected) => {
    expect(formatRelativeTime(agoIso(ms), NOW)).toBe(expected);
  });

  it('未来の日時は、`たった今` を返却。', () => {
    expect(formatRelativeTime(agoIso(-HOUR), NOW)).toBe('たった今');
  });

  it('読めない値は、`-` を返却。', () => {
    expect(formatRelativeTime('not-a-date', NOW)).toBe('-');
  });
});
