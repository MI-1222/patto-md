/**
 * 公開と更新のパイプラインが共有する工程。
 */
import type { ResolvedAsset } from '../../markdown/reconcile';
import {
  assertCompressedImagesWithinSingleFileLimit,
  compressImagesConcurrently,
  type CompressedImageResult,
} from '../../storage';

/** パイプラインの進捗情報。 */
export interface PipelineProgressInfo {
  /** 進行ステージ。 */
  stage: 'optimizing' | 'signing' | 'uploading' | 'committing';
  /** 完了件数。 */
  current: number;
  /** 全体件数。 */
  total: number;
  /** ユーザー向けの進捗メッセージ。 */
  message: string;
  /** 進捗割合 (0〜100)。 */
  percent: number;
}

/** 進捗の通知先。 */
export type PipelineProgressHandler = (progress: PipelineProgressInfo) => void;

/**
 * 画像を最適化 (圧縮) し、相対パスから結果を引く表を返す。
 *
 * 画像が無い場合は、通知も圧縮もせず、空の表を返す。
 *
 * @param assets - アップロードする画像 (同じファイルは 1 つにまとめてあること)。
 * @param onProgress - 進捗の通知先。
 * @returns 相対パスから圧縮結果を引く表。
 * @throws {Error} 圧縮に失敗した場合と、圧縮後の画像が 1 ファイルの上限を超える場合。
 */
export async function optimizeAssets(
  assets: readonly ResolvedAsset[],
  onProgress?: PipelineProgressHandler,
): Promise<Map<string, CompressedImageResult>> {
  const compressedAssetMap = new Map<string, CompressedImageResult>();
  const totalAssets = assets.length;
  if (totalAssets === 0) {
    return compressedAssetMap;
  }

  onProgress?.({
    stage: 'optimizing',
    current: 0,
    total: totalAssets,
    message: `画像を最適化中 (0/${totalAssets})...`,
    percent: 5,
  });

  const compressionResults = await compressImagesConcurrently(
    assets.map((asset) => asset.file),
    {
      concurrency: 2,
      onProgress: (current, total) => {
        const percent = 5 + Math.floor((current / total) * 15);
        onProgress?.({
          stage: 'optimizing',
          current,
          total,
          message: `画像を最適化中 (${current}/${total})...`,
          percent,
        });
      },
    },
  );

  assertCompressedImagesWithinSingleFileLimit(compressionResults);

  for (let i = 0; i < totalAssets; i++) {
    compressedAssetMap.set(assets[i].relativePath, compressionResults[i]);
  }
  return compressedAssetMap;
}
