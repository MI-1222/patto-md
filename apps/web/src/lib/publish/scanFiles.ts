/**
 * ドロップやファイル選択で受け取ったファイルの走査と分類。
 * React に依存しない処理をまとめる。
 *
 * @module
 */

import {
  MAX_SINGLE_FILE_SIZE,
  ALLOWED_IMAGE_MIME_TYPES,
} from '@patto-md/shared';
import { shouldSkipCompression, MAX_RAW_IMAGE_FILE_SIZE } from '../storage';
import type { VirtualFile, ParsedFiles } from './types';

/** Markdown とみなす MIME タイプ。 */
const MARKDOWN_MIME_TYPES = ['text/markdown'];

/**
 * ファイルがMarkdown形式であるかを判定する。
 * 拡張子 (`.md`、`.markdown`) か MIME タイプで判定する。`.txt` (`text/plain`) はメモ書きであることが多いため、
 * 本文の候補にしない。
 *
 * @param file - 判定対象ファイル。
 * @returns Markdownファイルの場合はtrue。
 */
function isMarkdownFile(file: File): boolean {
  const extension = file.name.toLowerCase().split('.').pop();
  return (
    extension === 'md' ||
    extension === 'markdown' ||
    MARKDOWN_MIME_TYPES.includes(file.type)
  );
}

/**
 * 仮想ファイルを相対パスの順 (UTF-16 のコード単位の順) に並べるための比較関数。
 *
 * @param a - 比べるファイル。
 * @param b - 比べるファイル。
 * @returns `a` を先にする場合は負の数。
 */
export function compareRelativePaths(a: VirtualFile, b: VirtualFile): number {
  return a.relativePath < b.relativePath
    ? -1
    : a.relativePath > b.relativePath
      ? 1
      : 0;
}

/**
 * 本文にする Markdown を決める順に並べるための比較関数。
 * 浅い階層のファイルを先にし、同じ階層では相対パスの順にする。
 *
 * @param a - 比べる Markdown。
 * @param b - 比べる Markdown。
 * @returns `a` を先にする場合は負の数。
 */
export function compareMarkdownPriority(
  a: VirtualFile,
  b: VirtualFile,
): number {
  const depthDifference =
    a.relativePath.split('/').length - b.relativePath.split('/').length;
  return depthDifference !== 0 ? depthDifference : compareRelativePaths(a, b);
}

/**
 * フォルダから読み込んだ隠しファイル (名前がドットで始まるファイル、例: `.DS_Store`) であるかを判定する。
 * 利用者が直接選んだファイル (相対パスにフォルダを含まないもの) は、名前がドットで始まっても読み込む。
 * フォルダ名は見ない。ドットで始まるフォルダ (例: `.attachments/`) に画像を置く書き方があるためである。
 *
 * @param relativePath - ファイルの相対パス。
 * @returns フォルダの中の隠しファイルの場合は true。
 */
export function isHiddenFile(relativePath: string): boolean {
  const separatorIndex = relativePath.lastIndexOf('/');
  if (separatorIndex === -1) {
    return false;
  }
  return relativePath.slice(separatorIndex + 1).startsWith('.');
}

/**
 * 受け付けたファイルを仮想ファイルにする。形式とサイズの問題は、ファイルごとの印として記録する。
 *
 * @param item - ファイルと相対パス。
 * @returns 仮想ファイルと、Markdown かどうか。
 */
export function toVirtualFile(item: { file: File; relativePath: string }): {
  virtualFile: VirtualFile;
  isMd: boolean;
} {
  const { file, relativePath } = item;
  const isMd = isMarkdownFile(file);
  const isImg = isSupportedImage(file);
  return {
    virtualFile: {
      file,
      relativePath,
      isSizeExceeded: isFileSizeExceeded(file, isMd, isImg),
      isTypeUnsupported: !isMd && !isImg,
    },
    isMd,
  };
}

/**
 * 受け付けたファイル (本文、本文にしていない Markdown、添付) の合計サイズ (バイト) を求める。
 *
 * @param files - 受け付けたファイル (`totalSize` を除く)。
 * @returns 合計サイズ。
 */
function sumFileSizes(files: Omit<ParsedFiles, 'totalSize'>): number {
  let total = files.markdownFile ? files.markdownFile.file.size : 0;
  for (const markdown of files.otherMarkdownFiles) {
    total += markdown.file.size;
  }
  for (const asset of files.assetFiles.values()) {
    total += asset.file.size;
  }
  return total;
}

/**
 * 受け付けたファイルに合計サイズを添える。
 *
 * @param files - 受け付けたファイル (`totalSize` を除く)。
 * @returns 合計サイズを添えたファイル群。
 */
export function withTotalSize(
  files: Omit<ParsedFiles, 'totalSize'>,
): ParsedFiles {
  return { ...files, totalSize: sumFileSizes(files) };
}

/**
 * ファイルが許可された画像形式であるかを判定する。
 *
 * @param file - 判定対象ファイル。
 * @returns 許可された画像ファイルの場合はtrue。
 */
function isSupportedImage(file: File): boolean {
  if (
    ALLOWED_IMAGE_MIME_TYPES.includes(
      file.type as (typeof ALLOWED_IMAGE_MIME_TYPES)[number],
    )
  ) {
    return true;
  }
  const extension = file.name.toLowerCase().split('.').pop();
  const validExtensions = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'];
  return extension ? validExtensions.includes(extension) : false;
}

/**
 * ファイルが単一ファイルの許容サイズを超過しているかを判定する。
 *
 * 圧縮対象の静止画像 (PNGやJPEG等) はクライアント側でWebP変換 (品質0.8、長辺1920px) され、
 * ファイルサイズが大幅に縮小されるため、生ファイルとして25MB (`MAX_RAW_IMAGE_FILE_SIZE`) まで許容する。
 * スキップ対象 (SVGやGIF) およびMarkdownファイルは原本のまま保存されるため、10MB (`MAX_SINGLE_FILE_SIZE`) 制限を維持する。
 *
 * アニメーション WebP と APNG は、中身を読まないと判定できないため、ここでは静止画像と同じく
 * 25MB まで受け付ける。これらは再エンコードせず原本を保存するため、圧縮後に
 * `assertCompressedImagesWithinSingleFileLimit` が 10MB の制限で止める。
 *
 * @param file - 判定対象ファイル。
 * @param isMd - Markdownファイル判定結果。
 * @param isImg - サポート対象画像判定結果。
 * @returns 許容上限を超過している場合は `true`、許容範囲内の場合は `false`。
 */
function isFileSizeExceeded(
  file: File,
  isMd: boolean,
  isImg: boolean,
): boolean {
  if (isMd) {
    return file.size > MAX_SINGLE_FILE_SIZE;
  }
  if (isImg) {
    if (shouldSkipCompression(file)) {
      return file.size > MAX_SINGLE_FILE_SIZE;
    }
    return file.size > MAX_RAW_IMAGE_FILE_SIZE;
  }
  return file.size > MAX_SINGLE_FILE_SIZE;
}

/** WebKit/Blink ファイルシステムエントリの型定義。 */
interface WebkitEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}

interface WebkitFileEntry extends WebkitEntry {
  file: (success: (file: File) => void, error?: (err: unknown) => void) => void;
}

interface WebkitDirectoryReader {
  readEntries: (
    success: (entries: WebkitEntry[]) => void,
    error?: (err: unknown) => void,
  ) => void;
}

interface WebkitDirectoryEntry extends WebkitEntry {
  createReader: () => WebkitDirectoryReader;
}

/**
 * FileSystemEntry を再帰的に走査して VirtualFile リストを抽出する。
 *
 * @param entry - FileSystemEntry または null。
 * @param basePath - 現在の相対パス階層。
 * @returns 仮想ファイルリストのPromise。
 */
async function scanEntry(
  entry: WebkitEntry | null,
  basePath = '',
): Promise<Array<{ file: File; relativePath: string }>> {
  if (!entry) {
    return [];
  }

  if (entry.isFile) {
    const fileEntry = entry as WebkitFileEntry;
    return new Promise((resolve) => {
      fileEntry.file(
        (file: File) => {
          const relativePath = basePath
            ? `${basePath}/${file.name}`
            : file.name;
          resolve([{ file, relativePath }]);
        },
        () => resolve([]),
      );
    });
  }

  if (entry.isDirectory) {
    const dirEntry = entry as WebkitDirectoryEntry;
    const dirReader = dirEntry.createReader();
    const currentPath = basePath ? `${basePath}/${entry.name}` : entry.name;
    const entries: WebkitEntry[] = [];

    const readBatch = (): Promise<WebkitEntry[]> =>
      new Promise((resolve) => {
        dirReader.readEntries(
          (batch: WebkitEntry[]) => {
            if (batch.length === 0) {
              resolve(entries);
            } else {
              entries.push(...batch);
              resolve(readBatch());
            }
          },
          () => resolve(entries),
        );
      });

    const allEntries = await readBatch();
    const nestedFiles = await Promise.all(
      allEntries.map((childEntry) => scanEntry(childEntry, currentPath)),
    );
    return nestedFiles.flat();
  }

  return [];
}

/**
 * `DataTransfer` オブジェクトからファイル群を再帰走査して抽出する。
 *
 * @param dataTransfer - ドロップイベントの `DataTransfer`。
 * @returns 抽出されたファイルリスト。
 */
export async function scanFilesFromDataTransfer(
  dataTransfer: DataTransfer,
): Promise<Array<{ file: File; relativePath: string }>> {
  const items = dataTransfer.items;
  if (items && items.length > 0) {
    const scanPromises: Promise<Array<{ file: File; relativePath: string }>>[] =
      [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const entry =
        typeof item.webkitGetAsEntry === 'function'
          ? (item.webkitGetAsEntry() as unknown as WebkitEntry)
          : null;

      if (entry) {
        scanPromises.push(scanEntry(entry));
      } else {
        const file = item.getAsFile();
        if (file) {
          scanPromises.push(
            Promise.resolve([{ file, relativePath: file.name }]),
          );
        }
      }
    }

    const results = await Promise.all(scanPromises);
    return results.flat();
  }

  // `items` が利用できない場合のフォールバック。
  return Array.from(dataTransfer.files).map((file) => ({
    file,
    relativePath: file.name,
  }));
}

/**
 * `FileList` オブジェクトからファイル群を抽出する。
 *
 * @param files - `HTMLInputElement` の `FileList`。
 * @returns 抽出されたファイルリスト。
 */
export function scanFilesFromFileList(
  files: FileList,
): Array<{ file: File; relativePath: string }> {
  return Array.from(files).map((file) => {
    const relativePath = file.webkitRelativePath || file.name;
    return { file, relativePath };
  });
}
