/**
 * MCP の OAuth の同意の画面の API クライアント。
 *
 * 失敗は `ApiError` で返す。接続に失敗した場合のステータスは 0、応答の形が想定と違う場合は 502 とする。
 *
 * @module
 */

import {
  mcpOAuthAuthorizationInfoSchema,
  mcpOAuthDecisionResponseSchema,
  type McpOAuthAuthorizationInfo,
  type McpOAuthDecisionRequest,
  type McpOAuthDecisionResponse,
  type z,
} from '@patto-md/shared';
import { ApiError, getApiBaseUrl } from './client';
import { request } from './request';

/**
 * 成功した応答の形を検査する。戻り先が `https` でない応答も、ここで拒否する。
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
 * 認可の要求を検証して、同意の画面に出す内容を取得する。
 *
 * @param query - 認可の画面が受けたクエリ文字列 (先頭の `?` を除く)。そのまま API へ渡す。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 同意を求める内容か、接続元へ戻す誤り。
 * @throws {ApiError} 取得に失敗したとき。クライアントか戻り先の誤りは 400、未ログインは 401、
 *   発行者と違うアカウントは 403。
 */
export async function fetchMcpOAuthAuthorization(
  query: string,
  baseUrl: string = getApiBaseUrl(),
): Promise<McpOAuthAuthorizationInfo> {
  const operation = '接続の要求の確認';
  const json = await request<unknown>({
    url: `${baseUrl}/api/oauth/authorize?${query}`,
    method: 'GET',
    operation,
  });
  return parseResponse(mcpOAuthAuthorizationInfoSchema, json, operation);
}

/**
 * 許可か拒否を送り、接続元への戻り先を取得する。
 *
 * @param decision - 同意の画面の選択。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 認可コードか拒否を付けた戻り先。
 * @throws {ApiError} 送信に失敗したとき。要求の誤りは 400、未ログインは 401、
 *   発行者と違うアカウントか許可されていないオリジンは 403、回数の上限は 429。
 */
export async function decideMcpOAuthAuthorization(
  decision: McpOAuthDecisionRequest,
  baseUrl: string = getApiBaseUrl(),
): Promise<McpOAuthDecisionResponse> {
  const operation = '選択の送信';
  const json = await request<unknown>({
    url: `${baseUrl}/api/oauth/authorize`,
    method: 'POST',
    body: decision,
    operation,
  });
  return parseResponse(mcpOAuthDecisionResponseSchema, json, operation);
}
