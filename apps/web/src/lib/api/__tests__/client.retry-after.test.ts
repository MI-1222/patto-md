import { describe, it, expect } from 'vitest';
import { parseRetryAfterSeconds, ApiError } from '../client';

describe('`Retry-After` の読み取り(`parseRetryAfterSeconds`)', () => {
  it.each([
    ['30', 30],
    [' 7 ', 7],
    ['0', 0],
  ])('秒数の形式の %j は %i にする。', (value, expected) => {
    expect(parseRetryAfterSeconds(value)).toBe(expected);
  });

  it.each([null, '', '-1', '1.5', 'abc', 'Wed, 21 Oct 2026 07:28:00 GMT'])(
    '読めない値 %j は `undefined` にする。',
    (value) => {
      expect(parseRetryAfterSeconds(value)).toBeUndefined();
    },
  );
});

describe('`ApiError` の `retryAfterSeconds`', () => {
  it('指定が無ければ `undefined`、あれば指定の値を持つ。', () => {
    expect(new ApiError('x', 429).retryAfterSeconds).toBeUndefined();
    expect(
      new ApiError('x', 429, undefined, { retryAfterSeconds: 9 })
        .retryAfterSeconds,
    ).toBe(9);
  });
});
