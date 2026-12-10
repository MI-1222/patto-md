import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../parser.ts';
import { replaceMarkdownImageUrls } from '../replace.ts';
import { scanImageReferences } from '../scan.ts';
import {
  IMAGE_NOTATION_ASSET_URLS,
  IMAGE_NOTATION_CASES,
} from '../testing/imageNotationCases.ts';

/** 照合のパスとリンク先の範囲を、比べやすい文字列の一覧にする。 */
function describeRefs(
  refs: ReadonlyArray<{
    cleanPath: string;
    queryParams: string;
    destinationRange?: { start: number; end: number };
  }>,
): string[] {
  return refs
    .map(
      (ref) =>
        `${ref.cleanPath}${ref.queryParams} @${ref.destinationRange?.start}-${ref.destinationRange?.end}`,
    )
    .sort();
}

describe('scanImageReferences 軽い走査', () => {
  it.each(IMAGE_NOTATION_CASES)(
    '$name の画像を抽出し、URL を置換する。',
    ({ source, paths, replaced }) => {
      const { imageRefs } = scanImageReferences(source);

      expect(
        Array.from(new Set(imageRefs.map((ref) => ref.cleanPath))).sort(),
      ).toEqual(paths);
      expect(
        replaceMarkdownImageUrls(source, imageRefs, IMAGE_NOTATION_ASSET_URLS),
      ).toBe(replaced);
    },
  );

  it.each([
    {
      name: '見出しと段落と表とリストを含む文書',
      source: [
        '# 題 ![見出しの図](h.png)',
        '',
        '本文 ![a](a.png) と ![b](<b c.png> "t") と `![x](x.png)`。',
        '続く行の ![d][D]。',
        '',
        '| 列 | 図 |',
        '| :-- | :-- |',
        '| 1 | ![e](img/e.png?v=1) |',
        '',
        '1. 項目 ![f](f.png)',
        '   - 入れ子 ![g](./g.png)',
        '',
        '     続きの段落 ![h](h.png)',
        '',
        '[d]: d.png',
        '',
      ].join('\n'),
    },
    {
      name: 'コードブロックと HTML のブロック',
      source: [
        '~~~',
        '![a](a.png)',
        '~~~',
        '',
        '    ![b](b.png)',
        '',
        '<div>',
        '![c](c.png)',
        '</div>',
        '',
        '<!--',
        '![d](d.png)',
        '-->',
        '',
        '> ```',
        '> ![e](e.png)',
        '> ```',
        '',
        '![f](f.png)',
        '',
      ].join('\n'),
    },
    {
      name: 'エスケープ、文字参照、インラインの HTML のコメント',
      source: [
        '\\![a](a.png) ![b](b\\_c.png) ![c](c&#95;d.png)',
        'テキスト <!-- ![d](d.png) --> ![e](e.png)',
        '``![f](f.png)`` と ` `` ` と ![g](g.png)',
        '',
      ].join('\n'),
    },
    {
      name: '参照形式の画像と定義の位置',
      source: [
        '![a][A] ![b][] ![c] ![未定義][x] ![d](d.png)',
        '',
        '> [a]: a.png',
        '',
        '[b]: <b.png> (b)',
        '[c]:',
        '  c.png',
        '  "c"',
        '[x]: x.png 不正な title',
        '',
      ].join('\n'),
    },
    {
      name: '引用の記号付きのフェンスを含むコードブロック',
      source:
        '```markdown\n> 引用\n> ```js\n> ![x](x.png)\n> ```\n```\n\n![a](a.png)\n\n![b](b.png)\n',
    },
    {
      name: '4 文字以上字下げしたフェンスの行 (閉じない)',
      source: '```\n    ```\n![x](x.png)\n```\n![a](a.png)\n',
    },
    {
      name: '未定義のラベルの完全参照 (alt のショートカットに戻らない)',
      source: '![図][未定義] と [図]\n\n![a][b\n\n[図]: a.png\n[a]: a.png\n',
    },
    {
      name: '引用の記号の後のタブ',
      source: '>\t![a](a.png)\n\n> \t![b](b.png)\n\n>>\t![c](c.png)\n',
    },
    {
      name: '見出しの下線、引用、リストで閉じる段落の後の定義',
      source:
        '見出し\n===\n[a]: a.png\n\n段落\n> [b]: b.png\n\npara\n- [c]: c.png\n\n![a] ![b] ![c]\n\nTitle\n===\n    ![d](d.png)\n',
    },
    {
      name: 'title の中の <!-- と、後に続く HTML のコメント',
      source: '![a](x.png "<!--") <!-- --> ![b](b.png) <!-- -->\n',
    },
    {
      name: '区切りの線、見出し、引用で終わったリストの後のインデントのコードブロック',
      source:
        '- a\n\n---\n\n    ![x](x.png)\n\n- b\n# H\n\n    ![y](y.png)\n\n> - c\n\n    ![z](z.png)\n',
    },
    {
      name: '段落を中断しない番号と、空の項目の後のインデントのコードブロック',
      source: 'text\n2. x\n\n    ![x](x.png)\n\n- \n\n    ![y](y.png)\n',
    },
    {
      name: 'リストの項目の中の引用と、続く段落',
      source:
        '* a\n\n  > q ![a](a.png)\n\n    ![b](b.png)\n\n1. a\n2. b\n\n    ![c](c.png)\n',
    },
    {
      name: '引用の記号だけの行と、引用の外の行で閉じる HTML のブロック',
      source:
        '<div>\n>\n![a](a.png)\n</div>\n\n> <div>\n![b](b.png)\n\n> <p>\n>\n> ![c](c.png)\n',
    },
    {
      name: '短い HTML のコメント (<!--> と <!--->)',
      source: 'x <!--> ![a](a.png) -->\n\ny <!---> ![b](b.png) -->\n',
    },
    {
      name: '参照の定義に続く字下げした行',
      source:
        '[r]: r.png\n    ![a](a.png)\n\n[s]: a.png\n>     ![x](x.png)\n\n> [t]: a.png\n    ![y](y.png)\n',
    },
    {
      name: '入れ子の中身の無い項目と、外側の項目の続き',
      source:
        '- a\n\n  -\n\n    ![x](x.png)\n\n1. a\n   1.\n\n     ![y](y.png)\n\n-\n\n    ![z](z.png)\n',
    },
    {
      name: '字下げした最上位の中身の無い項目の後のインデントのコードブロック',
      source:
        '  - \n\n    ![x](x.png)\n\n   1.\n\n      ![y](y.png)\n\n>   -\n>\n>     ![z](z.png)\n\n- a\n  - b\n  -\n\n    ![w](w.png)\n',
    },
    {
      name: '記号の後の空白が 5 列以上の項目、空白だけの項目、空白の無い項目の中身の位置',
      source: [
        '1.     a\n   1.\n\n     ![a](a.png)\n',
        '1.   \n   1.\n\n     ![b](b.png)\n',
        '> 1.      a\n>    1.\n>\n>      ![c](c.png)\n',
        '*     a\n  *\n\n    ![d](d.png)\n',
        '*\t\t\n  *\n\n    ![e](e.png)\n',
        '- a\n-     b\n  *\n\n    ![f](f.png)\n',
        '*\n *\n\n    ![g](g.png)\n',
        '> *\n>  *\n>\n>     ![h](h.png)\n',
      ].join('\n'),
    },
    {
      name: '項目の中の引用のリストを抜けた後の、外側のリストの入れ子の項目',
      source: '- a\n  > - b\n\n  -\n\n    ![z](z.png)\n',
    },
    {
      name: '外側の項目の外で始まる引用のリストを抜けた後の、字下げした項目',
      source: [
        '- a\n> - b\n\n  -\n\n    ![a](a.png)\n',
        '1. a\n> 1. b\n\n   1.\n\n     ![b](b.png)\n',
        '- a\n > - b\n\n  -\n\n    ![c](c.png)\n',
        '> - a\n> > - b\n>\n>   -\n>\n>     ![d](d.png)\n',
        '- a\n  > - b\n> c\n\n  -\n\n    ![e](e.png)\n',
      ].join('\n'),
    },
    {
      name: '引用の中の段落の後の、1 以外で始まる番号付きの項目',
      source:
        '> a\n2. b\n\n    ![y](y.png)\n\n> a\n2. ![x](x.png)\n\n    ![w](w.png)\n\n> a\n10. b\n\n     ![v](v.png)\n',
    },
  ])('$name で、parseMarkdown と同じ参照と範囲を返す。', async ({ source }) => {
    const parsed = await parseMarkdown(source);
    const scanned = scanImageReferences(source);

    expect(describeRefs(scanned.imageRefs)).toEqual(
      describeRefs(parsed.imageRefs),
    );
    expect(scanned.hostedAssetUrls).toEqual(parsed.hostedAssetUrls);
  });

  it('公開済みの画像の配信パスは、照合の対象にせず別に返す。', () => {
    const scanned = scanImageReferences(
      '![a](/api/assets/k/a.png) ![b][r]\n\n[r]: /api/assets/k/a.png\n',
    );

    expect(scanned.imageRefs).toEqual([]);
    expect(scanned.hostedAssetUrls).toEqual(['/api/assets/k/a.png']);
  });

  it.each([
    { name: '閉じない画像の記法', unit: '![a](b' },
    { name: '閉じない角括弧', unit: '![' },
    { name: '閉じないバッククォート', unit: '`x ![a](b) ' },
    { name: '閉じない title', unit: '![a](b "' },
    { name: '入れ子の丸括弧', unit: '![a](b(' },
    { name: '閉じない HTML のコメント', unit: '<!-- ![a](b) ' },
  ])('$name を繰り返した 1 MiB の本文も、短い時間で走査する。', ({ unit }) => {
    const source = unit.repeat(Math.ceil(1_048_576 / unit.length));

    const startedAt = performance.now();
    scanImageReferences(source);
    const elapsed = performance.now() - startedAt;

    expect(elapsed).toBeLessThan(1000);
  });
});
