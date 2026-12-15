/**
 * 文書の管理 (整理、再公開、削除) の API クライアント。
 *
 * 認可は、文書の `edit` トークン、またはセッションの Cookie (ログイン中の所有者、整理と削除はフォルダ管理者も) で行う。
 * 再公開は、フォルダ管理者には認可されない。
 * そのため、すべての要求に認証情報を含める。失敗は `ApiError` で返し、メッセージには API の理由を使う。
 */

import type {
  DocumentDeleteResponse,
  DocumentOrganizeRequest,
  DocumentOrganizeResponse,
  DocumentRenewResponse,
  ExpirationPreset,
} from '@patto-md/shared';
import { ApiError, getApiBaseUrl, parseRetryAfterSeconds } from './client';

/** 要求の設定。 */
export interface RequestOptions {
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
export async function sendRequest<T>(options: RequestOptions): Promise<T> {
  const {
    method,
    documentId,
    suffix = '',
    body,
    token,
    baseUrl,
    operation,
  } = options;
  const url = `${baseUrl}/api/documents/${encodeURIComponent(documentId)}${suffix}`;

  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'include',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`${operation}APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let message = `${operation}に失敗しました。`;
    let details: unknown;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; details?: unknown };
      };
      if (errorJson.error?.message) {
        message = errorJson.error.message;
      }
      details = errorJson.error?.details;
    } catch {
      /* 本文を解釈できないときは、既定の文言を使う。 */
    }
    throw new ApiError(message, response.status, details, {
      retryAfterSeconds: parseRetryAfterSeconds(
        response.headers.get('Retry-After'),
      ),
    });
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(
      `${operation}の応答を解釈できませんでした。`,
      response.status,
    );
  }
}

/**
 * 文書を整理する。フォルダへの移動と、タグの付け替えを、本文を送らずに行う。
 *
 * `folderId` に `null` を指定するとフォルダから外す。`tags` は指定した内容で置き換える。
 * 移動先には、投稿できる権限 (管理者、または投稿を受け付けるフォルダ) が要る。
 *
 * @param documentId - 文書の ID。
 * @param request - 整理の要求。`folderId` と `tags` の少なくとも 1 つを指定する。
 * @param token - `edit` トークン。持たない場合は `null`。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 整理後の所属とタグ。
 * @throws {ApiError} 失敗したとき。認可の後の競合や、タグの種類の上限の超過は 409。
 */
export function organizeDocument(
  documentId: string,
  request: DocumentOrganizeRequest,
  token: string | null,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentOrganizeResponse> {
  return sendRequest({
    method: 'PATCH',
    documentId,
    suffix: '/organize',
    body: request,
    token,
    baseUrl,
    operation: '文書の整理',
  });
}

/**
 * 文書を再公開する。現在時刻を起点に、有効期限を選んだ期間で計算し直す。
 *
 * 期限切れ (猶予の期間内を含む) の文書も、再公開すると閲覧できる状態に戻る。
 *
 * @param documentId - 文書の ID。
 * @param expiration - 新しい有効期限。
 * @param token - `edit` トークン。持たない場合は `null`。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 更新後の有効期限。
 * @throws {ApiError} 失敗したとき。実体が無い場合は 410、競合は 409。
 */
export function renewDocument(
  documentId: string,
  expiration: ExpirationPreset,
  token: string | null,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentRenewResponse> {
  return sendRequest({
    method: 'POST',
    documentId,
    suffix: '/renew',
    body: { expiration },
    token,
    baseUrl,
    operation: '文書の再公開',
  });
}

/**
 * 文書を削除する。以降の閲覧と更新はできなくなる。
 *
 * 文書の `edit` 権限を持つ人に加え、所属するフォルダの管理者も、投稿された文書を削除できる。
 *
 * @param documentId - 文書の ID。
 * @param token - `edit` トークン。持たない場合は `null`。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 削除の結果。
 * @throws {ApiError} 失敗したとき。認可の後に所属が変わった場合は 409。
 */
export function deleteDocument(
  documentId: string,
  token: string | null,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentDeleteResponse> {
  return sendRequest({
    method: 'DELETE',
    documentId,
    token,
    baseUrl,
    operation: '文書の削除',
  });
}
