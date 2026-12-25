/**
 * MCP の OAuth クライアント (Gemini などの接続先の登録) の API クライアント。
 *
 * 失敗は `ApiError` で返す。接続に失敗した場合のステータスは 0、応答の形が想定と違う場合は 502 とする。
 *
 * @module
 */

import {
  createMcpOAuthClientResponseSchema,
  deleteMcpOAuthClientResponseSchema,
  mcpOAuthClientListResponseSchema,
  type CreateMcpOAuthClientRequest,
  type CreateMcpOAuthClientResponse,
  type McpOAuthClientListResponse,
  type z,
} from '@patto-md/shared';
import { ApiError, getApiBaseUrl } from './client';
import { request } from './request';

/**
 * 成功した応答の形を検査する。
 *
 * @param schema - 応答のスキーマ。
 * @param json - 応答の本文。
 * @param operation - 失敗の文言に使う操作の名前。
 * @returns 検査済みの値。
 * @throws {ApiError} 形が想定と違う場合 (ステータス 502)。
 */
function parseResponse<Schema extends z.ZodType>(
  schema: Schema,
  json: unknown,
  operation: string,
): z.output<Schema> {
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ApiError(`${operation}の応答の形式が不正です。`, 502);
  }
  return parsed.data;
}

/**
 * 発行済みのクライアントの一覧を取得する。
 *
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 新しい順のクライアント。
 * @throws {ApiError} 取得に失敗したとき。未ログインの場合は 401。
 */
export async function fetchMcpOAuthClients(
  baseUrl: string = getApiBaseUrl(),
): Promise<McpOAuthClientListResponse> {
  const operation = 'クライアント一覧の取得';
  const json = await request<unknown>({
    url: `${baseUrl}/api/user/oauth-clients`,
    method: 'GET',
    operation,
  });
  return parseResponse(mcpOAuthClientListResponseSchema, json, operation);
}

/**
 * クライアントを発行する。Client Secret は、この応答でしか取得できない。
 *
 * @param payload - 名前とリダイレクト URI。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 発行したクライアントと Client Secret。
 * @throws {ApiError} 発行に失敗したとき。入力が不正な場合は 400、未ログインは 401、許可されていないオリジンは 403、
 *   件数の上限は 409、回数の上限は 429。
 */
export async function createMcpOAuthClient(
  payload: CreateMcpOAuthClientRequest,
  baseUrl: string = getApiBaseUrl(),
): Promise<CreateMcpOAuthClientResponse> {
  const operation = 'クライアントの発行';
  const json = await request<unknown>({
    url: `${baseUrl}/api/user/oauth-clients`,
    method: 'POST',
    body: payload,
    operation,
  });
  return parseResponse(createMcpOAuthClientResponseSchema, json, operation);
}

/**
 * クライアントを削除する。そのクライアントを使った接続は、使えなくなる。
 *
 * @param id - `client_id`。
 * @param baseUrl - 接続先 API のベース URL。
 * @throws {ApiError} 削除に失敗したとき。未ログインは 401、許可されていないオリジンは 403、存在しない場合は 404。
 */
export async function deleteMcpOAuthClient(
  id: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<void> {
  const operation = 'クライアントの削除';
  const json = await request<unknown>({
    url: `${baseUrl}/api/user/oauth-clients/${encodeURIComponent(id)}`,
    method: 'DELETE',
    operation,
  });
  parseResponse(deleteMcpOAuthClientResponseSchema, json, operation);
}
