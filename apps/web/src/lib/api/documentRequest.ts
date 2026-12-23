/**
 * 文書単位の API (`/api/documents/:id` 以下) へ要求を送る処理。
 *
 * 認可は、文書の `edit` トークン、またはセッションの Cookie で行う。
 * 文書の管理と、リビジョン履歴の API クライアントが共有する。
 *
 * @module
 */

import { request as sendApiRequest } from './request';

/** 要求の設定。 */
export interface DocumentRequestOptions {
  /** HTTP メソッド。 */
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** 文書の ID。 */
  documentId: string;
  /** `/api/documents/:id` の後ろに続くパス。 */
  suffix?: string;
  /** JSON で送る本文。 */
  body?: unknown;
  /** `edit` トークン。持たないログイン中の所有者とフォルダ管理者は `null` とし、セッションの Cookie で認可させる。 */
  token: string | null;
  /** 接続先 API のベース URL。 */
  baseUrl: string;
  /** 失敗の理由が得られないときの文言と、接続の失敗の文言に使う操作の名前。 */
  operation: string;
}

/**
 * API へ要求を送り、成功した応答の本文を返す。
 *
 * @param options - 要求の設定。
 * @returns 解析した応答の本文。
 * @throws {ApiError} 失敗したとき。接続に失敗した場合のステータスは 0。
 */
export function sendDocumentRequest<T>(
  options: DocumentRequestOptions,
): Promise<T> {
  const {
    method,
    documentId,
    suffix = '',
    body,
    token,
    baseUrl,
    operation,
  } = options;
  return sendApiRequest<T>({
    url: `${baseUrl}/api/documents/${encodeURIComponent(documentId)}${suffix}`,
    method,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body,
    operation,
  });
}
