import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseMarkdown } from '@patto-md/shared/markdown';
import {
  IMAGE_NOTATION_ASSET_URLS,
  IMAGE_NOTATION_CASES,
} from '@patto-md/shared/markdown/testing';
import {
  extractAndResolveAssets,
  extractTitle,
  isInsideNetworkDirectory,
  isNetworkOrDevicePath,
  isSafePath,
  replaceMarkdownImageUrls,
} from '../src/lib/markdown.ts';

describe('Markdown 解析およびアセット抽出 (lib/markdown.ts)', () => {
  let tempDir: string;
  let markdownFile: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'patto-cli-md-test-'));
    markdownFile = path.join(tempDir, 'sample.md');
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  describe('extractTitle', () => {
    it('先頭のH1見出しからタイトルを抽出すること。', () => {
      const content = '# タイトルのテスト\n\n本文テキスト。';
      expect(extractTitle(content, markdownFile)).toBe('タイトルのテスト');
    });

    it('見出しがない場合、ファイル名からタイトルを抽出すること。', () => {
      const content = '本文のみのテキスト。';
      expect(extractTitle(content, markdownFile)).toBe('sample');
    });

    it('ファイル名も提供されない場合、Untitled を返すこと。', () => {
      const content = '本文のみのテキスト。';
      expect(extractTitle(content)).toBe('Untitled');
    });
  });

  describe('isSafePath', () => {
    it('ベースディレクトリ配下の画像ファイルを安全と判定すること。', () => {
      const baseDir = tempDir;
      const target = path.join(baseDir, 'images', 'arch.png');
      expect(isSafePath(target, baseDir)).toBe(true);
    });

    it('画像以外の拡張子を拒絶すること。', () => {
      const baseDir = tempDir;
      const target = path.join(baseDir, 'secret.env');
      expect(isSafePath(target, baseDir)).toBe(false);
    });

    it('OSルートそのものを拒絶すること。', () => {
      const root = path.parse(tempDir).root;
      expect(isSafePath(root, tempDir)).toBe(false);
    });

    it('システム予約ディレクトリ配下のパスを拒絶すること。', () => {
      const isWin = process.platform === 'win32';
      const forbiddenDir = isWin ? 'C:\\Windows' : '/etc';
      // 許可ディレクトリの内側にして、範囲の検査ではなく予約パスの検査で拒否させる。
      expect(
        isSafePath(path.join(forbiddenDir, 'logo.png'), forbiddenDir),
      ).toBe(false);
    });

    it('機密ディレクトリ名(.ssh, .git, .env等)を含むパスを拒絶すること。', () => {
      const target = path.join(tempDir, '.ssh', 'id_rsa.png');
      expect(isSafePath(target, tempDir)).toBe(false);

      const gitTarget = path.join(tempDir, '.git', 'hooks', 'leak.png');
      expect(isSafePath(gitTarget, tempDir)).toBe(false);
    });

    it('大文字を交えた機密ディレクトリ名を含むパスを拒絶すること。', () => {
      const target = path.join(tempDir, '.SSH', 'id_rsa.png');
      expect(isSafePath(target, tempDir)).toBe(false);
    });

    it.each(['/private/tmp/patto', '/private/var/folders/xx/yy/T/patto'])(
      'macOS の一時領域の実体パス (%s) 配下の画像を安全と判定すること。',
      (dir) => {
        expect(isSafePath(`${dir}/a.png`, dir)).toBe(true);
      },
    );

    it('/private 配下のうち一時領域でないパスを拒絶すること。', () => {
      const dir = '/private/etc';
      expect(isSafePath(`${dir}/a.png`, dir)).toBe(false);
    });

    it('名前が .. で始まる許可ディレクトリ内のファイルを安全と判定すること。', () => {
      expect(isSafePath(path.join(tempDir, '..cover.png'), tempDir)).toBe(true);
    });

    // POSIX では `\` が区切りにならないため、Windows でのみ検査する。
    it.runIf(process.platform === 'win32')(
      '異なるドライブレター間のアクセスを拒絶すること。',
      () => {
        // 基準が C: ドライブで、対象が D: ドライブの場合
        const baseDir = 'C:\\Users\\User\\project';
        const target = 'D:\\secret\\photo.png';
        expect(isSafePath(target, baseDir)).toBe(false);
      },
    );
  });

  describe('isNetworkOrDevicePath', () => {
    it.each([
      ['UNC パス', '//server/share/a.png'],
      ['区切りが逆の UNC パス', '\\\\server\\share\\a.png'],
      ['デバイスパス (`\\\\?\\`)', '//?/C:/a.png'],
      ['デバイスパス (`\\\\.\\`)', '//./pipe/a.png'],
    ])(
      '%s を Windows で解決した結果を、ネットワークやデバイスを指すと判定すること。',
      (_label, reference) => {
        expect(
          isNetworkOrDevicePath(path.win32.resolve('C:\\docs', reference)),
        ).toBe(true);
      },
    );

    it.each([
      ['相対パス', 'img/a.png'],
      ['別のドライブの絶対パス', 'D:/a.png'],
      ['ドライブを省いた絶対パス', '/a.png'],
    ])(
      '%s を Windows で解決した結果を、ネットワークやデバイスを指さないと判定すること。',
      (_label, reference) => {
        expect(
          isNetworkOrDevicePath(path.win32.resolve('C:\\docs', reference)),
        ).toBe(false);
      },
    );

    it('macOS と Linux では、先頭が // のパスも通常のパスに解決され、判定にかからないこと。', () => {
      expect(
        isNetworkOrDevicePath(path.posix.resolve('/docs', '//server/a.png')),
      ).toBe(false);
    });
  });

  describe('isInsideNetworkDirectory', () => {
    /** Windows のパスの操作で判定する。 */
    const inside = (target: string, directories: string[]): boolean =>
      isInsideNetworkDirectory(target, directories, path.win32);

    it('許可するディレクトリが UNC パスの場合、その配下の UNC パスを許可すること。', () => {
      expect(
        inside('\\\\server\\share\\docs\\a.png', ['\\\\server\\share\\docs']),
      ).toBe(true);
    });

    it('許可するディレクトリの候補の、どちらか一方の配下であれば許可すること。', () => {
      const requestedRoot = '\\\\server\\share\\docs';
      const resolvedRoot = '\\\\server2\\share\\docs';

      expect(
        inside('\\\\server\\share\\docs\\a.png', [requestedRoot, resolvedRoot]),
      ).toBe(true);
      expect(
        inside('\\\\server2\\share\\docs\\a.png', [
          requestedRoot,
          resolvedRoot,
        ]),
      ).toBe(true);
    });

    it('許可するディレクトリの外にある UNC パスを許可しないこと。', () => {
      expect(
        inside('\\\\attacker\\share\\a.png', ['\\\\server\\share\\docs']),
      ).toBe(false);
      expect(
        inside('\\\\server\\share\\other\\a.png', ['\\\\server\\share\\docs']),
      ).toBe(false);
    });

    it('通常のディレクトリを許可していても、サーバー名がドライブ名の UNC パスを許可しないこと。', () => {
      // 文字列の比較だけでは、`C:\docs` の配下に見える形である。
      expect(path.win32.relative('C:\\docs', '\\\\C:\\docs\\a.png')).toBe(
        'a.png',
      );
      expect(inside('\\\\C:\\docs\\a.png', ['C:\\docs'])).toBe(false);
    });
  });

  describe('extractAndResolveAssets', () => {
    it('相対パス画像を検出し、ローカルファイルを正しく読み込むこと。', async () => {
      const imgDir = path.join(tempDir, 'images');
      await fs.mkdir(imgDir, { recursive: true });
      const img1Path = path.join(imgDir, 'figure1.png');
      const img2Path = path.join(tempDir, 'diagram.webp');

      await fs.writeFile(img1Path, Buffer.from('fake-png-content'));
      await fs.writeFile(img2Path, Buffer.from('fake-webp-content'));

      const mdContent = `
# システム概要

![図1](./images/figure1.png "キャプション")
![図2](diagram.webp)
![外部画像](https://example.com/remote.png)
`;

      const result = await extractAndResolveAssets(mdContent, markdownFile);

      expect(result.missingPaths).toHaveLength(0);
      expect(result.invalidPaths).toHaveLength(0);
      expect(result.assets).toHaveLength(2);

      const fileNames = result.assets.map((a) => a.fileName);
      expect(fileNames).toContain('figure1.png');
      expect(fileNames).toContain('diagram.webp');
    });

    it('存在しない画像ファイルを missingPaths に記録すること。', async () => {
      const mdContent = '![存在しない画像](./missing.png)';
      const result = await extractAndResolveAssets(mdContent, markdownFile);

      expect(result.assets).toHaveLength(0);
      expect(result.missingPaths).toContain('./missing.png');
    });

    it('同一実体ファイルへの複数参照(./img.png と img.png)をユニーク化し重複排除すること。', async () => {
      const imgPath = path.join(tempDir, 'photo.png');
      await fs.writeFile(imgPath, Buffer.from('fake-photo-content'));

      const mdContent = `
# 重複参照テスト

![1回目の参照](./photo.png)
![2回目の参照](photo.png)
![3回目の参照](./photo.png "タイトル付き")
`;

      const result = await extractAndResolveAssets(mdContent, markdownFile);

      // 実体ファイルとしては1件のみ登録されること
      expect(result.assets).toHaveLength(1);
      const asset = result.assets[0];
      expect(asset).toBeDefined();
      expect(asset?.fileName).toBe('photo.png');
      // originalPaths に重複せずすべての参照表記が含まれていること
      expect(asset?.originalPaths).toContain('./photo.png');
      expect(asset?.originalPaths).toContain('photo.png');
    });

    it('<img> と公開済みの画像の参照は読み込まず、それぞれの一覧で返す。', async () => {
      await fs.writeFile(path.join(tempDir, 'a.png'), 'a');

      const result = await extractAndResolveAssets(
        '<img src="a.png">\n\n![[a.png]]\n\n![図](/api/assets/k/b.png)\n',
        markdownFile,
      );

      expect(result.assets).toHaveLength(0);
      expect(result.missingPaths).toHaveLength(0);
      expect(result.invalidPaths).toHaveLength(0);
      expect(result.nonImageNotations).toEqual([
        { kind: 'html-img', text: '<img src="a.png">', line: 1 },
        { kind: 'wiki-embed', text: '![[a.png]]', line: 3 },
      ]);
      expect(result.hostedAssetUrls).toEqual(['/api/assets/k/b.png']);
    });

    it('参照形式の画像のファイルが無い場合は欠落として返し、置換しても参照の定義を残す。', async () => {
      await fs.writeFile(path.join(tempDir, 'a.png'), 'a');
      const source = '![a](a.png)\n\n![図][r]\n\n[r]: missing.png "図"\n';

      const result = await extractAndResolveAssets(source, markdownFile);

      expect(result.assets.map((asset) => asset.fileName)).toEqual(['a.png']);
      expect(result.missingPaths).toEqual(['missing.png']);
      expect(
        replaceMarkdownImageUrls(
          source,
          result.imageRefs,
          new Map([['a.png', '/api/assets/k/a.png']]),
        ),
      ).toBe(
        '![a](/api/assets/k/a.png)\n\n![図][r]\n\n[r]: missing.png "図"\n',
      );
    });

    it('許可範囲の中を指す絶対パスの画像を読み込む。', async () => {
      const imagePath = path.join(tempDir, 'absolute.png');
      await fs.writeFile(imagePath, 'absolute');

      const result = await extractAndResolveAssets(
        `![図](${imagePath})`,
        markdownFile,
      );

      expect(result.invalidPaths).toHaveLength(0);
      expect(result.assets.map((asset) => asset.fileName)).toEqual([
        'absolute.png',
      ]);
    });

    it('Windows のドライブレター付きのパスを、外部の URL として読み飛ばさない。', async () => {
      const result = await extractAndResolveAssets(
        '![図](C:\\patto-md-test-missing\\b.png)\n',
        markdownFile,
      );

      expect(result.missingPaths).toEqual(['C:\\patto-md-test-missing\\b.png']);
    });

    it('多数の画像ファイル(10枚)を並列に読み込んで解決できること。', async () => {
      const imgDir = path.join(tempDir, 'bulk');
      await fs.mkdir(imgDir, { recursive: true });

      const imageLines: string[] = [];
      for (let i = 0; i < 10; i++) {
        const filePath = path.join(imgDir, `image_${i}.png`);
        await fs.writeFile(filePath, Buffer.from(`fake-image-${i}`));
        imageLines.push(`![画像${i}](./bulk/image_${i}.png)`);
      }

      const mdContent = `# バルクテスト\n\n${imageLines.join('\n')}`;
      const result = await extractAndResolveAssets(mdContent, markdownFile);

      expect(result.missingPaths).toHaveLength(0);
      expect(result.invalidPaths).toHaveLength(0);
      expect(result.assets).toHaveLength(10);
    });
  });

  describe('extractAndResolveAssets の許可範囲', () => {
    let docsDir: string;
    let docsMarkdownFile: string;

    afterEach(() => {
      vi.restoreAllMocks();
    });

    beforeEach(async () => {
      docsDir = path.join(tempDir, 'docs');
      docsMarkdownFile = path.join(docsDir, 'sample.md');
      await fs.mkdir(docsDir);
      // 上位をプロジェクトルートにしても、許可範囲は広がらないことを確かめる。
      await fs.writeFile(path.join(tempDir, 'package.json'), '{}');
      await fs.writeFile(path.join(tempDir, 'outside.png'), 'outside-content');
    });

    /** 参照がすべて拒否され、ファイルが読み込まれていないことを検査する。 */
    async function expectRejected(
      reference: string,
      reason: string,
      options?: { root?: string },
    ): Promise<void> {
      const result = await extractAndResolveAssets(
        `![画像](${reference})`,
        docsMarkdownFile,
        options,
      );

      expect(result.assets).toHaveLength(0);
      expect(result.missingPaths).toHaveLength(0);
      expect(result.invalidPaths).toEqual([
        { path: reference, reason: expect.stringContaining(reason) },
      ]);
    }

    it('Markdown のディレクトリより上の画像を拒否すること。', async () => {
      await expectRejected('../outside.png', '許可されたディレクトリの外');
    });

    it('絶対パスで指定した範囲外の画像を拒否すること。', async () => {
      await expectRejected(
        path.join(tempDir, 'outside.png'),
        '許可されたディレクトリの外',
      );
    });

    it('範囲外を指すシンボリックリンクを拒否すること。', async () => {
      await fs.symlink('../outside.png', path.join(docsDir, 'link.png'));
      await expectRejected('./link.png', '許可されたディレクトリの外');
    });

    it('範囲外を指すディレクトリのシンボリックリンクを経由する参照を拒否すること。', async () => {
      await fs.symlink('..', path.join(docsDir, 'up'));
      await expectRejected('./up/outside.png', '許可されたディレクトリの外');
    });

    it('画像でないファイルを指す画像名のシンボリックリンクを拒否すること。', async () => {
      await fs.writeFile(path.join(docsDir, 'secret.txt'), 'secret-content');
      await fs.symlink('secret.txt', path.join(docsDir, 'link.png'));
      await expectRejected('./link.png', '安全でないパス');
    });

    it('範囲内を指すシンボリックリンクは、実体と同じアセットにまとめること。', async () => {
      await fs.writeFile(path.join(docsDir, 'photo.png'), 'photo-content');
      await fs.symlink('photo.png', path.join(docsDir, 'link.png'));

      const result = await extractAndResolveAssets(
        '![a](./link.png)\n![b](./photo.png)',
        docsMarkdownFile,
      );

      expect(result.invalidPaths).toHaveLength(0);
      expect(result.assets).toHaveLength(1);
      expect(result.assets[0]?.fileName).toBe('photo.png');
      expect(result.assets[0]?.originalPaths).toEqual([
        './link.png',
        './photo.png',
      ]);
    });

    it('範囲内の機密ディレクトリを指すシンボリックリンクを拒否すること。', async () => {
      const gitDir = path.join(docsDir, '.git');
      await fs.mkdir(gitDir);
      await fs.writeFile(path.join(gitDir, 'leak.png'), 'leak-content');
      await fs.symlink('.git/leak.png', path.join(docsDir, 'link.png'));

      await expectRejected('./link.png', '安全でないパス');
    });

    it('Markdown のディレクトリがシンボリックリンクでも、配下の画像を読み込むこと。', async () => {
      await fs.writeFile(path.join(docsDir, 'photo.png'), 'photo-content');
      const linkedDir = path.join(tempDir, 'linked-docs');
      await fs.symlink('docs', linkedDir);

      const result = await extractAndResolveAssets(
        '![画像](./photo.png)',
        path.join(linkedDir, 'sample.md'),
      );

      expect(result.invalidPaths).toHaveLength(0);
      expect(result.assets).toHaveLength(1);
    });

    it('root がシンボリックリンクでも、リンク先の配下の画像を読み込むこと。', async () => {
      const linkedRoot = path.join(tempDir, 'linked-root');
      await fs.symlink('.', linkedRoot);

      const result = await extractAndResolveAssets(
        '![画像](../outside.png)',
        docsMarkdownFile,
        { root: linkedRoot },
      );

      expect(result.invalidPaths).toHaveLength(0);
      expect(result.assets).toHaveLength(1);
    });

    it('範囲外の存在しないパスは、読み込まずに欠落として記録すること。', async () => {
      const result = await extractAndResolveAssets(
        '![画像](../nothing.png)',
        docsMarkdownFile,
      );

      expect(result.assets).toHaveLength(0);
      expect(result.invalidPaths).toHaveLength(0);
      expect(result.missingPaths).toEqual(['../nothing.png']);
    });

    it('UNC パスに解決される参照は、実体の解決より前に拒否し、その実体を解決しないこと。', async () => {
      // macOS と Linux では UNC パスを作れないため、Windows での解決結果を模擬する。
      // 参照は、バックスラッシュを百分率符号化した、実際の書き方で渡す。
      const reference = '%5C%5Cattacker.example%5Cshare%5Cunc-image.png';
      const uncPath = path.win32.resolve(
        'C:\\docs',
        '//attacker.example/share/unc-image.png',
      );
      const realResolve = path.resolve.bind(path);
      vi.spyOn(path, 'resolve').mockImplementation((...segments: string[]) =>
        segments.at(-1)?.startsWith('//') ? uncPath : realResolve(...segments),
      );
      const realpathSpy = vi.spyOn(fs, 'realpath');

      const result = await extractAndResolveAssets(
        `![画像](${reference})`,
        docsMarkdownFile,
      );

      expect(uncPath.startsWith('\\\\attacker.example')).toBe(true);
      expect(realpathSpy).not.toHaveBeenCalledWith(uncPath);
      expect(result.assets).toHaveLength(0);
      expect(result.missingPaths).toHaveLength(0);
      expect(result.invalidPaths).toEqual([
        {
          path: reference,
          reason: expect.stringContaining('許可されたディレクトリの外'),
        },
      ]);
    });

    it('root を指定した場合は、その配下の上位階層の画像を読み込むこと。', async () => {
      const result = await extractAndResolveAssets(
        '![画像](../outside.png)',
        docsMarkdownFile,
        { root: tempDir },
      );

      expect(result.invalidPaths).toHaveLength(0);
      expect(result.assets).toHaveLength(1);
      expect(result.assets[0]?.buffer.toString()).toBe('outside-content');
    });

    it('root を指定した場合も、その外を指すシンボリックリンクを拒否すること。', async () => {
      const assetsDir = path.join(tempDir, 'assets');
      await fs.mkdir(assetsDir);
      await fs.symlink('../outside.png', path.join(assetsDir, 'link.png'));

      await expectRejected('../assets/link.png', '許可されたディレクトリの外', {
        root: assetsDir,
      });
    });
  });

  describe('replaceMarkdownImageUrls', () => {
    it('元の相対画像パスを永続アセットURLに一括置換すること。', async () => {
      const mdContent = `
![図1](./images/fig1.png)
<img src="images/fig2.webp" />
`;

      // <img> の src も表に入れ、表にあっても置換しないことを確かめる。
      const mapping = new Map<string, string>([
        ['./images/fig1.png', '/api/assets/exp-7d/fig1.png'],
        ['images/fig2.webp', '/api/assets/exp-7d/fig2.webp'],
      ]);

      const replaced = replaceMarkdownImageUrls(
        mdContent,
        (await parseMarkdown(mdContent)).imageRefs,
        mapping,
      );
      expect(replaced).toContain('![図1](/api/assets/exp-7d/fig1.png)');
      // 閲覧ページは生の HTML を描画しないため、<img> は置換しない。
      expect(replaced).toContain('<img src="images/fig2.webp" />');
    });

    it('本文中の平文テキストに同名ファイル名が含まれていても置換しないこと(誤爆防止)。', async () => {
      const mdContent = `
# レポート

![図1](./images/fig1.png)

補足説明: 本ドキュメントの詳細は ./images/fig1.png を参照してください。
また fig1.png の更新予定はありません。
`;

      const mapping = new Map<string, string>([
        ['./images/fig1.png', '/api/assets/exp-7d/fig1.png'],
      ]);

      const replaced = replaceMarkdownImageUrls(
        mdContent,
        (await parseMarkdown(mdContent)).imageRefs,
        mapping,
      );

      // 画像記法のみ置換されること
      expect(replaced).toContain('![図1](/api/assets/exp-7d/fig1.png)');
      // 平文テキストはそのまま保持されること
      expect(replaced).toContain(
        '補足説明: 本ドキュメントの詳細は ./images/fig1.png を参照してください。',
      );
      expect(replaced).toContain('また fig1.png の更新予定はありません。');
    });

    it('img.png と sub/img.png が混在する場合でも多重置換が発生しないこと(部分一致干渉防止)。', async () => {
      const mdContent = `
![浅い階層](img.png)
![深い階層](sub/img.png)
`;

      const mapping = new Map<string, string>([
        ['img.png', '/api/assets/exp-7d/img.png'],
        ['sub/img.png', '/api/assets/exp-7d/sub_img.png'],
      ]);

      const replaced = replaceMarkdownImageUrls(
        mdContent,
        (await parseMarkdown(mdContent)).imageRefs,
        mapping,
      );

      expect(replaced).toContain('![浅い階層](/api/assets/exp-7d/img.png)');
      expect(replaced).toContain('![深い階層](/api/assets/exp-7d/sub_img.png)');
      // 不正な多重置換 (sub//api/assets/...) が発生していないこと
      expect(replaced).not.toContain('sub//api/assets/');
    });

    it('タイトル付きMarkdown画像記法でもタイトルを保持して置換できること。', async () => {
      const mdContent = '![図1](./figure.png "画像のキャプション")';
      const mapping = new Map<string, string>([
        ['./figure.png', '/api/assets/exp-7d/figure.png'],
      ]);

      const replaced = replaceMarkdownImageUrls(
        mdContent,
        (await parseMarkdown(mdContent)).imageRefs,
        mapping,
      );
      expect(replaced).toBe(
        '![図1](/api/assets/exp-7d/figure.png "画像のキャプション")',
      );
    });
  });

  describe('書き方ごとの事例表', () => {
    it.each(IMAGE_NOTATION_CASES)(
      '$name の画像を読み込み、URL を置換する。',
      async ({ source, paths, replaced }) => {
        for (const relativePath of IMAGE_NOTATION_ASSET_URLS.keys()) {
          const filePath = path.join(tempDir, relativePath);
          await fs.mkdir(path.dirname(filePath), { recursive: true });
          await fs.writeFile(filePath, relativePath);
        }
        const realTempDir = await fs.realpath(tempDir);

        const result = await extractAndResolveAssets(source, markdownFile);

        expect(result.missingPaths).toEqual([]);
        expect(result.invalidPaths).toEqual([]);
        const assetPaths = result.assets.map((asset) =>
          path
            .relative(realTempDir, asset.absolutePath)
            .split(path.sep)
            .join('/'),
        );
        expect([...assetPaths].sort()).toEqual(paths);

        const mapping = new Map<string, string>();
        result.assets.forEach((asset, index) => {
          const url = IMAGE_NOTATION_ASSET_URLS.get(assetPaths[index]!)!;
          for (const originalPath of asset.originalPaths) {
            mapping.set(originalPath, url);
          }
        });
        expect(
          replaceMarkdownImageUrls(source, result.imageRefs, mapping),
        ).toBe(replaced);
      },
    );
  });
});
