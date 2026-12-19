/**
 * 同時編集中の画像のアップロード。
 *
 * 同時編集中は本文を更新できないため、画像は、署名付き URL で R2 へ置いた後に、添付だけを登録する。
 * 本文への参照の挿入は、登録に成功した画像に限って呼び出し側が行う。
 */

import {
  isAllowedImageMimeType,
  type CollabAttachmentRequest,
  type CollabAttachmentResponse,
  type UploadSignFileItem,
  type UploadSignResponse,
} from '@patto-md/shared';
import * as Y from 'yjs';
import {
  ApiError,
  getApiBaseUrl,
  requestUploadSign,
  uploadToR2,
} from '../api/client';
import { resolveFileMimeType } from '../api/publish';
import { resolveUpdateExpiration } from '../api/update';
import {
  assertCompressedImagesWithinSingleFileLimit,
  compressImagesConcurrently,
  type CompressedImageResult,
} from '../storage';

/**
 * 同時編集中の添付を登録する。
 *
 * @param documentId - 文書の ID。
 * @param attachment - 登録する添付のメタデータ。
 * @param token - 文書の `edit` または `modify` のトークン。持たない所有者は `null` で、セッションの Cookie で認可させる。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 登録した添付。
 * @throws {ApiError} 登録に失敗したとき。接続に失敗した場合のステータスは 0。
 */
export async function registerCollabAttachment(
  documentId: string,
  attachment: CollabAttachmentRequest['attachment'],
  token: string | null,
  baseUrl: string = getApiBaseUrl(),
): Promise<CollabAttachmentResponse> {
  let response: Response;
  try {
    response = await fetch(
      `${baseUrl}/api/documents/${encodeURIComponent(documentId)}/collab/attachments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ attachment }),
        credentials: 'include',
        cache: 'no-store',
      },
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(
      `画像の登録に失敗しました。APIへ接続できません: ${detail}`,
      0,
    );
  }
  if (!response.ok) {
    let message = '画像の登録に失敗しました。';
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      if (body.error?.message) {
        message = body.error.message;
      }
    } catch {
      /* 本文が読めない場合は、既定の文言を使う。 */
    }
    throw new ApiError(message, response.status);
  }
  return (await response.json()) as CollabAttachmentResponse;
}

/** 画像のアップロードの設定。 */
export interface UploadCollabImagesOptions {
  /** アップロードする画像。 */
  files: File[];
  /** 文書の ID。 */
  documentId: string;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** 文書の `edit` または `modify` のトークン。持たない所有者は `null`。 */
  token: string | null;
  /** Turnstile のトークン。署名の発行に 1 回使う。 */
  turnstileToken?: string;
  /** 文書の有効期限 (ISO 8601)。無期限は `null`。 */
  expiresAt: string | null;
  /** 文書の作成日時 (ISO 8601)。 */
  createdAt: string;
  /** 1 件の登録に成功するたびに呼ぶ。 */
  onUploaded: (image: { fileName: string; r2Key: string }) => void;
}

/** 画像 1 件のアップロードの失敗。 */
export interface CollabImageFailure {
  /** 失敗した画像のファイル名。 */
  fileName: string;
  /** 失敗の理由。 */
  message: string;
}

/**
 * 画像を、最適化、署名の発行、R2 への転送、添付の登録の順に処理する。
 *
 * 署名は、画像をまとめて 1 回で求める (Turnstile のトークンは 1 回しか使えない)。
 * 転送と登録は、画像ごとに順に行い、1 件の失敗が他の画像を止めない。
 * 登録に成功した画像だけを、`onUploaded` で通知する。
 *
 * @param options - アップロードの設定。
 * @returns 失敗した画像の一覧。すべて成功した場合は空。署名の発行に失敗した場合は、処理できなかった画像すべてを含む。
 */
export async function uploadCollabImages(
  options: UploadCollabImagesOptions,
): Promise<CollabImageFailure[]> {
  const failures: CollabImageFailure[] = [];

  const supported = options.files.filter((file) => {
    if (isAllowedImageMimeType(resolveFileMimeType(file))) {
      return true;
    }
    failures.push({
      fileName: file.name,
      message: '対応していない画像の形式です。',
    });
    return false;
  });
  if (supported.length === 0) {
    return failures;
  }

  const compressed = await compressImagesConcurrently(supported, {
    concurrency: 2,
  });
  /** 最適化の後に、1 ファイルの上限に収まる画像。 */
  const ready: { file: File; result: CompressedImageResult }[] = [];
  compressed.forEach((result, index) => {
    try {
      assertCompressedImagesWithinSingleFileLimit([result]);
      ready.push({ file: supported[index], result });
    } catch (error) {
      failures.push({
        fileName: supported[index].name,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });
  if (ready.length === 0) {
    return failures;
  }

  const items: UploadSignFileItem[] = ready.map(({ file, result }) => ({
    name: result.fileName,
    size: result.size,
    type: (result.wasCompressed
      ? result.mimeType
      : resolveFileMimeType(file)) as UploadSignFileItem['type'],
  }));
  const expiration = resolveUpdateExpiration({
    expiresAt: options.expiresAt,
    createdAt: options.createdAt,
  });
  // 無期限の署名は、ログインしていない共同編集者のために、文書の ID とトークンを付けて許可を得る。
  /** 署名の発行に失敗したときに、処理できなかった画像すべてを失敗として返す。 */
  const failAll = (message: string) => {
    for (const { result } of ready) {
      failures.push({ fileName: result.fileName, message });
    }
    return failures;
  };
  let sign: UploadSignResponse;
  try {
    sign = await requestUploadSign(
      items,
      options.apiBaseUrl,
      options.turnstileToken,
      expiration,
      expiration === 'never' && options.token
        ? { documentId: options.documentId, token: options.token }
        : undefined,
    );
  } catch (error) {
    return failAll(error instanceof Error ? error.message : String(error));
  }
  // 署名は、要求と同じ順で返る。件数が合わない応答では、別の画像の署名を使ってしまうため、使わない。
  if (sign.files.length !== items.length) {
    return failAll('署名の応答が、要求した画像の数と一致しません。');
  }

  for (const [index, { result }] of ready.entries()) {
    const signed = sign.files[index];
    const item = items[index];
    try {
      await uploadToR2(signed.uploadUrl, result.blob, item.type);
      await registerCollabAttachment(
        options.documentId,
        {
          id: signed.fileId,
          fileName: signed.fileName,
          fileSize: item.size,
          mimeType: item.type,
          r2Key: signed.r2Key,
        },
        options.token,
        options.apiBaseUrl,
      );
      options.onUploaded({ fileName: signed.fileName, r2Key: signed.r2Key });
    } catch (error) {
      failures.push({
        fileName: result.fileName,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return failures;
}

/** 本文の中の位置を、他の参加者の編集で動いても追える形で保持したもの。 */
export type InsertAnchor = Y.RelativePosition;

/**
 * 本文の位置を、挿入の位置として記録する。
 * アップロードの間に他の参加者が編集しても、同じ箇所へ挿入できる。
 *
 * @param ytext - 本文。
 * @param index - 本文の中の位置 (UTF-16 の添字)。
 * @returns 挿入の位置。
 */
export function createInsertAnchor(ytext: Y.Text, index: number): InsertAnchor {
  return Y.createRelativePositionFromTypeIndex(
    ytext,
    Math.max(0, Math.min(index, ytext.length)),
  );
}

/**
 * 記録した位置に、画像の記法を 1 行として挿入する。
 * 直前が行の途中なら改行を足し、記法の後ろには改行を付ける。続けて挿入した記法は、先に挿入した記法の後ろに並ぶ。
 * 位置が本文から失われている場合 (周りの本文が削除された場合など) は、末尾へ挿入する。
 *
 * @param ytext - 本文。
 * @param anchor - `createInsertAnchor` で記録した位置。
 * @param markdown - 画像の記法。
 */
export function insertAtAnchor(
  ytext: Y.Text,
  anchor: InsertAnchor,
  markdown: string,
): void {
  const absolute = Y.createAbsolutePositionFromRelativePosition(
    anchor,
    ytext.doc as Y.Doc,
  );
  const index =
    absolute && absolute.type === ytext ? absolute.index : ytext.length;
  const previous = index > 0 ? ytext.toString().charAt(index - 1) : '\n';
  ytext.insert(index, `${previous === '\n' ? '' : '\n'}${markdown}\n`);
}
