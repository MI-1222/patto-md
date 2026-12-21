import { describe, expect, it } from 'vitest';
import { getBasename } from '../path.ts';

describe('getBasename', () => {
  it.each([
    ['photo.png', 'photo.png'],
    ['images/photo.png', 'photo.png'],
    ['docs/images/photo.png', 'photo.png'],
    ['/photo.png', 'photo.png'],
    ['images\\photo.png', 'photo.png'],
    ['docs\\images/photo.png', 'photo.png'],
    ['a//photo.png', 'photo.png'],
    ['C:\\dir\\photo.png', 'photo.png'],
    ['images/', ''],
    ['images\\', ''],
    ['', ''],
  ])('`%s` のファイル名は `%s` を返却。', (path, expected) => {
    expect(getBasename(path)).toBe(expected);
  });
});
