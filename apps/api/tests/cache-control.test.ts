import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  CACHE_BYPASS_THRESHOLD_SECONDS,
  DEFAULT_MAX_AGE_SECONDS,
  DEFAULT_S_MAXAGE_SECONDS,
  calculateDocumentCacheControl,
} from '../src/lib/http/cache.ts';

/** 算出の起点。 */
const now = new Date('2026-12-14T00:00:00.000Z');

/** 起点から指定ミリ秒後の ISO 8601。 */
const afterMs = (milliseconds: number) =>
  new Date(now.getTime() + milliseconds).toISOString();

describe('文書のキャッシュ指定 (`calculateDocumentCacheControl`)', () => {
  test('既定の値が、ブラウザ 60 秒、エッジ 300 秒、バイパス 10 秒であること。', () => {
    assert.strictEqual(DEFAULT_MAX_AGE_SECONDS, 60);
    assert.strictEqual(DEFAULT_S_MAXAGE_SECONDS, 300);
    assert.strictEqual(CACHE_BYPASS_THRESHOLD_SECONDS, 10);
  });

  test('無期限の文書は、既定の時間にすること。', () => {
    assert.strictEqual(
      calculateDocumentCacheControl(null, now),
      'public, max-age=60, s-maxage=300',
    );
  });

  /** 残りの秒数と、期待する `Cache-Control` の組。境界の前後を含める。 */
  const remainingCases: ReadonlyArray<[string, number, string]> = [
    ['1 日', 86_400, 'public, max-age=60, s-maxage=300'],
    [
      '301 秒 (エッジの既定を 1 秒超える)',
      301,
      'public, max-age=60, s-maxage=300',
    ],
    ['300 秒 (エッジの既定と同じ)', 300, 'public, max-age=60, s-maxage=300'],
    ['299 秒 (エッジの既定を下回る)', 299, 'public, max-age=60, s-maxage=299'],
    [
      '61 秒 (ブラウザの既定を 1 秒超える)',
      61,
      'public, max-age=60, s-maxage=61',
    ],
    ['60 秒 (ブラウザの既定と同じ)', 60, 'public, max-age=60, s-maxage=60'],
    ['59 秒 (ブラウザの既定を下回る)', 59, 'public, max-age=59, s-maxage=59'],
    ['11 秒 (バイパスの直前)', 11, 'public, max-age=11, s-maxage=11'],
    ['10 秒 (バイパスのしきい値)', 10, 'no-cache'],
    ['9 秒', 9, 'no-cache'],
    ['1 秒', 1, 'no-cache'],
    ['0 秒 (ちょうど期限)', 0, 'no-cache'],
    ['-1 秒 (期限切れ)', -1, 'no-cache'],
    ['-1 日 (期限切れ)', -86_400, 'no-cache'],
  ];

  for (const [name, seconds, expected] of remainingCases) {
    test(`残り ${name} は、${expected} にすること。`, () => {
      assert.strictEqual(
        calculateDocumentCacheControl(afterMs(seconds * 1000), now),
        expected,
      );
    });
  }

  test('残りの秒数は、小数点以下を切り捨てて数えること。', () => {
    // 10.999 秒は 10 秒として扱い、バイパスする。
    assert.strictEqual(
      calculateDocumentCacheControl(afterMs(10_999), now),
      'no-cache',
    );
    // 11.999 秒は 11 秒として扱い、切り上げない。
    assert.strictEqual(
      calculateDocumentCacheControl(afterMs(11_999), now),
      'public, max-age=11, s-maxage=11',
    );
  });

  test('タイムゾーンのオフセット付きの期限も、同じ瞬間として扱うこと。', () => {
    // 2026-12-14T09:00:30+09:00 は、起点の 30 秒後。
    assert.strictEqual(
      calculateDocumentCacheControl('2026-12-14T09:00:30+09:00', now),
      'public, max-age=30, s-maxage=30',
    );
  });

  test('起点を省略した場合は、現在時刻を使うこと。', () => {
    assert.strictEqual(
      calculateDocumentCacheControl('2000-01-01T00:00:00.000Z'),
      'no-cache',
    );
    assert.strictEqual(
      calculateDocumentCacheControl('2999-01-01T00:00:00.000Z'),
      'public, max-age=60, s-maxage=300',
    );
  });
});
