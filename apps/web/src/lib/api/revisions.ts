/**
 * 文書のリビジョン履歴の API クライアント。
 *
 * 履歴の一覧と過去版の本文の取得は、文書を閲覧できる要求であれば誰でも呼べる。
 * パスコード保護の文書は、閲覧の Cookie (解錠の後に発行される) を、認証情報として送って認可する。
 * 履歴の保存の設定の変更は、文書の `edit` トークン、またはログイン中の所有者のセッションで認可する。
 * 失敗は `ApiError` で返し、応答の形が想定と違う場合も `ApiError` にする。
 *
 * @module
 */

import {
  documentRevisionDetailResponseSchema,
  documentRevisionListResponseSchema,
  documentRevisionSettingsResponseSchema,
  type DocumentRevisionDetailResponse,
  type DocumentRevisionListResponse,
  type DocumentRevisionSettingsResponse,
} from '@patto-md/shared';
import { ApiError, getApiBaseUrl } from './client';
import { sendDocumentRequest } from './documentRequest';

/** 応答の検証に使うスキーマの、必要な範囲の形。 */
interface ResponseSchema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

/**
 * 応答を、スキーマで検証して返す。
 *
 * @param schema - 応答のスキーマ。
 * @param value - 解析済みの応答の本文。
 * @param operation - 失敗の文言に使う操作の名前。
 * @returns 検証済みの値。
 * @throws {ApiError} 形式が不正な場合。ステータスは 502 とする。
 */
function parseResponse<T>(
  schema: ResponseSchema<T>,
  value: unknown,
  operation: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ApiError(`${operation}の応答の形式が不正です。`, 502);
  }
  return parsed.data;
}

/**
 * 履歴の一覧を取得する。新しい版から順に並ぶ。履歴を保存していない文書は、`enabled` が `false` で空の一覧になる。
 *
 * @param documentId - 文書の ID。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 履歴の一覧と、履歴の保存の設定。
 * @throws {ApiError} 取得に失敗したとき。接続に失敗した場合のステータスは 0。
 */
export async function fetchRevisionList(
  documentId: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentRevisionListResponse> {
  const operation = '履歴の一覧の取得';
  const json = await sendDocumentRequest<unknown>({
    method: 'GET',
    documentId,
    suffix: '/revisions',
    token: null,
    baseUrl,
    operation,
  });
  return parseResponse(documentRevisionListResponseSchema, json, operation);
}

/**
 * 指定した版の本文を取得する。
 *
 * @param documentId - 文書の ID。
 * @param revisionNumber - 版の番号。1 以上の整数。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 版のタイトルと Markdown 本文。
 * @throws {ApiError} 取得に失敗したとき。版が無い場合は 404。
 */
export async function fetchRevision(
  documentId: string,
  revisionNumber: number,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentRevisionDetailResponse> {
  const operation = '履歴の本文の取得';
  const json = await sendDocumentRequest<unknown>({
    method: 'GET',
    documentId,
    suffix: `/revisions/${revisionNumber}`,
    token: null,
    baseUrl,
    operation,
  });
  return parseResponse(documentRevisionDetailResponseSchema, json, operation);
}

/**
 * 履歴の保存の設定を変える。無効にすると、その文書の履歴がすべて削除され、元に戻せない。
 *
 * @param documentId - 文書の ID。
 * @param enabled - 履歴を保存するか。
 * @param token - `edit` トークン。持たないログイン中の所有者は `null`。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 変更後の設定と、削除した履歴の件数。
 * @throws {ApiError} 失敗したとき。権限が無い場合は 401 か 403。
 */
export async function updateRevisionSettings(
  documentId: string,
  enabled: boolean,
  token: string | null,
  baseUrl: string = getApiBaseUrl(),
): Promise<DocumentRevisionSettingsResponse> {
  const operation = '履歴の設定の変更';
  const json = await sendDocumentRequest<unknown>({
    method: 'PATCH',
    documentId,
    suffix: '/revisions',
    body: { enabled },
    token,
    baseUrl,
    operation,
  });
  return parseResponse(documentRevisionSettingsResponseSchema, json, operation);
}
