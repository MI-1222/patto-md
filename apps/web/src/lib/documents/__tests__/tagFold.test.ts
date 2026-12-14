import { describe, expect, it } from 'vitest';
import { foldTags } from '../tagFold';

describe('タグの畳み(`foldTags`)', () => {
  it('未指定と空は、何も出さない。', () => {
    expect(foldTags(undefined)).toEqual({ visible: [], hiddenCount: 0 });
    expect(foldTags([])).toEqual({ visible: [], hiddenCount: 0 });
  });

  it('上限以下なら、すべて出す。', () => {
    expect(foldTags(['a', 'b', 'c'])).toEqual({
      visible: ['a', 'b', 'c'],
      hiddenCount: 0,
    });
  });

  it('1 件だけ隠れるときは、畳まずにすべて出す。', () => {
    expect(foldTags(['a', 'b', 'c', 'd'])).toEqual({
      visible: ['a', 'b', 'c', 'd'],
      hiddenCount: 0,
    });
  });

  it('2 件以上が隠れるときは、先頭の数件と畳んだ件数を返す。', () => {
    expect(foldTags(['a', 'b', 'c', 'd', 'e'])).toEqual({
      visible: ['a', 'b', 'c'],
      hiddenCount: 2,
    });
  });

  it('個別に出す件数を指定できる。', () => {
    expect(foldTags(['a', 'b', 'c', 'd'], 1)).toEqual({
      visible: ['a'],
      hiddenCount: 3,
    });
  });

  it('もとの配列を変更しない。', () => {
    const tags = ['a', 'b'];
    foldTags(tags).visible.push('x');
    expect(tags).toEqual(['a', 'b']);
  });
});
