import { describe, it, expect } from 'vitest';
import { parseMarkdown } from '../parser.ts';
import { scanImageReferences } from '../scan.ts';
import {
  replaceMarkdownImageUrls,
  serializeMarkdownDestination,
} from '../replace.ts';
import {
  IMAGE_NOTATION_ASSET_URLS,
  IMAGE_NOTATION_CASES,
} from '../testing/imageNotationCases.ts';
import { measureCpuMs } from '../testing/measureCpuMs.ts';

describe('replaceMarkdownImageUrls (Markdown生テキストURL置換)', () => {
  it('Markdown内の画像URLを正しくプレビューURLに置換できること', async () => {
    const md = 'はじめに ![アイコン](assets/icon.png?v=2) おわり';
    const parsed = await parseMarkdown(md);

    const urlMap = new Map<string, string>([
      ['assets/icon.png', 'blob:http://localhost/blob-id'],
    ]);

    const replaced = replaceMarkdownImageUrls(md, parsed.imageRefs, urlMap);

    expect(replaced).toBe(
      'はじめに ![アイコン](blob:http://localhost/blob-id?v=2) おわり',
    );
  });

  it('本文テキストやコードブロック内の同名文字列を誤置換しないこと', async () => {
    const md = `
ファイル名 icon.png の説明文。
\`\`\`bash
cp icon.png backup-icon.png
\`\`\`
実際の画像: ![アイコン](icon.png)
末尾テキスト。
`;
    const parsed = await parseMarkdown(md);

    const urlMap = new Map<string, string>([
      ['icon.png', 'blob:http://localhost/blob-icon'],
    ]);

    const replaced = replaceMarkdownImageUrls(md, parsed.imageRefs, urlMap);

    // 本文テキストの `"icon.png"` が誤置換されていないことを確認。
    expect(replaced).toContain('ファイル名 icon.png の説明文。');
    // コードブロック内の `"cp icon.png backup-icon.png"` が維持されていることを確認。
    expect(replaced).toContain('cp icon.png backup-icon.png');
    // 画像リンク構文のみ置換されていることを確認。
    expect(replaced).toContain(
      '実際の画像: ![アイコン](blob:http://localhost/blob-icon)',
    );
  });

  it.each(IMAGE_NOTATION_CASES)(
    '$name の画像を抽出し、URL を置換する。',
    async ({ source, paths, replaced }) => {
      const parsed = await parseMarkdown(source);

      expect(
        Array.from(
          new Set(parsed.imageRefs.map((ref) => ref.cleanPath)),
        ).sort(),
      ).toEqual(paths);
      expect(
        replaceMarkdownImageUrls(
          source,
          parsed.imageRefs,
          IMAGE_NOTATION_ASSET_URLS,
        ),
      ).toBe(replaced);
    },
  );

  it('置換先の URL に空白を含む場合は、山括弧で囲んで画像の記法を保つ。', async () => {
    const source = '![図](a.png?q=x%20y)\n';
    const parsed = await parseMarkdown(source);

    const replaced = replaceMarkdownImageUrls(
      source,
      parsed.imageRefs,
      new Map([['a.png', 'blob:http://localhost/id 1']]),
    );

    expect(replaced).toBe('![図](<blob:http://localhost/id 1?q=x%20y>)\n');
    const reparsed = await parseMarkdown(replaced);
    expect(reparsed.imageRefs).toHaveLength(0);
    expect(reparsed.externalImageCount).toBe(1);
  });
});

describe('serializeMarkdownDestination (リンク先の書き出し)', () => {
  it.each([
    '/api/assets/k/a.png',
    'a b.png',
    'a(1).png',
    'a)b.png',
    'a<b>.png',
    'a\\_b.png',
    'a&amp;b.png',
    'a&b.png?x=1&y=2',
    '日本語 ファイル.png',
    'a\tb.png',
    'a|b.png',
  ])('%s を書き出して解析し直すと、元の URL に戻る。', async (url) => {
    const destination = serializeMarkdownDestination(url);
    const sources = [
      `![図](${destination})`,
      `![図][r]\n\n[r]: ${destination}`,
      `| 図 |\n| :-- |\n| ![図](${destination}) |`,
    ];

    for (const source of sources) {
      const parsed = await parseMarkdown(source);
      // 公開済みの画像の配信パスは、照合の対象ではなく `hostedAssetUrls` に入る。
      expect([
        ...parsed.imageRefs.map((ref) => ref.rawUrl),
        ...parsed.hostedAssetUrls,
      ]).toEqual([url]);
    }
  });
});

describe('replaceMarkdownImageUrls (処理時間)', () => {
  it('画像が多い 1 MiB の本文も、短い時間で置換する。', () => {
    const source = '![図](a.png)\n'.repeat(Math.ceil(1_048_576 / 14));
    const imageRefs = scanImageReferences(source).imageRefs;

    let replaced = '';
    const elapsed = measureCpuMs(() => {
      replaced = replaceMarkdownImageUrls(
        source,
        imageRefs,
        new Map([['a.png', '/api/assets/k/a.png']]),
      );
    });

    expect(replaced.startsWith('![図](/api/assets/k/a.png)\n')).toBe(true);
    expect(replaced.endsWith('![図](/api/assets/k/a.png)\n')).toBe(true);
    expect(elapsed).toBeLessThan(500);
  });
});
