/**
 * MCP の OAuth のアクセストークンから、利用者と権限を解決する処理。
 *
 * @module
 */

import { TOKEN_SCOPES, type TokenScope } from '@patto-md/shared';
import type { PatAuthContext } from '../../types.ts';
import { verifyMcpAccessToken } from './mcp-oauth-token.ts';

/** 許可の行と、そのクライアントの名前。 */
interface GrantWithClientRow {
  scopes: string;
  name: string;
}

/**
 * 保存した権限の JSON から、定義されている権限だけを取り出す。
 *
 * @param json - 許可の行の `scopes`。
 * @returns 権限の配列。配列として読めない場合は `null`。
 */
function parseScopes(json: string): TokenScope[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) {
    return null;
  }
  return TOKEN_SCOPES.filter((scope) => parsed.includes(scope));
}

/**
 * アクセストークンを確かめ、許可の行から利用者と権限を解決する。
 *
 * 署名、期限、用途を確かめてから許可の行を読むため、許可が取り消されたトークンは、
 * 期限の前でも使えない。
 *
 * @param db - D1。
 * @param token - 要求のアクセストークン。
 * @param secret - `resolveJwtSecret` で得た秘密鍵。
 * @returns 利用者と権限。`tokenId` は許可の ID、`name` はクライアントの名前。無効な場合は `null`。
 * @throws {Error} D1 の参照に失敗した場合。
 */
export async function resolveMcpOAuthAuth(
  db: D1Database,
  token: string,
  secret: string,
): Promise<PatAuthContext | null> {
  const claims = await verifyMcpAccessToken(token, secret);
  if (!claims) {
    return null;
  }

  const grant = await db
    .prepare(
      `SELECT g.scopes, c.name
       FROM oauth_grants AS g
       JOIN oauth_clients AS c ON c.id = g.client_id
       WHERE g.id = ? AND g.client_id = ? AND g.user_id = ?
         AND g.expires_at > ?`,
    )
    .bind(
      claims.grantId,
      claims.clientId,
      claims.userId,
      new Date(Date.now()).toISOString(),
    )
    .first<GrantWithClientRow>();
  if (!grant) {
    return null;
  }

  const scopes = parseScopes(grant.scopes);
  if (!scopes) {
    return null;
  }
  return {
    tokenId: claims.grantId,
    userId: claims.userId,
    name: grant.name,
    scopes,
    oauthClientId: claims.clientId,
  };
}
