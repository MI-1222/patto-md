/**
 * MCP (Model Context Protocol) 連携用ユーティリティ群。
 *
 * Markdown 本文内の画像のパスの置換、Base64 画像デコード、
 * およびファイル名のサニタイズ処理を提供する。
 */

import { Buffer } from 'node:buffer';
import {
  extractMimeFromDataUrl,
  isAllowedImageMimeType,
  MAX_SINGLE_FILE_SIZE,
  resolveImageMimeType,
  type AllowedImageMimeType,
} from '@patto-md/shared';
import {
  normalizeMatchKey,
  normalizeRelativePath,
} from '@patto-md/shared/markdown/path';
import { replaceMarkdownImageUrls } from '@patto-md/shared/markdown/replace';
import { scanImageReferences } from '@patto-md/shared/markdown/scan';
import { resolveFrontendOrigin } from '../http/origin.ts';

/** Markdown 内アセットパス置換マッピング情報。 */
export interface AssetPathMapping {
  /** 元の相対パスまたはファイル名(例: `./images/arch.png`, `arch.png`)。 */
  originalPath: string;
  /** 保存先の R2 オブジェクトキー(例: `exp-7d/uploads/uuid/arch.png`)。 */
  r2Key: string;
}

/**
 * ファイルパス文字列からパストラバーサル文字や不正記号を除去し、安全なファイル名のみを抽出する。
 *
 * スラッシュおよびバックスラッシュで分割して末尾のファイル名を取得し、
 * 英数字・ハイフン・アンダースコア・ドット以外の文字をアンダースコアへ置換する。
 * 連続するドットは、残すと `isValidR2Key` がキーを拒否して配信できないため、1 つにまとめる。
 *
 * @param pathStr - クライアントから渡されたファイルパス文字列。
 * @param fallback - 抽出不能時の代替ファイル名(既定値: `'image.png'`)。
 * @returns サニタイズされた安全なファイル名。
 */
export function sanitizeMcpFileName(
  pathStr: string,
  fallback = 'image.png',
): string {
  if (!pathStr || typeof pathStr !== 'string') {
    return fallback;
  }

  const segments = pathStr.split(/[/\\]/);
  const rawFileName = segments[segments.length - 1]?.trim() || '';
  const sanitized = rawFileName
    .replace(/[^a-zA-Z0-9_.-]/g, '_')
    .replace(/\.{2,}/g, '.');

  if (!sanitized || sanitized === '.') {
    return fallback;
  }

  return sanitized;
}

/**
 * 本文が、指定のキーの添付を参照しているかを判定する。
 *
 * キーそのままの形と、`encodeURI` した形の両方を参照とみなす。
 * 空白や非 ASCII の文字を含むキーは、本文の URL でエンコードされうる。
 *
 * @param markdown - 本文の Markdown。
 * @param r2Key - 添付の R2 オブジェクトキー。
 * @returns 参照している場合は `true`。
 */
export function isAssetReferenced(markdown: string, r2Key: string): boolean {
  return markdown.includes(r2Key) || markdown.includes(encodeURI(r2Key));
}

/**
 * Base64 文字列を `Uint8Array` バイナリバッファへ効率的にデコードする。
 *
 * `data:image/png;base64,...` のような Data URL プレフィックスが含まれる場合は除去し、
 * LLM や一部エンコーダが付与する改行(`\n`, `\r\n`)や空白文字を正規化除去する。
 * Cloudflare Workers の `nodejs_compat` ネイティブ機能である `Buffer.from` を活用して、
 * V8 C++ ネイティブ実装により JavaScript のループを完全に排除して CPU 時間消費を 99% 以上削減する。
 *
 * @param base64Data - Base64 エンコードされた文字列。
 * @returns デコード後のバイナリデータ。
 */
export function decodeBase64Image(base64Data: string): Uint8Array {
  const commaIndex = base64Data.indexOf(',');
  const rawBase64 =
    commaIndex !== -1 && commaIndex < 100
      ? base64Data.slice(commaIndex + 1)
      : base64Data;
  const cleanBase64 = rawBase64.replace(/\s+/g, '');

  return Buffer.from(cleanBase64, 'base64');
}

/** 本文の画像のパスの置換の結果。 */
export interface AssetPathReplacementResult {
  /** 画像の URL を置換した本文。 */
  content: string;
  /** 渡された画像のうち、本文から参照されないもの (`originalPath` の値、渡された順)。 */
  unreferencedPaths: string[];
  /** 渡された画像のうち、先の画像と照合のパスが同じため使わなかったもの (`originalPath` の値、渡された順)。 */
  duplicatePaths: string[];
  /** 本文が参照するが、渡されていない画像のパス (照合のパス、本文の順、重複を除く)。 */
  missingPaths: string[];
}

/**
 * Markdown 本文の画像の参照を、永続アセット配信 URL (`/api/assets/${r2Key}`) に置換する。
 *
 * 画像の参照は remark を使わない軽い走査 (`scanImageReferences`) で探す。Workers の CPU 時間を抑えるためである。
 * 画像の記法 (インラインと参照形式) のリンク先だけを書き換え、title、クエリ、ハッシュを保つ。
 * 置換先の URL は、空白などを含む場合に限り山括弧で囲む。
 * リンク、本文、コード、HTML の `<img>` の中の同じ文字列は書き換えない。
 *
 * 画像の `originalPath` と本文の参照は、`./` の有無やエスケープを除いた照合のパス (`cleanPath`) で突き合わせる。
 * ファイル名の無いパス (`./` など) は、どの参照とも突き合わせない。
 * 同じ照合のパスの画像が複数ある場合は、先の画像を使い、後の画像を `duplicatePaths` で返す。
 *
 * @param markdownContent - 元の Markdown 本文。
 * @param mappings - 画像のパスと R2 キーの対応。
 * @returns 置換した本文と、突き合わなかった画像と参照。
 */
export function replaceMarkdownAssetPaths(
  markdownContent: string,
  mappings: AssetPathMapping[],
): AssetPathReplacementResult {
  const { imageRefs } = scanImageReferences(markdownContent);

  /** 照合のパスから置換先の URL を引く表。 */
  const urlMap = new Map<string, string>();
  const referencedKeys = new Set(
    imageRefs.map((ref) => normalizeMatchKey(ref.cleanPath)),
  );
  const unreferencedPaths: string[] = [];
  const duplicatePaths: string[] = [];
  for (const mapping of mappings) {
    const key = normalizeMatchKey(
      normalizeRelativePath(mapping.originalPath).cleanPath,
    );
    if (!key || !referencedKeys.has(key)) {
      unreferencedPaths.push(mapping.originalPath);
    } else if (urlMap.has(key)) {
      duplicatePaths.push(mapping.originalPath);
    } else {
      urlMap.set(key, `/api/assets/${mapping.r2Key}`);
    }
  }

  /** 渡されていない画像 (キー: 照合のパスを正規化した値、値: 照合のパス)。 */
  const missingPaths = new Map<string, string>();
  for (const ref of imageRefs) {
    const key = normalizeMatchKey(ref.cleanPath);
    if (!urlMap.has(key) && !missingPaths.has(key)) {
      missingPaths.set(key, ref.cleanPath);
    }
  }

  return {
    content: replaceMarkdownImageUrls(markdownContent, imageRefs, urlMap),
    unreferencedPaths,
    duplicatePaths,
    missingPaths: Array.from(missingPaths.values()),
  };
}

/** 警告の 1 行に示すパスの件数の上限。 */
const WARNING_PATH_LIMIT = 20;

/**
 * 警告に示すパスの一覧を作る。上限を超える分は件数だけを示す。
 *
 * @param paths - パスの一覧。
 * @returns `, ` でつないだパスの一覧。
 */
function formatWarningPaths(paths: readonly string[]): string {
  const shown = paths.slice(0, WARNING_PATH_LIMIT).join(', ');
  const rest = paths.length - WARNING_PATH_LIMIT;
  return rest > 0 ? `${shown}、ほか ${rest} 件` : shown;
}

/**
 * 画像のパスの置換の結果から、MCP の応答に添える警告の行を作る。
 * 1 行に示すパスは先頭の 20 件までとし、残りは件数だけを示す。
 *
 * @param result - 置換の結果。
 * @returns 警告の行 (先頭の空行と見出しを含む)。警告が無い場合は空の配列。
 */
export function formatImageWarnings(
  result: Pick<
    AssetPathReplacementResult,
    'unreferencedPaths' | 'duplicatePaths' | 'missingPaths'
  >,
): string[] {
  const lines: string[] = [];
  if (result.unreferencedPaths.length > 0) {
    lines.push(
      `- 次の画像は本文の画像の記法 (![説明](パス)) から参照されていません。添付として保存しましたが、本文には表示されません。HTML の <img> は置換しないため、画像の記法で書き、path を本文のパスと同じにしてください: ${formatWarningPaths(result.unreferencedPaths)}`,
    );
  }
  if (result.duplicatePaths.length > 0) {
    lines.push(
      `- 次の画像は、先に渡した画像と同じパスのため使いませんでした。添付として保存しましたが、本文には表示されません: ${formatWarningPaths(result.duplicatePaths)}`,
    );
  }
  if (result.missingPaths.length > 0) {
    lines.push(
      `- 本文が参照する次の画像は、images で渡されていません。本文には表示されません: ${formatWarningPaths(result.missingPaths)}`,
    );
  }
  return lines.length > 0 ? ['', '警告:', ...lines] : [];
}

/**
 * ドキュメントの公開用パーマリンク URL を解決する。
 *
 * ベース URL は `resolveFrontendOrigin` で解決したフロントエンドのオリジン。
 *
 * @param reqUrl - リクエストの完全な URL 文字列。
 * @param frontendOrigin - 環境変数等で指定されたフロントエンドのオリジン(任意)。
 * @param slug - ドキュメントの識別子(`Slug`)。
 * @returns 完全なドキュメント公開 URL。
 */
export function resolvePublicUrl(
  reqUrl: string,
  frontendOrigin: string | undefined,
  slug: string,
): string {
  return `${resolveFrontendOrigin(reqUrl, frontendOrigin)}/p/${slug}`;
}

/**
 * MCP添付画像のMIMEタイプを解決する。
 *
 * 指定されたMIMEタイプが有効であればそれを採用し、
 * 未指定または無効な場合は Data URL プレフィックスおよびファイル名拡張子から補完・解決する。
 *
 * @param pathStr - ファイルパスまたはファイル名。
 * @param base64Data - Base64 または Data URL 文字列(任意)。
 * @param explicitMimeType - 明示的に指定された MIME タイプ(任意)。
 * @returns 解決された画像MIMEタイプ。判定不能時は `null`。
 */
export function resolveMcpImageMimeType(
  pathStr: string,
  base64Data?: string,
  explicitMimeType?: string,
): AllowedImageMimeType | null {
  if (explicitMimeType && isAllowedImageMimeType(explicitMimeType)) {
    return explicitMimeType;
  }
  if (base64Data) {
    const fromDataUrl = extractMimeFromDataUrl(base64Data);
    if (fromDataUrl) {
      return fromDataUrl;
    }
  }
  return resolveImageMimeType(pathStr);
}

/** MCP経由で受け取る画像入力アイテムの型。 */
export interface ProcessMcpImageItem {
  /** 相対パスまたはファイル名。 */
  path: string;
  /** Base64文字列(または Data URL)。 */
  base64Data: string;
  /** 明示的なMIMEタイプ(任意)。 */
  mimeType?: string;
}

/** 処理済み添付ファイルレコード情報。 */
export interface ProcessedMcpAttachmentRecord {
  /** 添付ファイルID(UUID)。 */
  id: string;
  /** サニタイズ済みファイル名。 */
  fileName: string;
  /** デコード後ファイルサイズ(バイト)。 */
  fileSize: number;
  /** 解決済みMIMEタイプ。 */
  mimeType: string;
  /** 保存先R2オブジェクトキー。 */
  r2Key: string;
}

/** 画像処理およびR2保存の成功結果。 */
export interface ProcessedMcpImagesResult {
  /** Markdown 本文置換用マッピング配列。 */
  pathMappings: AssetPathMapping[];
  /** DB永続化用添付ファイルレコード配列。 */
  attachmentRecords: ProcessedMcpAttachmentRecord[];
  /** アップロード完了したR2キー配列(エラー時ロールバック用)。 */
  uploadedR2Keys: string[];
}

/** 画像処理およびR2保存の結果型。 */
export type UploadMcpImagesResult =
  | { success: true; data: ProcessedMcpImagesResult }
  | { success: false; error: string };

/**
 * 失敗時にアップロード済みのR2オブジェクトをベストエフォートでロールバック削除する。
 *
 * @param bucket - 対象のR2バケットインスタンス。
 * @param keys - 削除対象のR2キー配列。
 */
export async function rollbackUploadedR2Objects(
  bucket: R2Bucket,
  keys: string[],
): Promise<void> {
  if (
    !keys ||
    keys.length === 0 ||
    !bucket ||
    typeof bucket.delete !== 'function'
  ) {
    return;
  }

  await Promise.allSettled(keys.map((key) => bucket.delete(key)));
}

/**
 * MCP経由で渡された画像配列を順次デコードし、R2バケットへ逐次保存する。
 *
 * Cloudflare Workers の 128MB メモリ制限下でのOut of Memoryを防止するため、
 * 全件の一括デコードや配列へのバッファ保持を排除し、
 * 1画像ごとに「デコード → バリデーション → R2保存 → Base64メモリ解放」を逐次処理する。
 * 処理途中でエラーが発生した場合は、それまでにアップロードされたR2オブジェクトを自動ロールバックする。
 *
 * @param bucket - 保存先R2バケットインスタンス。
 * @param images - アップロード対象の画像アイテム配列。
 * @param expectedPrefix - 有効期限プリセット等から導出されたR2キープレフィックス。
 * @param maxSingleFileSize - 単一ファイルの許容最大サイズ(既定値: `MAX_SINGLE_FILE_SIZE`)。
 * @returns 処理結果オブジェクト。
 */
export async function processAndUploadMcpImages(
  bucket: R2Bucket,
  images: ProcessMcpImageItem[],
  expectedPrefix: string,
  maxSingleFileSize: number = MAX_SINGLE_FILE_SIZE,
): Promise<UploadMcpImagesResult> {
  const pathMappings: AssetPathMapping[] = [];
  const attachmentRecords: ProcessedMcpAttachmentRecord[] = [];
  const uploadedR2Keys: string[] = [];

  try {
    for (const img of images) {
      const buffer = decodeBase64Image(img.base64Data);
      if (buffer.byteLength > maxSingleFileSize) {
        await rollbackUploadedR2Objects(bucket, uploadedR2Keys);
        return {
          success: false,
          error: `画像「${img.path}」のデコード後サイズが上限を超過しています。`,
        };
      }

      const fileId = crypto.randomUUID();
      const fileName = sanitizeMcpFileName(img.path);
      const r2Key = `${expectedPrefix}uploads/${fileId}/${fileName}`;
      const resolvedMime =
        resolveMcpImageMimeType(img.path, img.base64Data, img.mimeType) ??
        img.mimeType ??
        'application/octet-stream';

      // Base64文字列の参照を解除し、V8による早期ガベージコレクションを促進する。
      (img as { base64Data?: string }).base64Data = '';

      await bucket.put(r2Key, buffer, {
        httpMetadata: { contentType: resolvedMime },
      });
      uploadedR2Keys.push(r2Key);

      pathMappings.push({
        originalPath: img.path,
        r2Key,
      });

      attachmentRecords.push({
        id: fileId,
        fileName,
        fileSize: buffer.byteLength,
        mimeType: resolvedMime,
        r2Key,
      });
    }

    return {
      success: true,
      data: {
        pathMappings,
        attachmentRecords,
        uploadedR2Keys,
      },
    };
  } catch (error) {
    console.error('MCP画像保存処理エラー:', error);
    await rollbackUploadedR2Objects(bucket, uploadedR2Keys);
    return {
      success: false,
      error: '画像の保存処理中にエラーが発生しました。',
    };
  }
}
