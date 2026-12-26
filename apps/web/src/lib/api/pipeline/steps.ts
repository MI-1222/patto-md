/**
 * 公開と更新のパイプラインが共有する工程。
 *
 * @module
 */
import type {
  DocumentAttachmentCommit,
  DocumentOgpImage,
  ExpirationPreset,
  UploadSignFileItem,
  UploadSignFileResponseItem,
} from '@patto-md/shared';
import {
  getBasename,
  type ImageDestinationRef,
} from '@patto-md/shared/markdown';
import type { ResolvedAsset } from '../../markdown/reconcile';
import {
  assertCompressedImagesWithinSingleFileLimit,
  compressImagesConcurrently,
  type CompressedImageResult,
} from '../../storage';
import {
  requestUploadSign,
  uploadToR2,
  type UploadSignDocumentAuth,
} from '../client';
import { replaceAssetUrls } from './assetUrls';
import { resolveFileMimeType } from './fileMimeType';
import {
  isOgpImageRejectedError,
  uploadOgpImage,
  type PreparedOgpImage,
} from './ogpImage';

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
 * @throws {ImageMetadataError} 画像のメタデータを取り除けない場合。
 * @throws {Error} 圧縮後の画像が 1 ファイルの上限を超える場合。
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

/** 署名の発行からアップロードまでの設定。 */
export interface SignAndUploadParams {
  /** アップロードする画像 (同じファイルは 1 つにまとめてあること)。 */
  assets: readonly ResolvedAsset[];
  /** 相対パスから圧縮結果を引く表。 */
  compressedAssetMap: ReadonlyMap<string, CompressedImageResult>;
  /** 画像ごとの署名の要求 (`assets` と同じ順)。 */
  assetSignItems: readonly UploadSignFileItem[];
  /** 本文の署名の要求。`type` は、本文をアップロードするときの MIME タイプにも使う。 */
  markdownSignItem: UploadSignFileItem;
  /** 画像の URL を置換する前の本文。 */
  markdownContent: string;
  /** 本文から抽出した画像の参照。 */
  imageRefs: readonly ImageDestinationRef[];
  /** 照合の結果 (キー: `cleanPath`)。 */
  resolved: ReadonlyMap<string, ResolvedAsset>;
  /** 署名の要求で申告する有効期限プリセット。 */
  expiration: ExpirationPreset | undefined;
  /** Cloudflare Turnstile ボット検証トークン。 */
  turnstileToken?: string;
  /** 更新する文書の ID とトークン。公開では指定しない。 */
  documentAuth?: UploadSignDocumentAuth;
  /** 準備した OGP 画像。付けない場合は `null`。 */
  ogpImage: PreparedOgpImage | null;
  /** 接続先 API のベース URL。 */
  baseUrl?: string;
  /** 進捗の通知先。 */
  onProgress?: PipelineProgressHandler;
}

/** 署名の発行からアップロードまでの結果。 */
export interface SignAndUploadResult {
  /** 本文の署名の情報。 */
  markdownSign: UploadSignFileResponseItem;
  /** 画像ごとの署名の情報 (キー: 相対パス)。 */
  assetSignMap: Map<string, UploadSignFileResponseItem>;
  /** 画像の URL を永続のパスへ置換した本文。 */
  replacedMarkdown: string;
  /** アップロードしたファイルの数 (画像と本文)。 */
  totalUploads: number;
  /**
   * OGP 画像のアップロードの結果。確定の要求の直前に `await` する。
   * 送信に失敗した場合と、署名の応答に画像の分が無い場合は `null` で、例外にはならない。
   */
  ogpUpload: Promise<DocumentOgpImage | null>;
}

/**
 * 署名を発行し、本文の画像の URL を置換して、画像と本文を R2 へ並列にアップロードする。
 *
 * OGP 画像の送信は、本体の送信と並行して始め、完了の待ち合わせは呼び出し側へ任せる。
 *
 * @param params - 署名とアップロードの設定。
 * @returns 署名の情報、置換後の本文、OGP 画像の送信の結果。
 */
export async function signAndUpload(
  params: SignAndUploadParams,
): Promise<SignAndUploadResult> {
  const {
    assets,
    compressedAssetMap,
    assetSignItems,
    markdownSignItem,
    markdownContent,
    imageRefs,
    resolved,
    expiration,
    turnstileToken,
    documentAuth,
    ogpImage,
    baseUrl,
    onProgress,
  } = params;

  onProgress?.({
    stage: 'signing',
    current: 0,
    total: assets.length + 1,
    message: '署名を発行中...',
    percent: 25,
  });

  const signResponse = await requestUploadSign(
    [...assetSignItems, markdownSignItem],
    baseUrl,
    turnstileToken,
    expiration,
    documentAuth,
    ogpImage?.signRequest,
  );
  const signedFiles = signResponse.files;

  const markdownSign = signedFiles[signedFiles.length - 1];
  const assetSignMap = new Map<string, UploadSignFileResponseItem>();
  assets.forEach((asset, index) => {
    assetSignMap.set(asset.relativePath, signedFiles[index]);
  });

  const replacedMarkdown = replaceAssetUrls(
    markdownContent,
    imageRefs,
    resolved,
    new Map(
      Array.from(assetSignMap, ([relativePath, sign]) => [
        relativePath,
        sign.r2Key,
      ]),
    ),
  );

  const replacedBlob = new Blob([replacedMarkdown], {
    type: 'text/markdown; charset=utf-8',
  });

  const uploadTasks: {
    name: string;
    uploadUrl: string;
    body: Blob | File;
    mimeType: string;
  }[] = [
    ...assets.map((asset) => {
      const sign = assetSignMap.get(asset.relativePath)!;
      const compressed = compressedAssetMap.get(asset.relativePath);
      const body = compressed ? compressed.blob : asset.file;
      const mimeType = compressed?.wasCompressed
        ? compressed.mimeType
        : resolveFileMimeType(asset.file);
      return {
        name: sign.fileName,
        uploadUrl: sign.uploadUrl,
        body,
        mimeType,
      };
    }),
    {
      name: markdownSign.fileName,
      uploadUrl: markdownSign.uploadUrl,
      body: replacedBlob,
      mimeType: markdownSignItem.type,
    },
  ];

  const totalUploads = uploadTasks.length;
  let completedUploads = 0;

  onProgress?.({
    stage: 'uploading',
    current: 0,
    total: totalUploads,
    message: `ファイルをアップロード中 (0/${totalUploads})...`,
    percent: 30,
  });

  // 画像の送信の失敗は、公開と更新を止めない。本体の送信と並行して行う。
  const ogpUpload = ogpImage
    ? uploadOgpImage(ogpImage, signResponse.ogpImage)
    : Promise.resolve(null);

  // 1 件が失敗しても残りの送信は続くが、完了の進捗は通知しない。
  // 失敗の後に進捗が届くと、呼び出し側のエラー表示が送信中の表示で上書きされるためである。
  let hasFailed = false;
  await Promise.all(
    uploadTasks.map(async (task) => {
      try {
        await uploadToR2(task.uploadUrl, task.body, task.mimeType);
      } catch (error) {
        hasFailed = true;
        throw error;
      }
      if (hasFailed) {
        return;
      }
      completedUploads++;
      const percent = 30 + Math.floor((completedUploads / totalUploads) * 45);
      onProgress?.({
        stage: 'uploading',
        current: completedUploads,
        total: totalUploads,
        message: `ファイルをアップロード中 (${completedUploads}/${totalUploads})...`,
        percent,
      });
    }),
  );

  return {
    markdownSign,
    assetSignMap,
    replacedMarkdown,
    totalUploads,
    ogpUpload,
  };
}

/**
 * 新しくアップロードした画像の、確定の要求に含める添付の情報を組み立てる。
 *
 * @param assets - アップロードした画像。
 * @param assetSignMap - 画像ごとの署名の情報 (キー: 相対パス)。
 * @param compressedAssetMap - 相対パスから圧縮結果を引く表。
 * @returns `assets` と同じ順の、添付の情報。
 */
export function buildAttachmentCommits(
  assets: readonly ResolvedAsset[],
  assetSignMap: ReadonlyMap<string, UploadSignFileResponseItem>,
  compressedAssetMap: ReadonlyMap<string, CompressedImageResult>,
): DocumentAttachmentCommit[] {
  return assets.map((asset) => {
    const sign = assetSignMap.get(asset.relativePath)!;
    const compressed = compressedAssetMap.get(asset.relativePath);
    const fileSize = compressed ? compressed.size : asset.file.size;
    const mimeType = compressed?.wasCompressed
      ? compressed.mimeType
      : resolveFileMimeType(asset.file);
    return {
      id: sign.fileId,
      fileName: sign.fileName,
      fileSize,
      mimeType,
      r2Key: sign.r2Key,
    };
  });
}

/**
 * OGP 画像を付けて確定の要求を送り、保護を理由に画像を断られたら、画像なしでやり直す。
 *
 * 保護のフォルダへの投稿や、保護のフォルダの文書の更新など、画面が事前に知れない場合に備える。
 * 画像が理由でない失敗は、そのまま送出する。
 *
 * @param payload - 画像を含まない確定の要求。
 * @param ogpImage - アップロードした OGP 画像。付けない場合は `null`。
 * @param send - 確定の要求を送る関数。
 * @returns 確定の応答。
 */
export async function commitWithOgpFallback<
  TPayload extends { ogpImage?: DocumentOgpImage },
  TResponse,
>(
  payload: TPayload,
  ogpImage: DocumentOgpImage | null,
  send: (payload: TPayload) => Promise<TResponse>,
): Promise<TResponse> {
  try {
    return await send(ogpImage ? { ...payload, ogpImage } : payload);
  } catch (error) {
    if (!ogpImage || !isOgpImageRejectedError(error)) {
      throw error;
    }
    return await send(payload);
  }
}
