/**
 * 同時編集のチケットの取得と、WebSocket の接続先の組み立て。
 *
 * ブラウザの WebSocket は `Authorization` ヘッダーを付けられない。
 * そのため、既存の認可 (編集用トークン、またはログイン中の所有者のセッション) で、
 * 短い期限のチケットを取得し、接続の URL へ付ける。
 */

import type { CollabTicketResponse } from '@patto-md/shared';
import { ApiError, getApiBaseUrl, parseRetryAfterSeconds } from '../api/client';

/** チケットの取得の設定。 */
export interface RequestTicketOptions {
  /** 文書の `edit` または `modify` のトークン。持たない所有者は `null` で、セッションの Cookie で認可させる。 */
  token: string | null;
  /** 接続先 API のベース URL。 */
  baseUrl?: string;
}

/**
 * チケットの取得の失敗から、API が示した、断りの種別を取り出す。
 *
 * @param error - 捕捉したエラー。
 * @returns 断りの種別。示されていなければ `null`。
 */
export function getCollabTicketErrorCode(error: unknown): string | null {
  const details = (error as { details?: unknown } | null)?.details;
  const code = (details as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : null;
}

/**
 * 同時編集のチケットを取得する。
 *
 * @param documentId - 文書の ID。
 * @param options - 認可に使うトークンと、接続先。
 * @returns チケットと、持ち主の権限。
 * @throws {ApiError} 取得に失敗したとき。接続に失敗した場合のステータスは 0、応答の形が想定と違う場合は 502。
 */
export async function requestCollabTicket(
  documentId: string,
  options: RequestTicketOptions,
): Promise<CollabTicketResponse> {
  const baseUrl = options.baseUrl ?? getApiBaseUrl();
  const operation = '同時編集のチケットの取得';
  let response: Response;
  try {
    response = await fetch(
      `${baseUrl}/api/documents/${encodeURIComponent(documentId)}/collab/ticket`,
      {
        method: 'POST',
        headers: options.token
          ? { Authorization: `Bearer ${options.token}` }
          : {},
        credentials: 'include',
        cache: 'no-store',
      },
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(
      `${operation}に失敗しました。APIへ接続できません: ${detail}`,
      0,
    );
  }

  if (!response.ok) {
    let message = `${operation}に失敗しました。`;
    let details: { code: string } | undefined;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string; code?: string };
      };
      if (errorJson.error?.message) {
        message = errorJson.error.message;
      }
      if (typeof errorJson.error?.code === 'string') {
        details = { code: errorJson.error.code };
      }
    } catch {
      /* 本文を解釈できないときは、既定の文言を使う。 */
    }
    throw new ApiError(message, response.status, details, {
      retryAfterSeconds: parseRetryAfterSeconds(
        response.headers.get('Retry-After'),
      ),
    });
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new ApiError(
      `${operation}の応答を解釈できませんでした。`,
      response.status,
    );
  }
  const value = json as Partial<CollabTicketResponse> | null;
  if (
    !value ||
    typeof value.ticket !== 'string' ||
    typeof value.expiresAt !== 'string' ||
    (value.role !== 'edit' && value.role !== 'modify')
  ) {
    throw new ApiError(`${operation}の応答の形式が不正です。`, 502);
  }
  return {
    ticket: value.ticket,
    expiresAt: value.expiresAt,
    role: value.role,
  };
}

/**
 * 同時編集の WebSocket の接続先 URL を組み立てる。
 *
 * @param baseUrl - 接続先 API のベース URL (`http` または `https`)。
 * @param documentId - 文書の ID。
 * @param ticket - 取得したチケット。
 * @returns `ws` または `wss` の URL。
 */
export function buildCollabWebSocketUrl(
  baseUrl: string,
  documentId: string,
  ticket: string,
): string {
  const url = new URL(
    `/api/documents/${encodeURIComponent(documentId)}/collab`,
    baseUrl,
  );
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('ticket', ticket);
  return url.toString();
}
