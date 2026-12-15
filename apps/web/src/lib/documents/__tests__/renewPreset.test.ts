import { describe, expect, it } from 'vitest';
import {
  countRenewShorter,
  isRenewShorter,
  pickBulkRenewPreset,
  pickDefaultRenewPreset,
} from '../renewPreset';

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

    it('残りが 30 日を超える文書は、30 日間を選ぶと短くなる (画面が警告する)。', () => {
      expect(isRenewShorter('30days', after(33), NOW)).toBe(true);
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

    it('残りが 30 日を超える文書は、無期限を選べるときも 30 日間にする。', () => {
      expect(pickDefaultRenewPreset(after(90), true, NOW)).toBe('30days');
      expect(pickDefaultRenewPreset(after(90), false, NOW)).toBe('30days');
    });

    it('クライアントの時計が遅れて、公開直後の 30 日の文書の残りが 30 日を超えても、無期限にしない。', () => {
      const publishedAt = NOW;
      const expiresAt = new Date(
        publishedAt.getTime() + 30 * DAY_MS,
      ).toISOString();
      // 時計が 3 日遅れていて、残りが 33 日に見える。
      const laggingClock = new Date(publishedAt.getTime() - 3 * DAY_MS);

      expect(pickDefaultRenewPreset(expiresAt, true, laggingClock)).toBe(
        '30days',
      );
    });

    it('無期限の文書は、無期限を選べれば無期限、選べなければ 30 日間にする。', () => {
      expect(pickDefaultRenewPreset(null, true, NOW)).toBe('never');
      expect(pickDefaultRenewPreset(null, false, NOW)).toBe('30days');
    });
  });
});

describe('複数の文書の再公開(src/lib/documents/renewPreset.ts)', () => {
  describe('pickBulkRenewPreset', () => {
    it('文書ごとの初期の選択のうち、最も長い期間にする。', () => {
      expect(pickBulkRenewPreset([after(3), after(20)], true, NOW)).toBe(
        '30days',
      );
      expect(pickBulkRenewPreset([after(3), null], true, NOW)).toBe('never');
    });

    it('無期限を選べないときは、30 日間までにする。', () => {
      expect(pickBulkRenewPreset([after(3), null], false, NOW)).toBe('30days');
    });

    it('残りが 30 日を超える文書があっても、他に無期限の文書が無ければ、無期限にしない。', () => {
      expect(pickBulkRenewPreset([after(3), after(90)], true, NOW)).toBe(
        '30days',
      );
    });

    it('文書が無い、または短い期限だけなら 7 日間にする。', () => {
      expect(pickBulkRenewPreset([], true, NOW)).toBe('7days');
      expect(pickBulkRenewPreset([after(1), after(-2)], true, NOW)).toBe(
        '7days',
      );
    });
  });

  describe('countRenewShorter', () => {
    it('選んだ期間で、有効期限が短くなる文書の件数を数える。', () => {
      expect(
        countRenewShorter('7days', [after(3), after(20), null, after(-1)], NOW),
      ).toBe(2);
      expect(countRenewShorter('never', [after(3), null], NOW)).toBe(0);
    });
  });
});
