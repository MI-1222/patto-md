import {
  MAX_TITLE_LENGTH,
  MAX_TOTAL_FILE_SIZE,
  type DocumentCommitRequest,
  type DocumentCommitResponse,
  type DocumentVisibility,
  type ExpirationPreset,
  type UploadSignFileItem,
} from '@patto-md/shared';
import { commitDocument } from '../client';
import type { MarkdownParseResult } from '@patto-md/shared/markdown';
import { extractDescription } from '../../markdown/description';
import type { ReconciliationResult } from '../../markdown/reconcile';
import type { ParsedFiles } from '../../publish/types';
import { assessPublishFiles } from './publishFiles';
import { prepareOgpImage } from './ogpImage';
import { measureReplacedMarkdownSize } from './assetUrls';
import { resolveFileMimeType } from './fileMimeType';
import {
  buildAssetSignItems,
  buildAttachmentCommits,
  commitWithOgpFallback,
  optimizeAssets,
  signAndUpload,
  type PipelineProgressInfo,
} from './steps';

/** 従来の参照先 (`./publish`) からも使えるよう、再エクスポートする。 */
export { resolveFileMimeType };

/** パイプライン進行進捗情報の定義。 */
export type PublishProgressInfo = PipelineProgressInfo;

/** ドキュメント公開実行パラメータの定義。 */
export interface ExecutePublishPipelineParams {
  /** ドロップおよび分類済みのファイル群。 */
  parsedFiles: ParsedFiles;
  /** 仮想ファイルマップの突合結果。 */
  reconciliation: ReconciliationResult | null;
  /** Markdown解析結果。 */
  parseResult: MarkdownParseResult | null;
  /** 原本となるMarkdownテキスト文字列。 */
  markdownContent: string;
  /** 選択された有効期限プリセット。 */
  expiration: ExpirationPreset;
  /** ドキュメント公開範囲。 */
  visibility?: DocumentVisibility;
  /** パスコード保護時の平文パスコード。 */
  passcode?: string;
  /** 未解決画像のリンク切れ公開を容認するかどうかの真偽値。 */
  allowIncompletePublish?: boolean;
  /** Cloudflare Turnstile ボット検証トークン。 */
  turnstileToken?: string;
  /** 投稿先のフォルダの ID。省くとフォルダに所属させない。 */
  folderId?: string;
  /**
   * OGP 画像を付けてよいか。保護のフォルダへ投稿する場合は `false` にして、画像を生成しない。省くと `true`。
   * `true` のまま保護を理由に API が画像を断った場合は、画像なしでやり直す。
   */
  ogpImageAllowed?: boolean;
  /** 文書に付けるタグ。省く、または空ならタグを付けない。 */
  tags?: readonly string[];
  /** 接続先APIベースURL。 */
  baseUrl?: string;
  /** 進捗コールバックハンドラー。 */
  onProgress?: (progress: PublishProgressInfo) => void;
}

/**
 * Direct Uploadおよびドキュメント確定コミットの全体パイプラインを実行する。
 *
 * ブラウザ、API、R2 の間のやり取りを次の図に示す。上限は、圧縮後の 1 ファイルの大きさと、合計の 30MiB である。
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Browser as ブラウザ
 *   participant API
 *   participant R2
 *   Browser->>Browser: 入力と照合の結果を検査
 *   Browser->>Browser: 画像を最適化し、上限を検査
 *   opt 公開範囲が保護でなく、<br>ogpImageAllowed が true
 *     Browser->>Browser: OGP 画像を生成（失敗は画像なし）
 *   end
 *   Browser->>API: POST /api/upload/sign
 *   API-->>Browser: 署名付き URL とキー
 *   Browser->>Browser: 本文の画像 URL を永続パスへ置換
 *   par 画像と本文
 *     Browser->>R2: PUT（並列）
 *   and OGP 画像（失敗は画像なし）
 *     Browser->>R2: PUT
 *   end
 *   Browser->>API: POST /api/documents
 *   opt 保護を理由に<br>OGP 画像を断られた（400）
 *     API-->>Browser: エラー
 *     Browser->>API: POST /api/documents（画像なし）
 *   end
 *   API-->>Browser: 確定の結果
 * ```
 *
 * @param params - 公開実行パラメータ。
 * @returns 確定コミットレスポンス。
 * @throws {Error} Markdown ファイルか照合の結果が無い場合、照合の結果が古い場合、制約に違反するファイルがある場合、
 *   `allowIncompletePublish` を指定せずに未解決の画像がある場合、圧縮後の画像が 1 ファイルの上限を超える場合、
 *   アップロードの合計が 30MiB を超える場合。
 * @throws {ImageMetadataError} 画像のメタデータを取り除けない場合。
 * @throws {ApiError} 署名の発行、R2 への転送、確定の要求のいずれかに失敗した場合。
 */
export async function executePublishPipeline(
  params: ExecutePublishPipelineParams,
): Promise<DocumentCommitResponse> {
  const {
    parsedFiles,
    reconciliation,
    parseResult,
    markdownContent,
    expiration,
    visibility = 'public',
    passcode,
    allowIncompletePublish = false,
    turnstileToken,
    folderId,
    ogpImageAllowed = true,
    tags,
    baseUrl,
    onProgress,
  } = params;

  const { markdownFile } = parsedFiles;

  if (!markdownFile) {
    throw new Error('Markdownファイルが指定されていません。');
  }

  if (!reconciliation) {
    throw new Error('ファイル突合が完了していません。');
  }

  // 本文から参照されないファイルはアップロードしないため、形式やサイズに問題があっても止めない。
  const fileAssessment = assessPublishFiles(parsedFiles, reconciliation);
  if (fileAssessment.isReconciliationStale) {
    throw new Error(
      'ファイルの照合が最新ではありません。もう一度お試しください。',
    );
  }
  if (fileAssessment.hasBlockingIssues) {
    throw new Error('制約違反のファイルが含まれています。');
  }

  if (!reconciliation.isComplete && !allowIncompletePublish) {
    throw new Error('未解決の画像が存在します。');
  }

  /** アップロードする添付 (判定と同じ一覧。同じファイルは 1 つにまとめてある)。 */
  const uniqueResolvedAssets = fileAssessment.uploadResolvedAssets;

  /** 解決済み画像アセットの圧縮・最適化結果マップ。 */
  const compressedAssetMap = await optimizeAssets(
    uniqueResolvedAssets,
    onProgress,
  );

  /** 添付ごとの署名の要求 (`uniqueResolvedAssets` と同じ順)。 */
  const assetSignItems = buildAssetSignItems(
    uniqueResolvedAssets,
    compressedAssetMap,
  );

  const imageRefs = parseResult?.imageRefs || [];

  /**
   * 画像の URL を置換した後の本文の大きさ (バイト)。
   * 署名にはアップロードする本体の大きさを申告するため、原本のファイルの大きさは使わない。
   */
  const markdownSize = measureReplacedMarkdownSize(
    markdownContent,
    imageRefs,
    reconciliation.resolved,
    new Map(
      uniqueResolvedAssets.map((asset, index) => [
        asset.relativePath,
        assetSignItems[index].name,
      ]),
    ),
    expiration,
  );

  /** 最適化後画像アセットとMarkdown本文の最終合計サイズ(バイト)。 */
  const finalTotalUploadSize =
    markdownSize + assetSignItems.reduce((sum, item) => sum + item.size, 0);

  if (finalTotalUploadSize > MAX_TOTAL_FILE_SIZE) {
    throw new Error(
      'アップロードファイルの合計サイズが上限(30MB)を超過しています。',
    );
  }

  const docTitle =
    parseResult?.title ||
    markdownFile.file.name.replace(/\.[^/.]+$/, '').trim() ||
    'Untitled';

  const finalTitle = docTitle.slice(0, MAX_TITLE_LENGTH);
  const docDescription = extractDescription(markdownContent, 160) || null;

  // 保護の文書やフォルダの情報は画像に出せないため、画像は生成しない。生成に失敗した場合も、画像なしで公開する。
  const ogpImage =
    visibility === 'protected' || !ogpImageAllowed
      ? null
      : await prepareOgpImage({
          title: finalTitle,
          description: docDescription,
        });

  const markdownSignItem: UploadSignFileItem = {
    name: markdownFile.file.name || 'content.md',
    size: markdownSize,
    type: resolveFileMimeType(markdownFile.file, 'text/markdown'),
  };

  const { markdownSign, assetSignMap, totalUploads, ogpUpload } =
    await signAndUpload({
      assets: uniqueResolvedAssets,
      compressedAssetMap,
      assetSignItems,
      markdownSignItem,
      markdownContent,
      imageRefs,
      resolved: reconciliation.resolved,
      expiration,
      turnstileToken,
      ogpImage,
      baseUrl,
      onProgress,
    });

  onProgress?.({
    stage: 'committing',
    current: totalUploads,
    total: totalUploads,
    message: 'ドキュメントを保存中...',
    percent: 85,
  });

  const attachmentsPayload = buildAttachmentCommits(
    uniqueResolvedAssets,
    assetSignMap,
    compressedAssetMap,
  );

  const uploadedOgpImage = await ogpUpload;

  const commitPayload: DocumentCommitRequest = {
    title: finalTitle,
    description: docDescription ?? undefined,
    contentR2Key: markdownSign.r2Key,
    attachments: attachmentsPayload,
    expiration,
    visibility,
    passcode: visibility === 'protected' ? passcode : undefined,
    folderId: folderId || undefined,
    tags: tags && tags.length > 0 ? [...tags] : undefined,
  };
  const commitResponse = await commitWithOgpFallback(
    commitPayload,
    uploadedOgpImage,
    (payload) => commitDocument(payload, baseUrl),
  );

  onProgress?.({
    stage: 'committing',
    current: totalUploads,
    total: totalUploads,
    message: 'ドキュメントの公開に成功。',
    percent: 100,
  });

  return commitResponse;
}
