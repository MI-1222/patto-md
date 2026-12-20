import { useState, useEffect, useRef } from 'react';
import type { ParsedFiles } from '../../../lib/publish/types';
import {
  parseMarkdown,
  replaceMarkdownImageUrls,
  type MarkdownParseResult,
} from '@patto-md/shared/markdown';
import {
  reconcileAssets,
  type ReconciliationResult,
} from '../../../lib/markdown/reconcile';
import { assessPublishFiles } from '../../../lib/api/pipeline/publishFiles';

/**
 * Markdown解析および仮想ファイルマップ突合の統合フック戻り値の型定義。
 */
export interface UseMarkdownReconcileReturn {
  /** Markdown解析結果(未解析またはパース失敗時は `null`)。 */
  parseResult: MarkdownParseResult | null;
  /** 原本Markdownテキスト文字列。 */
  markdownContent: string;
  /** 突合判定結果(未実行時は `null`)。 */
  reconciliation: ReconciliationResult | null;
  /** `cleanPath` から `blob: URL` へのマッピングテーブル。 */
  previewUrlMap: Map<string, string>;
  /** プレビュー用URLが注入されたMarkdown文字列。 */
  previewMarkdown: string;
  /**
   * パースおよび突合処理中かどうかの真偽値。
   * 本文、添付、選択が変わってから、それらの照合の結果が出るまでの間は、前の結果を返しつつ真を返す。
   */
  isResolving: boolean;
  /** すべての参照画像が過不足なく解決されたかどうかの真偽値。 */
  isReadyToPublish: boolean;
}

/**
 * ドロップされたMarkdownファイルとアセットファイル群を自動突合し、
 * プレビュー用URLのライフサイクルを安全に管理するカスタムフック。
 *
 * @param parsedFiles - 分類済みファイル群(Markdownおよび添付アセット)。
 * @param selections - 利用者が候補から選んだファイルの表 (キー: `cleanPath`、値: `relativePath`)。
 *   同じ内容の表を描画のたびに作り直すと照合をやり直すため、状態として保持した表を渡す。
 * @returns 突合状態およびプレビュー用データ。
 */
export function useMarkdownReconcile(
  parsedFiles: ParsedFiles,
  selections?: ReadonlyMap<string, string>,
): UseMarkdownReconcileReturn {
  const { markdownFile, assetFiles } = parsedFiles;

  const [parseResult, setParseResult] = useState<MarkdownParseResult | null>(
    null,
  );
  const [markdownContent, setMarkdownContent] = useState<string>('');
  const [reconciliation, setReconciliation] =
    useState<ReconciliationResult | null>(null);
  const [previewUrlMap, setPreviewUrlMap] = useState<Map<string, string>>(
    new Map(),
  );
  const [previewMarkdown, setPreviewMarkdown] = useState<string>('');
  const [isResolving, setIsResolving] = useState<boolean>(false);
  /**
   * 今の結果 (または照合の失敗) を求めた元の本文、添付、選択。
   * effect の中で解決中の状態にするまでの間も、元が今の入力と違えば解決中として扱う。
   */
  const [resultSource, setResultSource] = useState<{
    markdownFile: ParsedFiles['markdownFile'];
    assetFiles: ParsedFiles['assetFiles'];
    selections: ReadonlyMap<string, string> | undefined;
  } | null>(null);

  // 発行済みのBlob URLを追跡・解放するためのRef。
  const activeBlobUrlsRef = useRef<Set<string>>(new Set());
  // `File` オブジェクトから発行済みBlob URLへのキャッシュRef(チラつき防止と再利用)。
  const fileToUrlCacheRef = useRef<Map<File, string>>(new Map());

  // コンポーネントアンマウント時に全Blob URLを確実に解放する。
  useEffect(() => {
    return () => {
      for (const url of activeBlobUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      activeBlobUrlsRef.current.clear();
      fileToUrlCacheRef.current.clear();
    };
  }, []);

  // Markdownファイルまたは添付アセットが変化した際に突合処理を実行する。
  useEffect(() => {
    let isCancelled = false;

    /** 解析と照合の結果を消し、発行済みの全Blob URLを解放する。 */
    const clearResults = () => {
      setParseResult(null);
      setMarkdownContent('');
      setReconciliation(null);
      setPreviewUrlMap(new Map());
      setPreviewMarkdown('');

      for (const url of activeBlobUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      activeBlobUrlsRef.current.clear();
      fileToUrlCacheRef.current.clear();
    };

    if (!markdownFile) {
      clearResults();
      // 解決中に本文が無くなった場合も、解決中の表示を戻す。
      setIsResolving(false);
      return;
    }

    const runReconciliation = async () => {
      setIsResolving(true);
      try {
        const text = await markdownFile.file.text();
        if (isCancelled) {
          return;
        }

        const parsed = await parseMarkdown(text, {
          basePath: markdownFile.relativePath,
          fallbackTitle: markdownFile.file.name.replace(/\.[^/.]+$/, ''),
        });
        if (isCancelled) {
          return;
        }

        // 仮想ファイルマップとの突合処理。
        const recon = reconcileAssets(parsed.imageRefs, assetFiles, {
          selections,
        });
        if (isCancelled) {
          return;
        }

        // 一時Object URLの生成と差分更新(既存キャッシュを再利用してチラつきを防止)。
        const nextUrlMap = new Map<string, string>();
        const nextActiveUrls = new Set<string>();

        for (const [cleanPath, resolvedAsset] of recon.resolved.entries()) {
          let blobUrl = fileToUrlCacheRef.current.get(resolvedAsset.file);
          if (!blobUrl) {
            blobUrl = URL.createObjectURL(resolvedAsset.file);
            fileToUrlCacheRef.current.set(resolvedAsset.file, blobUrl);
          }
          nextUrlMap.set(cleanPath, blobUrl);
          nextActiveUrls.add(blobUrl);
        }

        // 不要になった古いBlob URLを解放し、キャッシュからも除外する。
        for (const oldUrl of activeBlobUrlsRef.current) {
          if (!nextActiveUrls.has(oldUrl)) {
            URL.revokeObjectURL(oldUrl);
            for (const [
              file,
              cachedUrl,
            ] of fileToUrlCacheRef.current.entries()) {
              if (cachedUrl === oldUrl) {
                fileToUrlCacheRef.current.delete(file);
                break;
              }
            }
          }
        }
        activeBlobUrlsRef.current = nextActiveUrls;

        // プレビュー用置換Markdownテキストの生成。
        const replacedMd = replaceMarkdownImageUrls(
          text,
          parsed.imageRefs,
          nextUrlMap,
        );

        setMarkdownContent(text);
        setParseResult(parsed);
        setReconciliation(recon);
        setPreviewUrlMap(nextUrlMap);
        setPreviewMarkdown(replacedMd);
        setResultSource({ markdownFile, assetFiles, selections });
      } catch (_err) {
        // 読み込みやパースの失敗。前の本文の結果を残さない。
        if (!isCancelled) {
          clearResults();
          setResultSource({ markdownFile, assetFiles, selections });
        }
      } finally {
        if (!isCancelled) {
          setIsResolving(false);
        }
      }
    };

    runReconciliation();

    return () => {
      isCancelled = true;
    };
  }, [markdownFile, assetFiles, selections]);

  /** 今の結果が、今の本文、添付、選択から求めたものでないかどうか。 */
  const isResultOutdated =
    markdownFile !== null &&
    (resultSource === null ||
      resultSource.markdownFile !== markdownFile ||
      resultSource.assetFiles !== assetFiles ||
      resultSource.selections !== selections);

  const isReadyToPublish =
    !isResultOutdated &&
    markdownFile !== null &&
    reconciliation !== null &&
    !assessPublishFiles(parsedFiles, reconciliation).hasBlockingIssues &&
    reconciliation.isComplete;

  return {
    parseResult,
    markdownContent,
    reconciliation,
    previewUrlMap,
    previewMarkdown,
    isResolving: isResolving || isResultOutdated,
    isReadyToPublish,
  };
}
