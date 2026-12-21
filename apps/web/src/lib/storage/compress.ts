/**
 * クライアントサイド画像圧縮・WebP変換エンジン。
 *
 * ブラウザのハードウェアアクセラレーション (`OffscreenCanvas` / Canvas API) を活用し、
 * R2ストレージ容量の消費を抑制するため、長辺最大1920pxリサイズおよびWebP変換を実施する。
 */

import { resolveFileMimeType } from '@patto-md/shared';
import {
  ImageMetadataError,
  isAnimatedImage,
  stripImageMetadata,
} from './imageMetadata.ts';

/** 画像圧縮オプションの定義。 */
export interface ImageCompressionOptions {
  /** 最大長辺ピクセル数 (既定値: 1920)。 */
  maxDimension?: number;
  /** 出力品質 (0.0〜1.0, 既定値: 0.8)。 */
  quality?: number;
  /** 出力MIMEタイプ (既定値: `'image/webp'`)。 */
  outputFormat?: 'image/webp' | 'image/jpeg';
}

/** 画像圧縮処理結果の定義。 */
export interface CompressedImageResult {
  /**
   * 圧縮後のバイナリ実体 (`Blob` または `File`)。
   *
   * 原本を採用した場合は、メタデータを取り除いた原本の `Blob` になる。
   * 取り除くものが無い場合と、SVG や GIF の場合は、元の `File` をそのまま保持する。
   */
  blob: Blob | File;
  /** 最適化後のファイル名 (例: `"photo.webp"`)。圧縮スキップ時は元のファイル名。 */
  fileName: string;
  /** 最適化後のMIMEタイプ。 */
  mimeType: string;
  /** 最適化後のバイトサイズ。 */
  size: number;
  /** 元のバイトサイズ。 */
  originalSize: number;
  /** 圧縮・リサイズが適用されたかどうかの真偽値。 */
  wasCompressed: boolean;
}

import {
  BYTES_PER_MIB,
  MAX_SINGLE_FILE_SIZE,
  MAX_TOTAL_FILE_SIZE,
} from '@patto-md/shared';

/** 規定の最大長辺ピクセル数 (1920px)。 */
export const DEFAULT_MAX_DIMENSION = 1920;

/** 規定のWebP出力品質係数 (0.8)。 */
export const DEFAULT_QUALITY = 0.8;

/** 生画像受け入れの最大許容サイズ (バイト単位、25MB)。 */
export const MAX_RAW_IMAGE_FILE_SIZE = 25 * 1024 * 1024;

/** ドロップ受け入れ時の生ファイル合計安全上限 (バイト単位、100MB)。 */
export const MAX_RAW_TOTAL_FILE_SIZE = 100 * 1024 * 1024;

/** 画像圧縮後の見込みサイズ比率 (元サイズの20%)。 */
export const COMPRESSION_ESTIMATE_RATIO = 0.2;

/**
 * 画像およびファイルの圧縮後見込みサイズを算出する。
 *
 * 圧縮スキップ対象 (SVGやGIF) およびテキストファイルは原本サイズをそのまま採用する。
 * 圧縮対象画像 (PNGやJPEG等) は長辺1920pxリサイズとWebP品質0.8の適用を想定し、
 * 元サイズの約20% (下限200KB、上限は元サイズ) として見積もる。
 *
 * @param file - サイズ算出対象ファイル情報。
 * @returns 算出された見込みバイトサイズ。
 */
export function estimateCompressedSize(file: {
  size: number;
  name: string;
  type?: string;
}): number {
  if (shouldSkipCompression(file)) {
    return file.size;
  }
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const isImageExt = ['png', 'jpg', 'jpeg', 'webp', 'bmp'].includes(ext);
  const isImageMime = (file.type || '').startsWith('image/');

  if (!isImageExt && !isImageMime) {
    return file.size;
  }

  const estimated = Math.round(file.size * COMPRESSION_ESTIMATE_RATIO);
  return Math.min(file.size, Math.max(200 * 1024, estimated));
}

/**
 * ファイル群の合計サイズが許容上限を超過しているかを判定する。
 *
 * 圧縮見込み合計サイズが上限 (`30MB`) を超過している場合、
 * または生ファイル合計サイズが極端な安全上限 (`100MB`) を超過している場合に `true` を返却する。
 *
 * @param rawTotalBytes - 生ファイルの合計バイトサイズ。
 * @param estimatedTotalBytes - 圧縮見込みを考慮した合計バイトサイズ。
 * @returns 許容上限を超過している場合は `true`、許容範囲内の場合は `false`。
 */
export function isTotalFileSizeExceeded(
  rawTotalBytes: number,
  estimatedTotalBytes: number,
): boolean {
  if (rawTotalBytes > MAX_RAW_TOTAL_FILE_SIZE) {
    return true;
  }
  return estimatedTotalBytes > MAX_TOTAL_FILE_SIZE;
}

/**
 * 圧縮後の画像が、1 ファイルの上限 (`MAX_SINGLE_FILE_SIZE`、10MB) に収まるかを検査する。
 *
 * ドロップ時は、圧縮で小さくなる前提で 25MB までの画像を受け付ける。アニメーション WebP や
 * APNG のように原本を採用した画像は小さくならないため、署名を求める前にこの検査で止める。
 *
 * @param results - `compressImagesConcurrently` の結果。
 * @throws {Error} 上限を超える画像がある場合。最初の 1 件のファイル名と大きさを示す。
 */
export function assertCompressedImagesWithinSingleFileLimit(
  results: readonly CompressedImageResult[],
): void {
  const oversized = results.find(
    (result) => result.size > MAX_SINGLE_FILE_SIZE,
  );
  if (oversized) {
    const sizeInMegabytes = (oversized.size / BYTES_PER_MIB).toFixed(2);
    const limitInMegabytes = MAX_SINGLE_FILE_SIZE / BYTES_PER_MIB;
    throw new Error(
      `画像「${oversized.fileName}」のサイズ(${sizeInMegabytes}MB)が1ファイルの上限(${limitInMegabytes}MB)を超過しています。`,
    );
  }
}

/**
 * ファイルのMIMEタイプを拡張子を含めて安全に推定・解決する。
 *
 * ブラウザやOS環境により `file.type` が空文字となる場合、ファイル拡張子から判定および補完する。
 *
 * @param file - ファイル情報。
 * @param defaultFallback - 判定不能時のフォールバックMIMEタイプ。
 * @returns 解決されたMIMEタイプ。
 */
export function resolveImageMimeType(
  file: { name: string; type?: string },
  defaultFallback = 'image/png',
): string {
  return resolveFileMimeType(file, defaultFallback);
}

/**
 * 画像が不可逆圧縮スキップ対象 (原本維持) であるかを判定する。
 *
 * 以下の形式は原本性を保持するためスキップする：
 * - SVG (`image/svg+xml`, `.svg`): ベクターデータのためラスタライズを防止する。
 * - GIF (`image/gif`, `.gif`): アニメーションフレーム消失を防止する。
 *
 * @param file - 判定対象ファイルまたはファイル情報。
 * @returns スキップすべき場合は `true`、圧縮対象の場合は `false`。
 */
export function shouldSkipCompression(file: {
  name: string;
  type?: string;
}): boolean {
  const normalizedType = (file.type || '').toLowerCase();
  const extension = (file.name.split('.').pop() || '').toLowerCase();

  if (normalizedType === 'image/svg+xml' || extension === 'svg') {
    return true;
  }

  if (normalizedType === 'image/gif' || extension === 'gif') {
    return true;
  }

  return false;
}

/**
 * アスペクト比を維持したリサイズ目標寸法を計算する。
 *
 * 元解像度の幅・高さがいずれも最大長辺以下の場合は拡大 (アップスケール) を行わず、
 * 元寸法をそのまま返却する。
 *
 * @param origWidth - 元の画像幅 (ピクセル)。
 * @param origHeight - 元の画像高さ (ピクセル)。
 * @param maxDimension - 許容する最大長辺ピクセル数 (既定値: 1920)。
 * @returns 算出された目標幅および高さ。
 */
export function calculateTargetDimensions(
  origWidth: number,
  origHeight: number,
  maxDimension = DEFAULT_MAX_DIMENSION,
): { width: number; height: number } {
  if (origWidth <= 0 || origHeight <= 0) {
    return { width: Math.max(1, origWidth), height: Math.max(1, origHeight) };
  }

  if (origWidth <= maxDimension && origHeight <= maxDimension) {
    return { width: origWidth, height: origHeight };
  }

  const aspectRatio = origWidth / origHeight;

  if (origWidth >= origHeight) {
    const targetWidth = maxDimension;
    const targetHeight = Math.max(1, Math.round(maxDimension / aspectRatio));
    return { width: targetWidth, height: targetHeight };
  } else {
    const targetHeight = maxDimension;
    const targetWidth = Math.max(1, Math.round(maxDimension * aspectRatio));
    return { width: targetWidth, height: targetHeight };
  }
}

/**
 * 圧縮・変換後のファイル名を解決する。
 *
 * 変換先MIMEタイプに応じて拡張子を書き換える。
 * スキップ時や原本維持時は元のファイル名を返却する。
 *
 * @param originalName - 元のファイル名 (例: `"diagram.png"`)。
 * @param targetMimeType - 目標MIMEタイプ。
 * @returns 最適化後のファイル名 (例: `"diagram.webp"`)。
 */
export function getOptimizedFileName(
  originalName: string,
  targetMimeType: string,
): string {
  const lastDotIndex = originalName.lastIndexOf('.');
  const baseName =
    lastDotIndex !== -1 ? originalName.slice(0, lastDotIndex) : originalName;

  switch (targetMimeType) {
    case 'image/webp':
      return `${baseName}.webp`;
    case 'image/jpeg':
      return `${baseName}.jpg`;
    default:
      return originalName;
  }
}

/**
 * 原本のメタデータを取り除いた結果を作る。
 *
 * 取り除くものが無い場合は、元の `File` をそのまま `blob` に入れる。
 *
 * @param file - 原本の画像ファイル。
 * @param sanitizedBytes - `stripImageMetadata` で取り除いた後のバイト列。
 * @param originalBytes - 原本のバイト列。
 * @returns 原本を採用した圧縮処理結果。
 */
function buildOriginalResult(
  file: File,
  sanitizedBytes: Uint8Array<ArrayBuffer>,
  originalBytes: Uint8Array<ArrayBuffer>,
): CompressedImageResult {
  const mimeType = resolveImageMimeType(file);
  const blob =
    sanitizedBytes === originalBytes
      ? file
      : new Blob([sanitizedBytes], { type: mimeType });
  return {
    blob,
    fileName: file.name,
    mimeType,
    size: blob.size,
    originalSize: file.size,
    wasCompressed: false,
  };
}

/**
 * 原本のメタデータを取り除く。取り除けない場合は公開を止めるエラーを投げる。
 *
 * @param file - 原本の画像ファイル。
 * @param bytes - 原本のバイト列。
 * @returns メタデータを取り除いた後のバイト列。
 * @throws {ImageMetadataError} 形式を判別できない、または構造を解析できない場合。
 */
function stripOriginalMetadata(
  file: File,
  bytes: Uint8Array<ArrayBuffer>,
): Uint8Array<ArrayBuffer> {
  try {
    return stripImageMetadata(bytes);
  } catch (err) {
    if (err instanceof ImageMetadataError) {
      throw new ImageMetadataError(
        `画像「${file.name}」の位置情報などのメタデータを除去できないため、アップロードを中止しました。${err.message}`,
      );
    }
    throw err;
  }
}

/**
 * 単一の画像ファイルをWebP形式へ圧縮・リサイズする。
 *
 * 次の一連の処理を実施する：
 * 1. スキップ判定 (SVGやGIFは原本をそのまま維持)。
 * 2. アニメーション判定 (APNG やアニメーション WebP は再エンコードせず原本を採用)。
 * 3. 実行環境判定 (`createImageBitmap` や Canvas API 非対応環境は原本を採用)。
 * 4. `createImageBitmap` によるEXIF自動補正デコード。
 * 5. 長辺1920pxアスペクト比維持リサイズ寸法の計算。
 * 6. `OffscreenCanvas` (未対応時は `HTMLCanvasElement`) での描画。
 * 7. WebP変換 (品質0.8、失敗時はJPEGフォールバック)。
 * 8. サイズ逆転防止ガード (圧縮後サイズが、メタデータを除いた原本以上の場合は原本を採用)。
 *
 * 2 と 3、8、および変換の失敗で原本を採用する場合は、`stripImageMetadata` で EXIF などの
 * メタデータを取り除いた原本を返す。変換に成功していて原本のメタデータを取り除けない場合は、
 * 大きさによらず変換後の画像を採用する。
 *
 * @param file - 圧縮対象画像ファイル。
 * @param options - 圧縮オプション。
 * @returns 圧縮処理結果オブジェクト。
 * @throws {ImageMetadataError} 原本を採用するしかなく、そのメタデータを取り除けない場合。
 */
export async function compressImage(
  file: File,
  options: ImageCompressionOptions = {},
): Promise<CompressedImageResult> {
  const originalSize = file.size;
  const originalName = file.name;
  const originalMime = resolveImageMimeType(file);

  if (shouldSkipCompression(file)) {
    return {
      blob: file,
      fileName: originalName,
      mimeType: originalMime,
      size: originalSize,
      originalSize,
      wasCompressed: false,
    };
  }

  const originalBytes = new Uint8Array(await file.arrayBuffer());

  if (isAnimatedImage(originalBytes)) {
    return buildOriginalResult(
      file,
      stripOriginalMetadata(file, originalBytes),
      originalBytes,
    );
  }

  const hasImageBitmap = typeof globalThis.createImageBitmap === 'function';
  const hasOffscreenCanvas = typeof globalThis.OffscreenCanvas !== 'undefined';
  const hasDocument =
    typeof document !== 'undefined' &&
    typeof document.createElement === 'function';

  if (!hasImageBitmap || (!hasOffscreenCanvas && !hasDocument)) {
    return buildOriginalResult(
      file,
      stripOriginalMetadata(file, originalBytes),
      originalBytes,
    );
  }

  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const quality = options.quality ?? DEFAULT_QUALITY;
  const preferredFormat = options.outputFormat ?? 'image/webp';

  let bitmap: ImageBitmap | null = null;
  let convertedBlob: Blob | null = null;

  try {
    try {
      bitmap = await globalThis.createImageBitmap(file, {
        imageOrientation: 'from-image',
      });
    } catch {
      bitmap = await globalThis.createImageBitmap(file);
    }

    const { width: targetWidth, height: targetHeight } =
      calculateTargetDimensions(bitmap.width, bitmap.height, maxDimension);

    if (hasOffscreenCanvas) {
      const offscreen = new globalThis.OffscreenCanvas(
        targetWidth,
        targetHeight,
      );
      const ctx = offscreen.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2Dコンテキストの取得に失敗しました。');
      }

      ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

      try {
        convertedBlob = await offscreen.convertToBlob({
          type: preferredFormat,
          quality,
        });
      } catch {
        convertedBlob = null;
      }

      if (!convertedBlob || convertedBlob.type !== preferredFormat) {
        convertedBlob = await offscreen.convertToBlob({
          type: 'image/jpeg',
          quality,
        });
      }
    } else if (hasDocument) {
      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2Dコンテキストの取得に失敗しました。');
      }

      ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);

      convertedBlob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(
          (blob) => {
            if (blob && blob.type === preferredFormat) {
              resolve(blob);
            } else {
              canvas.toBlob(
                (fallbackBlob) => resolve(fallbackBlob),
                'image/jpeg',
                quality,
              );
            }
          },
          preferredFormat,
          quality,
        );
      });
    }

    if (!convertedBlob) {
      throw new Error('画像Blobの生成に失敗しました。');
    }
  } catch (err) {
    console.warn('画像圧縮処理に失敗したため原本を採用。', err);
    convertedBlob = null;
  } finally {
    if (bitmap) {
      bitmap.close();
    }
  }

  if (!convertedBlob) {
    return buildOriginalResult(
      file,
      stripOriginalMetadata(file, originalBytes),
      originalBytes,
    );
  }

  let sanitizedBytes: Uint8Array<ArrayBuffer> | null = null;
  try {
    sanitizedBytes = stripImageMetadata(originalBytes);
  } catch (err) {
    if (!(err instanceof ImageMetadataError)) {
      throw err;
    }
    console.warn(
      '原本のメタデータを除去できないため、変換後の画像を採用。',
      err,
    );
  }

  if (sanitizedBytes && convertedBlob.size >= sanitizedBytes.length) {
    return buildOriginalResult(file, sanitizedBytes, originalBytes);
  }

  const finalMime = convertedBlob.type || preferredFormat;
  const finalFileName = getOptimizedFileName(originalName, finalMime);

  return {
    blob: convertedBlob,
    fileName: finalFileName,
    mimeType: finalMime,
    size: convertedBlob.size,
    originalSize,
    wasCompressed: true,
  };
}

/**
 * 複数画像ファイルを並行度を制御して順次または並列に圧縮する。
 *
 * メインスレッドの長時間占有やメモリ急増を防止するため、
 * 同時並行数を制限しながら処理する。
 *
 * @param files - 圧縮対象画像ファイルリスト。
 * @param options - 圧縮オプションおよび並行度制御パラメータ。
 * @returns 各ファイルの圧縮処理結果リスト。
 * @throws {ImageMetadataError} いずれかの画像のメタデータを取り除けない場合。最初の失敗で残りの処理を止める。
 */
export async function compressImagesConcurrently(
  files: File[],
  options: ImageCompressionOptions & {
    concurrency?: number;
    onProgress?: (current: number, total: number) => void;
  } = {},
): Promise<CompressedImageResult[]> {
  const { concurrency = 2, onProgress, ...compressionOptions } = options;
  const total = files.length;
  const results: CompressedImageResult[] = new Array(total);

  if (total === 0) {
    return results;
  }

  let nextIndex = 0;
  let completedCount = 0;
  let hasFailed = false;

  /**
   * キューから次のファイルを取り出して順次圧縮処理を実行するワーカー。
   *
   * いずれかのワーカーが失敗した後は、新しいファイルを取り出さず、処理中のファイルが
   * 終わっても進捗を通知しない。失敗の後に進捗が届くと、呼び出し側のエラー表示が
   * 処理中の表示で上書きされるためである。
   */
  const worker = async () => {
    while (!hasFailed && nextIndex < total) {
      const currentIndex = nextIndex++;
      const file = files[currentIndex];
      let result: CompressedImageResult;
      try {
        result = await compressImage(file, compressionOptions);
      } catch (err) {
        hasFailed = true;
        throw err;
      }
      if (hasFailed) {
        return;
      }
      results[currentIndex] = result;
      completedCount++;
      onProgress?.(completedCount, total);
    }
  };

  const workerCount = Math.min(concurrency, total);
  const workers = Array.from({ length: workerCount }, () => worker());
  await Promise.all(workers);

  return results;
}
