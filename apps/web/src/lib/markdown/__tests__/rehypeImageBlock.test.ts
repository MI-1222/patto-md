import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../renderer';

/** 出力した HTML の段落のうち、画像だけの目印が付いたものの数を返す。 */
async function countImageBlocks(markdown: string): Promise<number> {
  const { html } = await renderMarkdown(markdown);
  return (html.match(/<p [^>]*data-image-block/g) ?? []).length;
}

describe('画像だけの段落の目印 (renderMarkdown)', () => {
  it.each([
    ['画像だけの段落', '![図](https://example.com/a.png)'],
    [
      'リンクを付けた画像だけの段落',
      '[![図](https://example.com/a.png)](https://example.com)',
    ],
  ])('%sには、目印を付ける。', async (_name, markdown) => {
    expect(await countImageBlocks(markdown)).toBe(1);
  });

  it.each([
    ['文の中の画像', '前の文 ![図](https://example.com/a.png) 後の文'],
    [
      '2 枚の画像が並ぶ段落',
      '![一](https://example.com/a.png) ![二](https://example.com/b.png)',
    ],
    [
      '画像と文字を持つリンク',
      '[![図](https://example.com/a.png) 説明](https://example.com)',
    ],
    ['文字だけの段落', '本文'],
  ])('%sには、目印を付けない。', async (_name, markdown) => {
    expect(await countImageBlocks(markdown)).toBe(0);
  });
});
