import { describe, expect, test } from 'vitest';
import { getProgressBarFillStyle } from '../progressBar';

describe('getProgressBarFillStyle', () => {
  const cases: Array<{ name: string; percent: number; expected: string }> = [
    { name: '0% で塗りが無い', percent: 0, expected: 'scaleX(0)' },
    { name: '途中の値を比率に変換', percent: 42, expected: 'scaleX(0.42)' },
    {
      name: '小数の百分率を比率に変換',
      percent: 12.5,
      expected: 'scaleX(0.125)',
    },
    {
      name: '100% で塗りがトラックの幅いっぱい',
      percent: 100,
      expected: 'scaleX(1)',
    },
    { name: '負の値を 0 に丸める', percent: -10, expected: 'scaleX(0)' },
    { name: '100 超を 1 に丸める', percent: 150, expected: 'scaleX(1)' },
    { name: 'NaN を 0 とみなす', percent: Number.NaN, expected: 'scaleX(0)' },
    {
      name: '正の無限大を 1 に丸める',
      percent: Number.POSITIVE_INFINITY,
      expected: 'scaleX(1)',
    },
    {
      name: '負の無限大を 0 に丸める',
      percent: Number.NEGATIVE_INFINITY,
      expected: 'scaleX(0)',
    },
  ];

  for (const { name, percent, expected } of cases) {
    test(`${name}。`, () => {
      expect(getProgressBarFillStyle(percent)).toEqual({ transform: expected });
    });
  }
});
