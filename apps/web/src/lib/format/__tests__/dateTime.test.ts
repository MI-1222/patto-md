import { describe, expect, it } from 'vitest';

import { formatDate, formatDateTime, formatShortDateTime } from '../dateTime';

/** 実行環境のタイムゾーンによらず同じ日時を指す、ローカル時刻からの ISO 8601 文字列。 */
const SAMPLE = new Date(2024, 0, 5, 9, 7, 3).toISOString();

describe('日時の整形(src/lib/format/dateTime.ts)', () => {
  describe('formatDate', () => {
    it('月と日を 2 桁にした年月日を返却。', () => {
      expect(formatDate(SAMPLE)).toBe('2024/01/05');
    });

    it('不正な日時でも例外を送出せず、`Invalid Date` を返却。', () => {
      expect(formatDate('not-a-date')).toBe('Invalid Date');
    });
  });

  describe('formatShortDateTime', () => {
    it('年月日と時分の短い形式を返却。', () => {
      expect(formatShortDateTime(SAMPLE)).toBe('2024/01/05 9:07');
    });

    it('不正な日時でも例外を送出せず、`Invalid Date` を返却。', () => {
      expect(formatShortDateTime('not-a-date')).toBe('Invalid Date');
    });
  });

  describe('formatDateTime', () => {
    it('秒までの日時を返却。', () => {
      expect(formatDateTime(SAMPLE)).toBe('2024/1/5 9:07:03');
    });

    it('読めない値は、そのまま返却。', () => {
      expect(formatDateTime('not-a-date')).toBe('not-a-date');
    });
  });
});
