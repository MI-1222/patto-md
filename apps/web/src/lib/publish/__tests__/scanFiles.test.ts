import { describe, expect, it } from 'vitest';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_SINGLE_FILE_SIZE,
} from '@patto-md/shared';
import { MAX_RAW_IMAGE_FILE_SIZE } from '../../storage';
import {
  compareMarkdownPriority,
  compareRelativePaths,
  isHiddenFile,
  scanFilesFromFileList,
  toVirtualFile,
  withTotalSize,
} from '../scanFiles';
import type { VirtualFile } from '../types';

/**
 * 指定のサイズを持つファイルを作る。
 * 大きなバッファを確保しないように、`size` は値を差し替えて表す。
 */
function fileOf(name: string, size = 1, type = ''): File {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

/** 指定の相対パスとサイズの仮想ファイルを作る。 */
function virtualFileOf(relativePath: string, size = 1): VirtualFile {
  return {
    file: fileOf(relativePath.split('/').pop() ?? '', size),
    relativePath,
    isSizeExceeded: false,
    isTypeUnsupported: false,
  };
}

describe('隠しファイルの判定(`isHiddenFile`)', () => {
  it.each(['docs/.DS_Store', 'docs/img/.hidden.png'])(
    'フォルダの中の、名前がドットで始まるファイル %j は隠しファイル。',
    (relativePath) => {
      expect(isHiddenFile(relativePath)).toBe(true);
    },
  );

  it.each(['.env', '.hidden.md'])(
    'フォルダを含まない %j は、名前がドットで始まっても隠しファイルにしない。',
    (relativePath) => {
      expect(isHiddenFile(relativePath)).toBe(false);
    },
  );

  it.each([
    'docs/.attachments/figure.png',
    '.obsidian/notes/readme.md',
    'docs/readme.md',
  ])(
    'ファイル名がドットで始まらない %j は、フォルダ名に関わらず隠しファイルにしない。',
    (relativePath) => {
      expect(isHiddenFile(relativePath)).toBe(false);
    },
  );
});

describe('相対パスの順(`compareRelativePaths`)', () => {
  it('UTF-16 のコード単位の順に並べ、大文字を小文字より先にする。', () => {
    const paths = ['b.md', 'a.md', 'B.md', 'a10.md', 'a2.md'];

    const sorted = paths
      .map((path) => virtualFileOf(path))
      .sort(compareRelativePaths)
      .map((item) => item.relativePath);

    expect(sorted).toEqual(['B.md', 'a.md', 'a10.md', 'a2.md', 'b.md']);
  });

  it('サロゲートペアの文字は、コードポイントが大きくても全角の英字より先にする。', () => {
    const sorted = ['Ａ.md', '😀.md']
      .map((path) => virtualFileOf(path))
      .sort(compareRelativePaths)
      .map((item) => item.relativePath);

    expect(sorted).toEqual(['😀.md', 'Ａ.md']);
  });

  it('同じ相対パスは 0。', () => {
    expect(
      compareRelativePaths(virtualFileOf('a.md'), virtualFileOf('a.md')),
    ).toBe(0);
  });
});

describe('本文にする Markdown の順(`compareMarkdownPriority`)', () => {
  it('浅い階層を先にし、同じ階層では相対パスの順にする。', () => {
    const paths = ['a/b/deep.md', 'z/second.md', 'z.md', 'a/first.md', 'a.md'];

    const sorted = paths
      .map((path) => virtualFileOf(path))
      .sort(compareMarkdownPriority)
      .map((item) => item.relativePath);

    expect(sorted).toEqual([
      'a.md',
      'z.md',
      'a/first.md',
      'z/second.md',
      'a/b/deep.md',
    ]);
  });
});

describe('受け付けたファイルの分類(`toVirtualFile`)', () => {
  it.each([
    ['readme.md', ''],
    ['README.MARKDOWN', ''],
    ['notes', 'text/markdown'],
  ])('%j (MIME タイプ %j) は Markdown にする。', (name, type) => {
    const result = toVirtualFile({
      file: fileOf(name, 1, type),
      relativePath: `docs/${name}`,
    });

    expect(result.isMd).toBe(true);
    expect(result.virtualFile.isTypeUnsupported).toBe(false);
    expect(result.virtualFile.relativePath).toBe(`docs/${name}`);
  });

  it.each([
    ['figure.PNG', ''],
    ['photo.jpeg', ''],
    ['pasted', ALLOWED_IMAGE_MIME_TYPES[0]],
  ])('%j (MIME タイプ %j) は対応する画像にする。', (name, type) => {
    const result = toVirtualFile({
      file: fileOf(name, 1, type),
      relativePath: name,
    });

    expect(result.isMd).toBe(false);
    expect(result.virtualFile.isTypeUnsupported).toBe(false);
  });

  it.each([
    ['memo.txt', 'text/plain'],
    ['report.pdf', 'application/pdf'],
  ])('%j (MIME タイプ %j) は未対応の形式にする。', (name, type) => {
    const result = toVirtualFile({
      file: fileOf(name, 1, type),
      relativePath: name,
    });

    expect(result.isMd).toBe(false);
    expect(result.virtualFile.isTypeUnsupported).toBe(true);
  });

  it.each([
    ['readme.md', MAX_SINGLE_FILE_SIZE],
    ['memo.txt', MAX_SINGLE_FILE_SIZE],
    ['icon.svg', MAX_SINGLE_FILE_SIZE],
    ['motion.gif', MAX_SINGLE_FILE_SIZE],
    ['photo.png', MAX_RAW_IMAGE_FILE_SIZE],
    ['photo.jpg', MAX_RAW_IMAGE_FILE_SIZE],
    ['photo.webp', MAX_RAW_IMAGE_FILE_SIZE],
  ])('%j は %i バイトまで受け付け、超えると超過にする。', (name, limit) => {
    const isExceeded = (size: number) =>
      toVirtualFile({ file: fileOf(name, size), relativePath: name })
        .virtualFile.isSizeExceeded;

    expect(isExceeded(limit)).toBe(false);
    expect(isExceeded(limit + 1)).toBe(true);
  });

  it.each([
    ['image/gif', MAX_SINGLE_FILE_SIZE],
    ['image/svg+xml', MAX_SINGLE_FILE_SIZE],
    ['image/png', MAX_RAW_IMAGE_FILE_SIZE],
  ])(
    '拡張子が無くても、MIME タイプ %j から上限を %i バイトにする。',
    (type, limit) => {
      const isExceeded = (size: number) =>
        toVirtualFile({
          file: fileOf('pasted', size, type),
          relativePath: 'pasted',
        }).virtualFile.isSizeExceeded;

      expect(isExceeded(limit)).toBe(false);
      expect(isExceeded(limit + 1)).toBe(true);
    },
  );
});

describe('合計サイズの付与(`withTotalSize`)', () => {
  it('本文、本文にしていない Markdown、添付のサイズを合計する。', () => {
    const files = {
      markdownFile: virtualFileOf('a.md', 1),
      otherMarkdownFiles: [
        virtualFileOf('b.md', 20),
        virtualFileOf('c.md', 300),
      ],
      assetFiles: new Map([
        ['img/d.png', virtualFileOf('img/d.png', 4000)],
        ['img/e.png', virtualFileOf('img/e.png', 50000)],
      ]),
    };

    expect(withTotalSize(files)).toEqual({ ...files, totalSize: 54321 });
  });

  it('本文が無ければ、ほかのファイルだけを合計する。', () => {
    const result = withTotalSize({
      markdownFile: null,
      otherMarkdownFiles: [],
      assetFiles: new Map([['d.png', virtualFileOf('d.png', 7)]]),
    });

    expect(result.totalSize).toBe(7);
  });

  it('ファイルが無ければ 0。', () => {
    const result = withTotalSize({
      markdownFile: null,
      otherMarkdownFiles: [],
      assetFiles: new Map(),
    });

    expect(result.totalSize).toBe(0);
  });
});

describe('ファイル選択の走査(`scanFilesFromFileList`)', () => {
  /** 配列を `FileList` として渡す。 */
  const fileListOf = (files: File[]) => files as unknown as FileList;

  it('フォルダを選んだ場合は `webkitRelativePath`、無ければファイル名を相対パスにする。', () => {
    const inFolder = fileOf('figure.png');
    Object.defineProperty(inFolder, 'webkitRelativePath', {
      value: 'docs/img/figure.png',
    });
    const single = fileOf('readme.md');
    Object.defineProperty(single, 'webkitRelativePath', { value: '' });

    // `webkitRelativePath` を持たない環境の `File`。
    const bare = fileOf('plain.md');

    const result = scanFilesFromFileList(fileListOf([inFolder, single, bare]));

    expect(result.map((item) => item.relativePath)).toEqual([
      'docs/img/figure.png',
      'readme.md',
      'plain.md',
    ]);
    expect(result[0].file).toBe(inFolder);
    expect(result[1].file).toBe(single);
    expect(result[2].file).toBe(bare);
  });

  it('隠しファイルは除かずに返す。', () => {
    const hidden = fileOf('.DS_Store');
    Object.defineProperty(hidden, 'webkitRelativePath', {
      value: 'docs/.DS_Store',
    });

    const result = scanFilesFromFileList(fileListOf([hidden]));

    expect(result.map((item) => item.relativePath)).toEqual(['docs/.DS_Store']);
  });
});
