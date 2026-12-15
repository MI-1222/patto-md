import { describe, expect, it } from 'vitest';
import { isRenewShorter, pickDefaultRenewPreset } from '../renewPreset';

const NOW = new Date('2026-12-15T00:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
/** 現在から指定の日数後の ISO 8601 文字列。 */
const after = (days: number) =>
  new Date(NOW.getTime() + days * DAY_MS).toISOString();

describe('再公開の期間の判定(src/lib/documents/renewPreset.ts)', () => {
  describe('isRenewShorter', () => {
    it('残りより短い期間なら、短くなると判定する。', () => {
      expect(isRenewShorter('7days', after(20), NOW)).toBe(true);
      expect(isRenewShorter('1day', after(3), NOW)).toBe(true);
    });

    it('残りと同じか長い期間なら、短くならない。', () => {
      expect(isRenewShorter('7days', after(7), NOW)).toBe(false);
      expect(isRenewShorter('30days', after(20), NOW)).toBe(false);
    });

    it('無期限の文書は、有限の期間を選ぶと短くなる。無期限を選べば短くならない。', () => {
      expect(isRenewShorter('30days', null, NOW)).toBe(true);
      expect(isRenewShorter('never', null, NOW)).toBe(false);
    });

    it('期限を過ぎた文書は、どの期間でも短くならない。', () => {
      expect(isRenewShorter('1day', after(-2), NOW)).toBe(false);
    });
  });

  describe('pickDefaultRenewPreset', () => {
    it('期限を過ぎた文書と、残りの少ない文書は、7 日間にする。', () => {
      expect(pickDefaultRenewPreset(after(-2), false, NOW)).toBe('7days');
      expect(pickDefaultRenewPreset(after(1), false, NOW)).toBe('7days');
      expect(pickDefaultRenewPreset(after(7), true, NOW)).toBe('7days');
    });

    it('残りが 7 日を超える文書は、縮めない期間にする。', () => {
      expect(pickDefaultRenewPreset(after(20), false, NOW)).toBe('30days');
      expect(pickDefaultRenewPreset(after(30), false, NOW)).toBe('30days');
    });

    it('残りが 30 日を超える文書は、無期限を選べれば無期限、選べなければ 30 日間にする。', () => {
      expect(pickDefaultRenewPreset(after(90), true, NOW)).toBe('never');
      expect(pickDefaultRenewPreset(after(90), false, NOW)).toBe('30days');
    });

    it('無期限の文書は、無期限を選べれば無期限、選べなければ 30 日間にする。', () => {
      expect(pickDefaultRenewPreset(null, true, NOW)).toBe('never');
      expect(pickDefaultRenewPreset(null, false, NOW)).toBe('30days');
    });
  });
});
