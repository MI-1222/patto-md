import {
  inferExpirationPresetFromDates,
  MAX_TITLE_LENGTH,
  MAX_TOTAL_FILE_SIZE,
  resolveExpirationPresetFromKey,
  type DocumentAttachmentCommit,
  type DocumentUpdateRequest,
  type DocumentUpdateResponse,
  type ExpirationPreset,
  type UploadSignFileItem,
  type UploadSignFileResponseItem,
} from '@patto-md/shared';
import { requestUploadSign, uploadToR2, updateDocument } from '../client';
import { parseMarkdown } from '@patto-md/shared/markdown';
import { extractDescription } from '../../markdown/description';
import {
  getBasename,
  reconcileAssets,
  type ResolvedAsset,
} from '../../markdown/reconcile';
import {
  assertCompressedImagesWithinSingleFileLimit,
  compressImagesConcurrently,
  type CompressedImageResult,
  MAX_RAW_TOTAL_FILE_SIZE,
} from '../../storage';
import { resolveFileMimeType } from './fileMimeType';
import { measureReplacedMarkdownSize, replaceAssetUrls } from './assetUrls';
import {
  isOgpImageRejectedError,
  prepareOgpImage,
  uploadOgpImage,
} from './ogpImage';

/** 更新パイプラインの進行進捗情報の定義。 */
export interface UpdateProgressInfo {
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

/**
 * 本文の画像の参照に、既存の添付にも新しい画像にも無いものがあるため、更新を中止したことを表すエラー。
 * 画面は `missingPaths` を示し、未解決のまま保存することへの同意を求める。
 */
export class UnresolvedImagesError extends Error {
  /** 未解決の画像のパス (`cleanPath`)。重複を除き、本文の画像の順に並べる (参照形式の画像は後に続く)。 */
  readonly missingPaths: string[];

  /**
   * @param missingPaths - 未解決の画像のパス。
   */
  constructor(missingPaths: string[]) {
    super('未解決の新規追加画像が存在します。');
    this.name = 'UnresolvedImagesError';
    this.missingPaths = missingPaths;
  }
}

/** 既存添付ファイル情報の定義。 */
export interface ExistingAttachmentItem {
  /** 添付ファイルID。 */
  id: string;
  /** 元のファイル名。 */
  fileName: string;
  /** ファイルサイズ(バイト)。 */
  fileSize: number;
  /** MIMEタイプ。 */
  mimeType: string;
  /** R2オブジェクトキー。 */
  r2Key: string;
}

/** ドキュメント更新実行パラメータの定義。 */
export interface ExecuteUpdatePipelineParams {
  /** ドキュメントID(`Slug`)。 */
  documentId: string;
  /**
   * 認可トークン(`edit` または `modify` トークン)。
   * トークンを持たないログイン中の所有者は省き、セッションの Cookie で認可させる。
   */
  token?: string;
  /** 編集後のタイトル文字列。 */
  title: string;
  /** 編集後のMarkdownテキスト文字列。 */
  markdownContent: string;
  /** 維持する既存の添付ファイル一覧。 */
  existingAttachments: ExistingAttachmentItem[];
  /** 新規に追加された画像ファイル群。 */
  newFiles?: File[];
  /**
   * 文書の有効期限プリセット(任意)。API の応答に含まれる値を渡す。
   * 未指定時は、既存アセットのキーまたはドキュメント日時から逆引き判定される。
   */
  expiration?: ExpirationPreset;
  /** 有効期限日時(任意、`expiration` と既存添付ファイルから判定できない際のフォールバック用)。 */
  expiresAt?: string | null;
  /** 作成日時(任意、`expiration` と既存添付ファイルから判定できない際のフォールバック用)。 */
  createdAt?: string;
  /**
   * OGP 画像を付けてよいか。API の応答に含まれる値を渡す。`false` の場合は、画像を生成しない。
   * 省くと `true` として、画像を付けて送り、保護を理由に断られたら画像なしでやり直す。
   */
  ogpImageAllowed?: boolean;
  /** 未解決画像のリンク切れ更新を容認するかどうかの真偽値。真の場合は、どの画像が未解決でも保存する。 */
  allowIncompletePublish?: boolean;
  /**
   * 未解決のまま保存することを利用者が許可した画像のパス (`cleanPath`)。
   * 未解決の画像がすべてこの集合に含まれる場合だけ保存する。含まれない画像があれば `UnresolvedImagesError` で中止する。
   */
  allowedMissingPaths?: ReadonlySet<string>;
  /** Cloudflare Turnstile ボット検証トークン。 */
  turnstileToken?: string;
  /**
   * 編集の元にした版の更新日時。
   * 指定すると、保存済みの更新日時と一致しない場合 (他の更新があった場合) に、API が更新を断る (409)。
   * 断られた場合の統合は、呼び出し側で行う。
   */
  expectedUpdatedAt?: string;
  /** 接続先APIベースURL。 */
  baseUrl?: string;
  /** 進捗コールバックハンドラー。 */
  onProgress?: (progress: UpdateProgressInfo) => void;
}

/**
 * ドキュメント更新時に適用すべき有効期限プリセットを判定・解決する。
 *
 * 以下の優先順位で解決する：
 * 1. 明示的に指定された有効期限プリセット (`explicitExpiration`)。
 * 2. 既存添付ファイル群の `r2Key` プレフィックス (`exp-1d/`, `exp-7d/`, `exp-30d/`, `permanent/`)。
 * 3. ドキュメントの有効期限日時 (`expiresAt`) と作成日時 (`createdAt`) の差分時間。
 * 4. いずれも判定できない場合は `undefined`。
 *
 * @param params - 判定パラメータ。
 * @returns 解決された有効期限プリセット、または undefined。
 */
export function resolveUpdateExpiration(params: {
  explicitExpiration?: ExpirationPreset;
  existingAttachments?: ExistingAttachmentItem[];
  expiresAt?: string | null;
  createdAt?: string;
}): ExpirationPreset | undefined {
  if (params.explicitExpiration) {
    return params.explicitExpiration;
  }

  if (params.existingAttachments && params.existingAttachments.length > 0) {
    const fromKey = resolveExpirationPresetFromKey(
      params.existingAttachments[0].r2Key,
    );
    if (fromKey) {
      return fromKey;
    }
  }

  if (params.expiresAt === undefined) {
    return undefined;
  }
  return inferExpirationPresetFromDates(params.expiresAt, params.createdAt);
}

/**
 * Direct Uploadおよびドキュメント更新コミットのパイプラインを実行する。
 *
 * 次の一連の処理を実行する。
 * 1. Markdown本文のAST解析および新規画像参照の突合。
 * 2. 新規追加画像群および更新後Markdown本文の一括署名取得 (`POST /api/upload/sign`)。
 * 3. 本文中の新規画像URLを永続パス (`/api/assets/${r2Key}`) へ一括置換。
 * 4. 新規画像および更新後Markdown本文のR2直接アップロード (Direct PUT)。
 * 5. 既存アセットと新規アセットを統合したメタデータの更新コミット (`PUT /api/documents/:id`)。
 *
 * @param params - 更新実行パラメータ。
 * @returns ドキュメント更新レスポンス。
 */
export async function executeUpdatePipeline(
  params: ExecuteUpdatePipelineParams,
): Promise<DocumentUpdateResponse> {
  const {
    documentId,
    token,
    title,
    markdownContent,
    existingAttachments,
    newFiles = [],
    allowIncompletePublish = false,
    allowedMissingPaths,
    turnstileToken,
    baseUrl,
    onProgress,
  } = params;

  const normalizedTitle = title.trim();
  if (normalizedTitle.length === 0) {
    throw new Error('タイトルが入力されていません。');
  }

  if (markdownContent.trim().length === 0) {
    throw new Error('Markdown本文が入力されていません。');
  }

  /** 新規追加ファイルの生サイズ合計が安全上限(100MB)を超過していないかの事前検証。 */
  const rawNewFilesSize = newFiles.reduce((sum, file) => sum + file.size, 0);
  if (rawNewFilesSize > MAX_RAW_TOTAL_FILE_SIZE) {
    throw new Error(
      '追加ファイルの生合計サイズが上限(100MB)を超過しています。',
    );
  }

  /** Markdown構文木の解析結果。 */
  const parseResult = await parseMarkdown(markdownContent);
  const imageRefs = parseResult.imageRefs;

  /** 既存の配信パス(`/api/assets/`)および既存アセットを除外した新規画像参照リスト。 */
  const newImageRefs = imageRefs.filter((ref) => {
    const rawUrl = ref.rawUrl.trim();
    if (rawUrl.startsWith('/api/assets/')) {
      return false;
    }
    if (existingAttachments.some((att) => rawUrl.includes(att.r2Key))) {
      return false;
    }
    return true;
  });

  /** 新規追加画像の仮想ファイルリスト。 */
  const virtualFiles = newFiles.map((file) => ({
    file,
    relativePath: file.name,
    isSizeExceeded: false,
    isTypeUnsupported: false,
  }));

  /** 新規画像参照と仮想ファイルの突合結果。 */
  const reconciliation = reconcileAssets(newImageRefs, virtualFiles);
  const missingPaths = reconciliation.missing.map((asset) => asset.cleanPath);
  const isMissingAllowed =
    allowIncompletePublish ||
    missingPaths.every((path) => allowedMissingPaths?.has(path) ?? false);
  if (!isMissingAllowed) {
    throw new UnresolvedImagesError(missingPaths);
  }

  /** 重複を排除した解決済み新規画像リスト。 */
  const uniqueResolvedAssets: ResolvedAsset[] = [];
  const seenRelativePaths = new Set<string>();

  for (const asset of reconciliation.resolved.values()) {
    if (!seenRelativePaths.has(asset.relativePath)) {
      seenRelativePaths.add(asset.relativePath);
      uniqueResolvedAssets.push(asset);
    }
  }

  const totalAssets = uniqueResolvedAssets.length;
  /** 新規追加画像の圧縮・最適化結果マップ。 */
  const compressedAssetMap = new Map<string, CompressedImageResult>();

  if (totalAssets > 0) {
    onProgress?.({
      stage: 'optimizing',
      current: 0,
      total: totalAssets,
      message: `画像を最適化中 (0/${totalAssets})...`,
      percent: 5,
    });

    const compressionResults = await compressImagesConcurrently(
      uniqueResolvedAssets.map((asset) => asset.file),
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
      compressedAssetMap.set(
        uniqueResolvedAssets[i].relativePath,
        compressionResults[i],
      );
    }
  }

  /** 既存添付ファイルと最適化後新規添付ファイルの最終合計サイズ(バイト)。 */
  const finalTotalAttachmentSize =
    existingAttachments.reduce((sum, att) => sum + att.fileSize, 0) +
    uniqueResolvedAssets.reduce((sum, asset) => {
      const comp = compressedAssetMap.get(asset.relativePath);
      return sum + (comp ? comp.size : asset.file.size);
    }, 0);

  if (finalTotalAttachmentSize > MAX_TOTAL_FILE_SIZE) {
    throw new Error('添付ファイルの合計サイズが上限(30MB)を超過しています。');
  }

  /** 明示指定・既存添付ファイル・日時から判定した有効期限プリセット。 */
  const resolvedExpiration = resolveUpdateExpiration({
    explicitExpiration: params.expiration,
    existingAttachments,
    expiresAt: params.expiresAt,
    createdAt: params.createdAt,
  });

  /** 新規画像ごとの署名の要求 (`uniqueResolvedAssets` と同じ順)。 */
  const assetSignItems: UploadSignFileItem[] = uniqueResolvedAssets.map(
    (asset) => {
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
    },
  );

  /**
   * 新規画像の URL を置換した後の本文の大きさ (バイト)。
   * 署名にはアップロードする本体の大きさを申告する。
   */
  const markdownSize = measureReplacedMarkdownSize(
    markdownContent,
    newImageRefs,
    reconciliation.resolved,
    new Map(
      uniqueResolvedAssets.map((asset, index) => [
        asset.relativePath,
        assetSignItems[index].name,
      ]),
    ),
    resolvedExpiration,
  );

  // 更新後の題名と説明を描いた画像を作る。保護の文書やフォルダの情報は画像に出せないため、生成しない。
  // 画像の生成に失敗した場合は、画像なしで更新する (既存の画像は外れる)。
  const ogpImage =
    params.ogpImageAllowed === false
      ? null
      : await prepareOgpImage({
          title: normalizedTitle.slice(0, MAX_TITLE_LENGTH),
          description: extractDescription(markdownContent, 160) || null,
        });

  onProgress?.({
    stage: 'signing',
    current: 0,
    total: uniqueResolvedAssets.length + 1,
    message: '署名を発行中...',
    percent: 25,
  });

  /** 新規画像群および更新後本文Markdownの一括署名発行アイテムリスト。 */
  const fileSignItems: UploadSignFileItem[] = [
    ...assetSignItems,
    {
      name: 'content.md',
      size: markdownSize,
      type: 'text/markdown',
    },
  ];

  // 署名は、ログインしていない共同編集者のために、文書の ID とトークンを付けて許可を得る。
  // 無期限の署名では必須で、匿名の作成を禁止する運用のサイトでは、有期の署名でも更新と認められるために要る。
  // トークンを持たない所有者の署名には、トークンを送らない (セッションで認可する)。
  const signResponse = await requestUploadSign(
    fileSignItems,
    baseUrl,
    turnstileToken,
    resolvedExpiration,
    token ? { documentId, token } : undefined,
    ogpImage?.signRequest,
  );
  const signedFiles = signResponse.files;

  /** 本文Markdown用の署名情報。 */
  const markdownSign = signedFiles[signedFiles.length - 1];

  /** 新規画像ごとの署名情報マップ。 */
  const assetSignMap = new Map<string, UploadSignFileResponseItem>();
  uniqueResolvedAssets.forEach((asset, index) => {
    assetSignMap.set(asset.relativePath, signedFiles[index]);
  });

  /** 新規画像参照が永続パスへ置換されたMarkdown本文。 */
  const replacedMarkdown = replaceAssetUrls(
    markdownContent,
    newImageRefs,
    reconciliation.resolved,
    new Map(
      Array.from(assetSignMap, ([relativePath, sign]) => [
        relativePath,
        sign.r2Key,
      ]),
    ),
  );

  /** R2ストレージへ直接PUT送信するMarkdown本文Blob実体。 */
  const replacedBlob = new Blob([replacedMarkdown], {
    type: 'text/markdown; charset=utf-8',
  });

  /** R2ストレージへの並列Direct PUTアップロードタスク一覧。 */
  const uploadTasks: {
    name: string;
    uploadUrl: string;
    body: Blob | File;
    mimeType: string;
  }[] = [
    ...uniqueResolvedAssets.map((asset) => {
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
      mimeType: 'text/markdown',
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

  // 画像の送信の失敗は、更新を止めない。本体の送信と並行して行う。
  const ogpUpload = ogpImage
    ? uploadOgpImage(ogpImage, signResponse.ogpImage)
    : Promise.resolve(null);

  await Promise.all(
    uploadTasks.map(async (task) => {
      await uploadToR2(task.uploadUrl, task.body, task.mimeType);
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

  onProgress?.({
    stage: 'committing',
    current: totalUploads,
    total: totalUploads,
    message: 'ドキュメントを更新中...',
    percent: 85,
  });

  /** 新規アップロードされた添付ファイルのコミット情報リスト。 */
  const newlyUploadedAttachments: DocumentAttachmentCommit[] =
    uniqueResolvedAssets.map((asset) => {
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

  /** 維持する既存添付ファイルのコミット情報リスト。 */
  const retainedExistingAttachments: DocumentAttachmentCommit[] =
    existingAttachments.map((att) => ({
      id: att.id,
      fileName: att.fileName,
      fileSize: att.fileSize,
      mimeType: att.mimeType,
      r2Key: att.r2Key,
    }));

  /** 既存と新規を統合した全添付ファイルのコミット配列。 */
  const finalAttachments: DocumentAttachmentCommit[] = [
    ...retainedExistingAttachments,
    ...newlyUploadedAttachments,
  ];

  /** ドキュメント本文から抽出した要約テキスト。 */
  const docDescription = extractDescription(replacedMarkdown, 160) || null;

  const uploadedOgpImage = await ogpUpload;

  const updatePayload: DocumentUpdateRequest = {
    title: normalizedTitle.slice(0, MAX_TITLE_LENGTH),
    description: docDescription ?? undefined,
    contentR2Key: markdownSign.r2Key,
    attachments: finalAttachments,
    ...(params.expectedUpdatedAt !== undefined
      ? { expectedUpdatedAt: params.expectedUpdatedAt }
      : {}),
  };
  /** D1メタデータ更新コミットのレスポンス。 */
  let updateResponse: DocumentUpdateResponse;
  try {
    updateResponse = await updateDocument(
      documentId,
      uploadedOgpImage
        ? { ...updatePayload, ogpImage: uploadedOgpImage }
        : updatePayload,
      token ?? null,
      baseUrl,
    );
  } catch (error) {
    // 保護のフォルダの文書など、画面が事前に知れない場合は、画像なしでやり直す。
    if (!uploadedOgpImage || !isOgpImageRejectedError(error)) {
      throw error;
    }
    updateResponse = await updateDocument(
      documentId,
      updatePayload,
      token ?? null,
      baseUrl,
    );
  }

  onProgress?.({
    stage: 'committing',
    current: totalUploads,
    total: totalUploads,
    message: 'ドキュメントの更新に成功。',
    percent: 100,
  });

  return updateResponse;
}
