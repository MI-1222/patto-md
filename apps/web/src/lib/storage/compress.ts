/**
 * クライアントサイド画像圧縮・WebP変換エンジン。
 *
 * ブラウザの Canvas API (`OffscreenCanvas`、無い場合は `HTMLCanvasElement`) を使い、
 * R2ストレージ容量の消費を抑制するため、長辺最大1920pxリサイズおよびWebP変換を実施する。
 * 定数、見積り、スキップの判定、寸法とファイル名の決定は、`compressPolicy.ts` に置く。
 *
 * @module
 */

import {
  ImageMetadataError,
  isAnimatedImage,
  stripImageMetadata,
} from './imageMetadata.ts';
import {
  DEFAULT_MAX_DIMENSION,
  DEFAULT_QUALITY,
  calculateTargetDimensions,
  getOptimizedFileName,
  resolveImageMimeType,
  shouldSkipCompression,
  type CompressedImageResult,
  type ImageCompressionOptions,
} from './compressPolicy.ts';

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
