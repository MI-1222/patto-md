import { ApiError, fetchDocumentOwnership } from '../api/client';

/** 所有者の照会の結果。`failed` は、所有者かどうかを確かめられなかったことを表す。 */
export type DocumentOwnership =
  | { status: 'owner' }
  | { status: 'notOwner' }
  | { status: 'failed'; error: unknown };

/** 所有者でないことを示す、通常の応答のステータス。 */
const NOT_OWNER_STATUSES: readonly number[] = [401, 403, 404];

/**
 * ログイン中のアカウントが文書の所有者かを照会し、結果を分類する。
 *
 * 401、403、404 は所有者でないことを示す通常の結果とする。
 * 通信の失敗、5xx、レート制限の 429 などは、所有者でないとは区別して `failed` にする。
 * どちらの場合も、呼び出し側は編集の権限を与えないこと。例外は投げない。
 *
 * @param documentId - 文書の ID。
 * @param apiBaseUrl - 接続先 API のベース URL。
 * @returns 照会の結果。
 */
export async function checkDocumentOwnership(
  documentId: string,
  apiBaseUrl?: string,
): Promise<DocumentOwnership> {
  try {
    const isOwner = await fetchDocumentOwnership(documentId, apiBaseUrl);
    return { status: isOwner ? 'owner' : 'notOwner' };
  } catch (error) {
    const isNotOwner =
      error instanceof ApiError && NOT_OWNER_STATUSES.includes(error.status);
    return isNotOwner ? { status: 'notOwner' } : { status: 'failed', error };
  }
}
