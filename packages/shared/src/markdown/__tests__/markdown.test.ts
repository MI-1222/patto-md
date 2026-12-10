import { describe, it, expect } from 'vitest';
import { parseMarkdown } from '../parser.ts';
import { normalizeRelativePath, isExternalUrl } from '../path.ts';

describe('Markdown AST解析パイプライン', () => {
  describe('isExternalUrl', () => {
    it('外部HTTP/HTTPS URLおよびプロトコル相対URLを正しく判定すること', () => {
      expect(isExternalUrl('https://example.com/image.png')).toBe(true);
      expect(isExternalUrl('http://example.com/image.png')).toBe(true);
      expect(isExternalUrl('//example.com/image.png')).toBe(true);
    });

    it('Data URIおよびBlob URLを外部リソースとして判定すること', () => {
      expect(isExternalUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
      expect(isExternalUrl('blob:https://example.com/uuid')).toBe(true);
    });

    it('ローカル相対パスを外部URLと判定しないこと', () => {
      expect(isExternalUrl('./images/photo.png')).toBe(false);
      expect(isExternalUrl('images/photo.png')).toBe(false);
      expect(isExternalUrl('../assets/icon.svg')).toBe(false);
      expect(isExternalUrl('/assets/icon.svg')).toBe(false);
    });

    it('Windows のドライブレター付きの絶対パスは、外部の URL と判定しない。', async () => {
      expect(isExternalUrl('C:\\Users\\me\\a.png')).toBe(false);
      expect(isExternalUrl('c:/Users/me/a.png')).toBe(false);

      const parsed = await parseMarkdown('![図](C:\\Users\\me\\a.png)\n');
      expect(parsed.externalImageCount).toBe(0);
      expect(parsed.imageRefs.map((ref) => ref.cleanPath)).toEqual([
        'C:/Users/me/a.png',
      ]);
    });
  });

  describe('normalizeRelativePath', () => {
    it('Windowsセパレータと先頭のドットスラッシュを正規化すること', () => {
      const { cleanPath } = normalizeRelativePath('.\\images\\sub\\photo.png');
      expect(cleanPath).toBe('images/sub/photo.png');
    });

    it('URLエンコードされたファイル名をデコードすること', () => {
      const { cleanPath } = normalizeRelativePath('images/%E5%9B%B31.png');
      expect(cleanPath).toBe('images/図1.png');
    });

    it('クエリパラメータとハッシュフラグメントを分離すること', () => {
      const { cleanPath, queryParams } = normalizeRelativePath(
        './assets/diagram.png?raw=true#center',
      );
      expect(cleanPath).toBe('assets/diagram.png');
      expect(queryParams).toBe('?raw=true#center');
    });

    it('Markdown配置ディレクトリを基準に相対パスを解決すること', () => {
      const { cleanPath } = normalizeRelativePath(
        './images/arch.png',
        'docs/sub/readme.md',
      );
      expect(cleanPath).toBe('docs/sub/images/arch.png');
    });

    it('先頭スラッシュで始まるルート相対パスの場合はbaseDirを無視してルート直下として解決すること', () => {
      const { cleanPath } = normalizeRelativePath(
        '/assets/img.png',
        'docs/sub/readme.md',
      );
      expect(cleanPath).toBe('assets/img.png');
    });

    it('相対親階層(..)を解決し、ルート外脱出を防止すること', () => {
      const { cleanPath } = normalizeRelativePath(
        '../images/arch.png',
        'docs/sub/readme.md',
      );
      expect(cleanPath).toBe('docs/images/arch.png');

      const traversal = normalizeRelativePath('../../../outside.png', 'doc.md');
      expect(traversal.cleanPath).toBe('outside.png');
    });
  });

  describe('parseMarkdown', () => {
    it('Markdown内のローカル画像を抽出し外部画像を除外すること', async () => {
      const markdown = `
# サンプルドキュメント

ローカル画像:
![ローカル画像1](./images/foo.png)
![ローカル画像2](images/bar.jpg?v=2)

外部画像:
![外部画像](https://example.com/ext.png)
![Data画像](data:image/png;base64,AAA)
`;

      const result = await parseMarkdown(markdown);

      expect(result.title).toBe('サンプルドキュメント');
      expect(result.externalImageCount).toBe(2);
      expect(result.imageRefs).toHaveLength(2);
      expect(result.imageRefs[0].cleanPath).toBe('images/foo.png');
      expect(result.imageRefs[0].alt).toBe('ローカル画像1');
      expect(result.imageRefs[1].cleanPath).toBe('images/bar.jpg');
      expect(result.imageRefs[1].queryParams).toBe('?v=2');
      expect(result.uniqueAssetPaths).toEqual([
        'images/foo.png',
        'images/bar.jpg',
      ]);
    });

    it('コードブロックやインラインコード内の画像記法を無視すること', async () => {
      const markdown = `
# コードブロックテスト

\`\`\`markdown
![偽画像1](./fake/code-block.png)
\`\`\`

インラインコード: \`![偽画像2](./fake/inline.png)\`

本物の画像:
![実画像](./real/image.png)
`;

      const result = await parseMarkdown(markdown);

      expect(result.imageRefs).toHaveLength(1);
      expect(result.imageRefs[0].cleanPath).toBe('real/image.png');
    });

    it('参照リンク形式の画像(![alt][ref])を抽出できること', async () => {
      const markdown = `
# 参照リンク形式

![システム構成図][fig1]

[fig1]: ./assets/architecture.png "全体構成図"
`;

      const result = await parseMarkdown(markdown);

      expect(result.imageRefs).toHaveLength(1);
      expect(result.imageRefs[0].cleanPath).toBe('assets/architecture.png');
      expect(result.imageRefs[0].title).toBe('全体構成図');
    });

    it('同一の参照リンクが複数箇所で使用されている場合、登場箇所ごとに抽出されつつuniqueAssetPathsが重複排除されること', async () => {
      const markdown = `
# 複数参照テスト

上部図面: ![図面1][fig]
下部図面: ![図面2][fig]

[fig]: ./assets/diagram.png "共通図面"
`;

      const result = await parseMarkdown(markdown);

      expect(result.imageRefs).toHaveLength(2);
      expect(result.imageRefs[0].alt).toBe('図面1');
      expect(result.imageRefs[1].alt).toBe('図面2');
      expect(result.imageRefs[0].cleanPath).toBe('assets/diagram.png');
      expect(result.imageRefs[1].cleanPath).toBe('assets/diagram.png');
      expect(result.uniqueAssetPaths).toEqual(['assets/diagram.png']);
    });

    it('GFM拡張テーブル内の画像を抽出できること', async () => {
      const markdown = `
| 項目 | スクリーンショット |
| --- | --- |
| 機能A | ![A](./assets/feature-a.png) |
| 機能B | ![B](./assets/feature-b.png) |
`;

      const result = await parseMarkdown(markdown);

      expect(result.imageRefs).toHaveLength(2);
      expect(result.uniqueAssetPaths).toEqual([
        'assets/feature-a.png',
        'assets/feature-b.png',
      ]);
    });

    it('H1見出しがない場合にfallbackTitleを使用すること', async () => {
      const markdown = `
## H2見出しのみ

![画像](./img.png)
`;

      const result = await parseMarkdown(markdown, {
        fallbackTitle: '無題のドキュメント',
      });

      expect(result.title).toBe('無題のドキュメント');
      expect(result.imageRefs).toHaveLength(1);
    });

    it('空文字列や異常な入力でもクラッシュしないこと', async () => {
      const result = await parseMarkdown('', {
        fallbackTitle: '空ドキュメント',
      });

      expect(result.title).toBe('空ドキュメント');
      expect(result.imageRefs).toHaveLength(0);
      expect(result.uniqueAssetPaths).toHaveLength(0);
    });
  });

  describe('公開済みの画像と、画像の記法にならない書き方', () => {
    it('公開済みの画像 (/api/assets/...) は照合の対象にせず、重複を除いて返す。', async () => {
      const markdown = [
        '![a](/api/assets/doc/a.png)',
        '',
        '![b][ref]',
        '',
        '![a の再掲]( /api/assets/doc/a.png )',
        '',
        '![c](img/c.png)',
        '',
        '[ref]: /api/assets/doc/b.png',
        '',
      ].join('\n');

      const result = await parseMarkdown(markdown);

      expect(result.imageRefs.map((ref) => ref.cleanPath)).toEqual([
        'img/c.png',
      ]);
      expect(result.hostedAssetUrls).toEqual([
        '/api/assets/doc/a.png',
        '/api/assets/doc/b.png',
      ]);
      expect(result.externalImageCount).toBe(0);
    });

    it('HTML の <img>、Obsidian の ![[...]]、画像の記法にならない ![...](...) を、本文の順に行番号付きで返す。', async () => {
      const markdown = [
        '# 題',
        '',
        '<img src="a.png" alt="a">',
        '',
        '本文 ![[b.png]] と ![[c.png|300]]',
        '',
        '![空白](my image.png)',
        '',
        '文中の <img src="d.png"> も',
        '',
      ].join('\n');

      const result = await parseMarkdown(markdown);

      expect(result.nonImageNotations).toEqual([
        { kind: 'html-img', text: '<img src="a.png" alt="a">', line: 3 },
        { kind: 'wiki-embed', text: '![[b.png]]', line: 5 },
        { kind: 'wiki-embed', text: '![[c.png|300]]', line: 5 },
        { kind: 'broken-image', text: '![空白](my image.png)', line: 7 },
        { kind: 'html-img', text: '<img src="d.png">', line: 9 },
      ]);
      expect(result.imageRefs).toEqual([]);
    });

    it('コードの中の書き方と、画像の記法として成り立つ書き方は返さない。', async () => {
      const markdown = [
        '`![[a.png]]` と `<img src="a.png">`',
        '',
        '```',
        '<img src="b.png">',
        '![x](a b.png)',
        '```',
        '',
        '![山括弧](<my image.png>)',
        '',
        '![題名付き](a.png "題名")',
        '',
      ].join('\n');

      const result = await parseMarkdown(markdown);

      expect(result.nonImageNotations).toEqual([]);
      expect(result.imageRefs.map((ref) => ref.cleanPath)).toEqual([
        'my image.png',
        'a.png',
      ]);
    });

    it('エスケープした書き方と、HTML のコメントの中の <img> は返さない。返す書き方は原文のまま、原文の行で示す。', async () => {
      const markdown = [
        '\\![x](a b.png) と !\\[x](a b.png) と !\\[\\[a.png\\]\\]',
        '',
        '<!-- <img src="old.png"> -->',
        '',
        'a&#10;b ![x](a\\_b c.png)',
        '',
      ].join('\n');

      const result = await parseMarkdown(markdown);

      expect(result.nonImageNotations).toEqual([
        { kind: 'broken-image', text: '![x](a\\_b c.png)', line: 5 },
      ]);
    });

    it('属性の値に > を含む <img> も、タグの終わりまで示す。', async () => {
      const result = await parseMarkdown('<img alt="a>b" src="c.png">\n');

      expect(result.nonImageNotations).toEqual([
        { kind: 'html-img', text: '<img alt="a>b" src="c.png">', line: 1 },
      ]);
    });

    it('先頭に BOM がある本文でも、原文のまま示す。', async () => {
      const result = await parseMarkdown('\uFEFF![[a.png]]\n');

      expect(result.nonImageNotations).toEqual([
        { kind: 'wiki-embed', text: '![[a.png]]', line: 1 },
      ]);
    });

    it('キーの無い /api/assets/ は、公開済みの画像とみなさない。', async () => {
      const result = await parseMarkdown('![x](/api/assets/)\n');

      expect(result.hostedAssetUrls).toEqual([]);
      expect(result.imageRefs.map((ref) => ref.cleanPath)).toEqual([
        'api/assets',
      ]);
    });
  });
});
