import { describe, expect, it } from 'vitest';
import { NON_IMAGE_NOTATION_LABELS } from '../types.ts';

describe('NON_IMAGE_NOTATION_LABELS', () => {
  it('書き方の種類ごとの説明を、和文と英数字の間を詰めた文言で定義。', () => {
    expect(NON_IMAGE_NOTATION_LABELS).toEqual({
      'html-img': 'HTMLの画像は表示されません',
      'wiki-embed': 'Obsidianの埋め込みは画像になりません',
      'broken-image': '画像の記法になっていません',
    });
  });
});
