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
  /** 今の本文の読み込みか解析に失敗したかどうか。 */
  hasParseFailed: boolean;
  /** 今の本文が空かどうか。署名の API は、大きさが 0 の本文を受け付けない。 */
  hasEmptyContent: boolean;
  /** 本文が空でなく、すべての参照画像が過不足なく解決されたかどうかの真偽値。 */
  isReadyToPublish: boolean;
}

/** 照合に使った入力。 */
interface ReconcileSource {
  markdownFile: ParsedFiles['markdownFile'];
  assetFiles: ParsedFiles['assetFiles'];
  selections: ReadonlyMap<string, string> | undefined;
}

/** 照合の結果一式。 */
interface ReconcileResult {
  parseResult: MarkdownParseResult;
  markdownContent: string;
  reconciliation: ReconciliationResult;
  previewUrlMap: Map<string, string>;
  previewMarkdown: string;
}

/** 照合を終えた入力と、その結果。読み込みや解析に失敗した場合の結果は `null`。 */
interface ReconcileOutcome {
  source: ReconcileSource;
  result: ReconcileResult | null;
}

/** 結果が無い間に返す、空の対応表。 */
const EMPTY_URL_MAP = new Map<string, string>();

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

  /** 最後に終えた照合。本文が無いときと、まだ 1 度も終えていないときは `null`。 */
  const [outcome, setOutcome] = useState<ReconcileOutcome | null>(null);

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

    /** 解析と照合の結果が参照していた、発行済みの全Blob URLを解放する。 */
    const releaseUrls = () => {
      for (const url of activeBlobUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
      activeBlobUrlsRef.current.clear();
      fileToUrlCacheRef.current.clear();
    };

    if (!markdownFile) {
      setOutcome(null);
      releaseUrls();
      return;
    }

    const source: ReconcileSource = { markdownFile, assetFiles, selections };

    const runReconciliation = async () => {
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
        if (parsed.isParseFailed) {
          throw new Error('本文の解析に失敗。');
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

        setOutcome({
          source,
          result: {
            parseResult: parsed,
            markdownContent: text,
            reconciliation: recon,
            previewUrlMap: nextUrlMap,
            previewMarkdown: replacedMd,
          },
        });
      } catch (_err) {
        // 読み込みやパースの失敗。前の本文の結果を残さない。
        if (!isCancelled) {
          setOutcome({ source, result: null });
          releaseUrls();
        }
      }
    };

    runReconciliation();

    return () => {
      isCancelled = true;
    };
  }, [markdownFile, assetFiles, selections]);

  const result = outcome?.result ?? null;
  const reconciliation = result?.reconciliation ?? null;

  /**
   * 今の本文、添付、選択の照合を終えていないかどうか。
   * 入力が変わってから結果が出るまでの間は、前の結果を返しつつ解決中とする。
   */
  const isResolving =
    markdownFile !== null &&
    (outcome === null ||
      outcome.source.markdownFile !== markdownFile ||
      outcome.source.assetFiles !== assetFiles ||
      outcome.source.selections !== selections);

  const hasParseFailed =
    markdownFile !== null && !isResolving && outcome?.result === null;
  // 読み込んだ本文で判定する。BOM だけのファイルは、読み込むと空になる。
  // 添付の追加などで照合をやり直す間も、同じ本文の判定は保つ。
  const hasEmptyContent =
    markdownFile !== null &&
    outcome?.source.markdownFile === markdownFile &&
    result?.markdownContent === '';

  const isReadyToPublish =
    !isResolving &&
    !hasEmptyContent &&
    markdownFile !== null &&
    reconciliation !== null &&
    !assessPublishFiles(parsedFiles, reconciliation).hasBlockingIssues &&
    reconciliation.isComplete;

  return {
    parseResult: result?.parseResult ?? null,
    markdownContent: result?.markdownContent ?? '',
    reconciliation,
    previewUrlMap: result?.previewUrlMap ?? EMPTY_URL_MAP,
    previewMarkdown: result?.previewMarkdown ?? '',
    isResolving,
    hasParseFailed,
    hasEmptyContent,
    isReadyToPublish,
  };
}
