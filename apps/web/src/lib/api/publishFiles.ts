import type { ReconciliationResult, ResolvedAsset } from '../markdown';
import { estimateCompressedSize, isTotalFileSizeExceeded } from '../storage';
import type { ParsedFiles, VirtualFile } from '../../components/dropzone/types';

/**
 * 公開する前の、ファイルごとの扱いと公開を止める問題の判定結果。
 */
export interface PublishFileAssessment {
  /** アップロードする添付 (照合で採用したファイル。同じファイルは 1 つにまとめる)。 */
  uploadAssets: VirtualFile[];
  /**
   * アップロードする添付の照合の結果 (`uploadAssets` と同じ順)。
   * 公開の処理は、この一覧を圧縮、署名、アップロードの対象にする。
   */
  uploadResolvedAssets: ResolvedAsset[];
  /** 本文から参照されないため、公開から除外する添付。 */
  excludedAssets: VirtualFile[];
  /** 本文から参照される、非対応の形式の添付。 */
  unsupportedReferencedAssets: VirtualFile[];
  /** 本文から参照される、1 ファイルのサイズの上限を超える添付。 */
  oversizedReferencedAssets: VirtualFile[];
  /** 本文のファイルが、1 ファイルのサイズの上限を超えるかどうか。 */
  isMarkdownSizeExceeded: boolean;
  /** 本文とアップロードする添付の合計サイズ (バイト、圧縮前)。 */
  uploadTotalSize: number;
  /** 本文とアップロードする添付の合計が、上限を超えるかどうか。 */
  isUploadTotalSizeExceeded: boolean;
  /**
   * 照合の後に、照合で採用した添付が外されたか入れ替えられたかどうか。
   * 照合をやり直すまでは、アップロードするファイルを確定できないため公開を止める。
   */
  isReconciliationStale: boolean;
  /** 公開を止める問題があるかどうか。 */
  hasBlockingIssues: boolean;
}

/**
 * 受け付けたファイルと照合の結果から、アップロードするファイル、除外するファイル、公開を止める問題を求める。
 *
 * 本文から参照されない添付は、形式やサイズに問題があってもアップロードしないため、公開を止めない。
 * 公開を止めるのは、本文のサイズ超過、参照される添付の非対応の形式とサイズ超過、
 * アップロードする分の合計サイズの超過と、照合の後に採用した添付が外されたか入れ替えられた場合である。合計は圧縮の見込みで判定する (`isTotalFileSizeExceeded`)。
 * 照合が済んでいない間 (`reconciliation` が `null`) は、添付をどちらにも数えない。
 *
 * @param parsedFiles - 受け付けたファイル。
 * @param reconciliation - 照合の結果。照合中や失敗した場合は `null`。
 * @returns 判定結果。
 */
export function assessPublishFiles(
  parsedFiles: ParsedFiles,
  reconciliation: ReconciliationResult | null,
): PublishFileAssessment {
  const { markdownFile, assetFiles } = parsedFiles;

  const uploadAssets: VirtualFile[] = [];
  const uploadResolvedAssets: ResolvedAsset[] = [];
  const seenRelativePaths = new Set<string>();
  let isReconciliationStale = false;
  for (const resolved of reconciliation?.resolved.values() ?? []) {
    if (seenRelativePaths.has(resolved.relativePath)) {
      continue;
    }
    seenRelativePaths.add(resolved.relativePath);
    const asset = assetFiles.get(resolved.relativePath);
    if (!asset || asset.file !== resolved.file) {
      isReconciliationStale = true;
      continue;
    }
    uploadAssets.push(asset);
    uploadResolvedAssets.push(resolved);
  }

  const excludedAssets = reconciliation
    ? Array.from(assetFiles.values()).filter(
        (asset) => !seenRelativePaths.has(asset.relativePath),
      )
    : [];

  const unsupportedReferencedAssets = uploadAssets.filter(
    (asset) => asset.isTypeUnsupported,
  );
  const oversizedReferencedAssets = uploadAssets.filter(
    (asset) => asset.isSizeExceeded,
  );
  const isMarkdownSizeExceeded = markdownFile?.isSizeExceeded ?? false;

  const uploadFiles = [
    ...(markdownFile ? [markdownFile.file] : []),
    ...uploadAssets.map((asset) => asset.file),
  ];
  const uploadTotalSize = uploadFiles.reduce((sum, file) => sum + file.size, 0);
  const estimatedTotalSize = uploadFiles.reduce(
    (sum, file) => sum + estimateCompressedSize(file),
    0,
  );
  const isUploadTotalSizeExceeded = isTotalFileSizeExceeded(
    uploadTotalSize,
    estimatedTotalSize,
  );

  return {
    uploadAssets,
    uploadResolvedAssets,
    excludedAssets,
    unsupportedReferencedAssets,
    oversizedReferencedAssets,
    isMarkdownSizeExceeded,
    uploadTotalSize,
    isUploadTotalSizeExceeded,
    isReconciliationStale,
    hasBlockingIssues:
      isReconciliationStale ||
      isMarkdownSizeExceeded ||
      unsupportedReferencedAssets.length > 0 ||
      oversizedReferencedAssets.length > 0 ||
      isUploadTotalSizeExceeded,
  };
}
