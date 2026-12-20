import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import type { ExpirationPreset } from '@patto-md/shared';
import { calculateExpiresAt } from '../src/lib/documents/date.ts';

describe('有効期限の算出 (`calculateExpiresAt`)', () => {
  /** プリセット、起点、期待する有効期限の組。月末、年末、うるう年の境界を含める。 */
  const cases: ReadonlyArray<
    [string, ExpirationPreset, string, string | null]
  > = [
    ['1 日', '1day', '2026-12-14T00:00:00.000Z', '2026-12-15T00:00:00.000Z'],
    ['7 日', '7days', '2026-12-14T00:00:00.000Z', '2026-12-21T00:00:00.000Z'],
    ['30 日', '30days', '2026-12-14T00:00:00.000Z', '2027-01-13T00:00:00.000Z'],
    [
      '1 日 (年末をまたぐ)',
      '1day',
      '2026-12-31T23:59:59.000Z',
      '2027-01-01T23:59:59.000Z',
    ],
    [
      '1 日 (うるう年の 2 月 28 日)',
      '1day',
      '2028-02-28T12:00:00.000Z',
      '2028-02-29T12:00:00.000Z',
    ],
    [
      '7 日 (平年の 2 月をまたぐ)',
      '7days',
      '2027-02-25T12:00:00.000Z',
      '2027-03-04T12:00:00.000Z',
    ],
    [
      '30 日 (うるう年の 2 月をまたぐ)',
      '30days',
      '2028-02-01T00:00:00.000Z',
      '2028-03-02T00:00:00.000Z',
    ],
    [
      '1 日 (ミリ秒を保つ)',
      '1day',
      '2026-12-14T00:00:00.123Z',
      '2026-12-15T00:00:00.123Z',
    ],
    ['無期限', 'never', '2026-12-14T00:00:00.000Z', null],
  ];

  for (const [name, preset, base, expected] of cases) {
    test(`${name} は、${expected ?? 'null'} にすること。`, () => {
      assert.strictEqual(calculateExpiresAt(preset, new Date(base)), expected);
    });
  }

  test('夏時間のあるタイムゾーンでも、経過秒数で算出すること。', () => {
    // 起点は UTC の瞬間であり、地域の時刻の影響を受けない。
    // 米国東部の夏時間の開始 (2027-03-14) をまたぐ 1 日後も、ちょうど 86400 秒後になる。
    const base = new Date('2027-03-13T12:00:00.000Z');
    assert.strictEqual(
      calculateExpiresAt('1day', base),
      '2027-03-14T12:00:00.000Z',
    );
  });

  test('起点の Date を変更しないこと。', () => {
    const base = new Date('2026-12-14T00:00:00.000Z');
    calculateExpiresAt('7days', base);
    assert.strictEqual(base.toISOString(), '2026-12-14T00:00:00.000Z');
  });

  test('起点を省略した場合は、呼び出しの時点の現在時刻から算出すること。', () => {
    const before = Date.now();
    const result = calculateExpiresAt('1day');
    const after = Date.now();
    assert.ok(result !== null);
    const resultTime = new Date(result).getTime();
    assert.ok(resultTime >= before + 86_400_000);
    assert.ok(resultTime <= after + 86_400_000);
  });
});
