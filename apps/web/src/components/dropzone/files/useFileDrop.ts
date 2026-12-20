import { useEffect, useRef, useState, useCallback } from 'react';
import {
  MAX_SINGLE_FILE_SIZE,
  ALLOWED_IMAGE_MIME_TYPES,
} from '@patto-md/shared';
import {
  shouldSkipCompression,
  MAX_RAW_IMAGE_FILE_SIZE,
} from '../../../lib/storage';
import type { DropZoneStatus } from '../types';
import type { VirtualFile, ParsedFiles } from '../../../lib/publish/types';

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
function compareMarkdownPriority(a: VirtualFile, b: VirtualFile): number {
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
function isHiddenFile(relativePath: string): boolean {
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
function toVirtualFile(item: { file: File; relativePath: string }): {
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
function withTotalSize(files: Omit<ParsedFiles, 'totalSize'>): ParsedFiles {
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

/**
 * D&Dおよびファイル選択のイベント処理と状態管理を行うカスタムフック。
 *
 * @returns ドロップゾーン操作用ハンドラーおよび分類済みファイル群。
 */
export function useFileDrop() {
  const [status, setStatus] = useState<DropZoneStatus>('idle');
  const [parsedFiles, setParsedFiles] = useState<ParsedFiles>({
    markdownFile: null,
    otherMarkdownFiles: [],
    assetFiles: new Map(),
    totalSize: 0,
  });

  const dragCounterRef = useRef<number>(0);

  /**
   * 抽出された生ファイル群をパース・新規分類する。
   * 隠しファイルは読み込まない。形式やサイズに問題があるファイルも一覧に残し、
   * 公開を止めるかは照合の後に `assessPublishFiles` で判定する。
   * Markdown が複数ある場合は、浅い階層のもの (同じ階層では相対パスの順で先のもの) を本文にし、
   * ほかは本文の候補として残す。
   */
  const processRawFiles = useCallback(
    (rawFiles: Array<{ file: File; relativePath: string }>) => {
      const visibleFiles = rawFiles.filter(
        (item) => !isHiddenFile(item.relativePath),
      );
      if (visibleFiles.length === 0) {
        // 読み込むファイルが無い場合も、ドラッグ中の表示を戻す。
        setStatus((prev) => (prev === 'dragover' ? 'idle' : prev));
        return;
      }

      const markdownFiles: VirtualFile[] = [];
      const assetMap = new Map<string, VirtualFile>();

      for (const item of visibleFiles) {
        const { virtualFile, isMd } = toVirtualFile(item);
        if (isMd) {
          markdownFiles.push(virtualFile);
        } else {
          assetMap.set(item.relativePath, virtualFile);
        }
      }

      const [primaryMarkdown = null, ...otherMarkdownFiles] =
        markdownFiles.sort(compareMarkdownPriority);
      setParsedFiles(
        withTotalSize({
          markdownFile: primaryMarkdown,
          otherMarkdownFiles,
          assetFiles: assetMap,
        }),
      );

      setStatus('ready');
    },
    [],
  );

  /**
   * 既存のファイルを保持したまま、追加ドロップされたファイル群をマージする。
   * 追加した Markdown は本文の候補に加え、本文は変えない。本文が無い場合は、`processRawFiles` と同じ順で本文を決める。
   * 既にある Markdown と同じ相対パスの Markdown は、足したファイルで置き換える (本文も置き換える)。
   *
   * @param additionalRawFiles - 追加された生ファイル一覧。
   */
  const appendRawFiles = useCallback(
    (additionalRawFiles: Array<{ file: File; relativePath: string }>) => {
      const visibleFiles = additionalRawFiles.filter(
        (item) => !isHiddenFile(item.relativePath),
      );
      if (visibleFiles.length === 0) {
        return;
      }

      setParsedFiles((prev) => {
        let primaryMarkdown = prev.markdownFile;
        const markdownByPath = new Map(
          prev.otherMarkdownFiles.map((markdown) => [
            markdown.relativePath,
            markdown,
          ]),
        );
        const nextAssetMap = new Map(prev.assetFiles);

        for (const item of visibleFiles) {
          const { virtualFile, isMd } = toVirtualFile(item);
          if (!isMd) {
            nextAssetMap.set(item.relativePath, virtualFile);
          } else if (item.relativePath === primaryMarkdown?.relativePath) {
            primaryMarkdown = virtualFile;
          } else {
            markdownByPath.set(item.relativePath, virtualFile);
          }
        }

        const candidates = Array.from(markdownByPath.values());
        if (primaryMarkdown) {
          return withTotalSize({
            markdownFile: primaryMarkdown,
            otherMarkdownFiles: candidates,
            assetFiles: nextAssetMap,
          });
        }
        const [firstMarkdown = null, ...otherMarkdownFiles] = candidates.sort(
          compareMarkdownPriority,
        );
        return withTotalSize({
          markdownFile: firstMarkdown,
          otherMarkdownFiles,
          assetFiles: nextAssetMap,
        });
      });

      setStatus('ready');
    },
    [],
  );

  /**
   * 添付のファイルを、受け付けたファイルから外す。本文のファイルは外さない。
   *
   * @param relativePath - 外す添付の相対パス。
   */
  const removeAssetFile = useCallback((relativePath: string) => {
    setParsedFiles((prev) => {
      if (!prev.assetFiles.has(relativePath)) {
        return prev;
      }
      const nextAssetMap = new Map(prev.assetFiles);
      nextAssetMap.delete(relativePath);
      return withTotalSize({
        markdownFile: prev.markdownFile,
        otherMarkdownFiles: prev.otherMarkdownFiles,
        assetFiles: nextAssetMap,
      });
    });
  }, []);

  /**
   * 本文にする Markdown を、本文の候補から選び直す。それまでの本文は候補に戻す。
   *
   * @param relativePath - 本文にする Markdown の相対パス。候補に無い場合は何もしない。
   */
  const selectMarkdownFile = useCallback((relativePath: string) => {
    setParsedFiles((prev) => {
      const selected = prev.otherMarkdownFiles.find(
        (markdown) => markdown.relativePath === relativePath,
      );
      if (!selected) {
        return prev;
      }
      return {
        ...prev,
        markdownFile: selected,
        otherMarkdownFiles: [
          ...prev.otherMarkdownFiles.filter(
            (markdown) => markdown !== selected,
          ),
          ...(prev.markdownFile ? [prev.markdownFile] : []),
        ],
      };
    });
  }, []);

  /** ウィンドウ全体での誤ドロップによるページ離脱を防止する。 */
  useEffect(() => {
    const handleGlobalDragOver = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const handleGlobalDrop = (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };

    window.addEventListener('dragover', handleGlobalDragOver, false);
    window.addEventListener('drop', handleGlobalDrop, false);

    return () => {
      window.removeEventListener('dragover', handleGlobalDragOver, false);
      window.removeEventListener('drop', handleGlobalDrop, false);
    };
  }, []);

  /** ドロップゾーンへのドラッグ侵入ハンドラー。 */
  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (dragCounterRef.current === 1) {
      setStatus('dragover');
    }
  }, []);

  /** ドロップゾーンからのドラッグ退出ハンドラー。 */
  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setStatus((prev) => (prev === 'dragover' ? 'idle' : prev));
    }
  }, []);

  /** ドロップゾーン上でのドラッグオーバーハンドラー。 */
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  }, []);

  /** ドロップゾーンへのドロップハンドラー。 */
  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounterRef.current = 0;

      const files = await scanFilesFromDataTransfer(e.dataTransfer);
      processRawFiles(files);
    },
    [processRawFiles],
  );

  /** 通常のファイル選択インプットからの変更ハンドラー。 */
  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) {
        return;
      }

      const fileList = scanFilesFromFileList(files);
      processRawFiles(fileList);
      e.target.value = '';
    },
    [processRawFiles],
  );

  /** 追加入力ドロップハンドラー。 */
  const handleAppendDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const files = await scanFilesFromDataTransfer(e.dataTransfer);
      appendRawFiles(files);
    },
    [appendRawFiles],
  );

  /** 追加入力ファイル選択ハンドラー。 */
  const handleAppendFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) {
        return;
      }

      const fileList = scanFilesFromFileList(files);
      appendRawFiles(fileList);
      e.target.value = '';
    },
    [appendRawFiles],
  );

  /** 選択状態をリセットする。 */
  const resetFiles = useCallback(() => {
    setParsedFiles({
      markdownFile: null,
      otherMarkdownFiles: [],
      assetFiles: new Map(),
      totalSize: 0,
    });
    setStatus('idle');
  }, []);

  return {
    status,
    parsedFiles,
    handleDragEnter,
    handleDragLeave,
    handleDragOver,
    handleDrop,
    handleFileInputChange,
    handleAppendDrop,
    handleAppendFileInputChange,
    appendRawFiles,
    removeAssetFile,
    selectMarkdownFile,
    resetFiles,
  };
}
