import { useEffect, useRef, useState, useCallback } from 'react';
import {
  compareMarkdownPriority,
  isHiddenFile,
  scanFilesFromDataTransfer,
  scanFilesFromFileList,
  toVirtualFile,
  withTotalSize,
} from '../../../lib/publish/scanFiles';
import type { VirtualFile, ParsedFiles } from '../../../lib/publish/types';

/**
 * D&Dおよびファイル選択のイベント処理と状態管理を行うカスタムフック。
 *
 * @returns ドロップゾーン操作用ハンドラーおよび分類済みファイル群。
 */
export function useFileDrop() {
  /**
   * ドロップゾーンの上にドラッグしているか。強調の表示だけに使う。
   * ファイルを読み込んだかは `parsedFiles` が表し、ドラッグでは変わらない。
   */
  const [isDragOver, setIsDragOver] = useState(false);
  const [parsedFiles, setParsedFiles] = useState<ParsedFiles>({
    markdownFile: null,
    otherMarkdownFiles: [],
    assetFiles: new Map(),
    totalSize: 0,
  });

  const dragCounterRef = useRef<number>(0);

  /** ドラッグ中の表示を終え、侵入の回数を数え直す。 */
  const endDrag = useCallback(() => {
    dragCounterRef.current = 0;
    setIsDragOver(false);
  }, []);

  /**
   * 抽出された生ファイル群をパース・新規分類する。
   * 隠しファイルは読み込まない。形式やサイズに問題があるファイルも一覧に残し、
   * 公開を止めるかは照合の後に `assessPublishFiles` で判定する。
   * Markdown が複数ある場合は、浅い階層のもの (同じ階層では相対パスの順で先のもの) を本文にし、
   * ほかは本文の候補として残す。
   * 同じ相対パスのファイルは、ファイルの追加と同じく、後のものに置き換える。
   */
  const processRawFiles = useCallback(
    (rawFiles: Array<{ file: File; relativePath: string }>) => {
      // 読み込むファイルが無い場合も、ドラッグ中の表示を戻す。
      endDrag();

      const visibleFiles = rawFiles.filter(
        (item) => !isHiddenFile(item.relativePath),
      );
      if (visibleFiles.length === 0) {
        return;
      }

      const markdownByPath = new Map<string, VirtualFile>();
      const assetMap = new Map<string, VirtualFile>();

      for (const item of visibleFiles) {
        const { virtualFile, isMd } = toVirtualFile(item);
        if (isMd) {
          markdownByPath.set(item.relativePath, virtualFile);
        } else {
          assetMap.set(item.relativePath, virtualFile);
        }
      }

      const [primaryMarkdown = null, ...otherMarkdownFiles] = Array.from(
        markdownByPath.values(),
      ).sort(compareMarkdownPriority);
      setParsedFiles(
        withTotalSize({
          markdownFile: primaryMarkdown,
          otherMarkdownFiles,
          assetFiles: assetMap,
        }),
      );
    },
    [endDrag],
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
      setIsDragOver(true);
    }
  }, []);

  /** ドロップゾーンからのドラッグ退出ハンドラー。 */
  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDragOver(false);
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
      // 走査を待つ間に次のドラッグが始まっても、侵入の回数がずれないようにする。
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
      endDrag();

      const files = await scanFilesFromDataTransfer(e.dataTransfer);
      appendRawFiles(files);
    },
    [appendRawFiles, endDrag],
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
  }, []);

  return {
    /** ドロップゾーンの上にドラッグしているか。強調の表示だけに使う。 */
    isDragOver,
    /** 受け付けたファイルを、本文、本文の候補、添付に分けたもの。 */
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
