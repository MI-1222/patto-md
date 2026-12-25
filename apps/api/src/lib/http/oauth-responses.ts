/**
 * OAuth の認可サーバーのエラー応答。
 *
 * ほかの API の `{ error: { message } }` と違い、`{ error: <コード> }` の形にする (RFC 6749 5.2)。
 *
 * @module
 */

import type { Context } from 'hono';
import type { AppEnv } from '../../types.ts';

/** `error` の値。 */
export type OAuthErrorCode =
  | 'invalid_request'
  | 'invalid_client'
  | 'invalid_grant'
  | 'invalid_scope'
  | 'invalid_target'
  | 'unsupported_grant_type'
  | 'server_error';

/**
 * OAuth のエラー応答を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param error - `error` の値。
 * @param status - 状態コード。
 */
export function respondOAuthError(
  c: Context<AppEnv>,
  error: OAuthErrorCode,
  status: 400 | 401 | 500 = 400,
): Response {
  return c.json({ error }, status);
}
