/**
 * 公開と更新のパイプラインが共有する工程。
 */
import type { UploadSignFileItem } from '@patto-md/shared';
import { getBasename, type ResolvedAsset } from '../../markdown/reconcile';
import {
  assertCompressedImagesWithinSingleFileLimit,
  compressImagesConcurrently,
  type CompressedImageResult,
} from '../../storage';
import { resolveFileMimeType } from './fileMimeType';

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

/**
 * 添付ごとの、署名の要求を組み立てる。
 *
 * 圧縮した画像は圧縮後のファイル名、大きさ、MIME タイプを、圧縮しなかった画像は原本のものを申告する。
 *
 * @param assets - アップロードする画像。
 * @param compressedAssetMap - 相対パスから圧縮結果を引く表。
 * @returns `assets` と同じ順の、署名の要求。
 */
export function buildAssetSignItems(
  assets: readonly ResolvedAsset[],
  compressedAssetMap: ReadonlyMap<string, CompressedImageResult>,
): UploadSignFileItem[] {
  return assets.map((asset) => {
    const compressed = compressedAssetMap.get(asset.relativePath);
    const fallbackName =
      getBasename(asset.relativePath) || asset.file.name || 'image';
    const fileName = compressed ? compressed.fileName : fallbackName;
    const fileSize = compressed ? compressed.size : asset.file.size;
    const mimeType = (
      compressed?.wasCompressed
        ? compressed.mimeType
        : resolveFileMimeType(asset.file)
    ) as UploadSignFileItem['type'];

    return {
      name: fileName,
      size: fileSize,
      type: mimeType,
    };
  });
}
