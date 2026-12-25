/**
 * MCP の OAuth のアクセストークンの発行と検証、PKCE の照合。
 *
 * アクセストークンは署名した JWT に接頭辞を付けた値で、D1 には保存しない。
 *
 * @module
 */

import {
  bytesToBase64Url,
  MCP_OAUTH_ACCESS_TOKEN_EXPIRATION_SECONDS,
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
} from '@patto-md/shared';
import { sign, verify } from 'hono/jwt';

/**
 * アクセストークンの署名鍵を `JWT_SECRET` から作るための接尾辞。
 * セッションと閲覧のトークンとは鍵を分け、互いに検証が通らないようにする。
 */
const ACCESS_TOKEN_KEY_SUFFIX = ':mcp-oauth-access';

/** PKCE の `code_verifier` の形式 (RFC 7636)。 */
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

/** アクセストークンが指す許可。 */
export interface McpAccessTokenClaims {
  /** 利用者 ID (`provider:providerUserId`)。 */
  userId: string;
  /** `client_id`。 */
  clientId: string;
  /** 許可の行の ID。 */
  grantId: string;
}

/**
 * アクセストークンを作る。
 *
 * @param claims - 許可の内容。
 * @param secret - `resolveJwtSecret` で得た秘密鍵。
 * @returns 接頭辞を付けたアクセストークン。
 */
export async function createMcpAccessToken(
  claims: McpAccessTokenClaims,
  secret: string,
): Promise<string> {
  const issuedAt = Math.floor(Date.now() / 1000);
  const token = await sign(
    {
      sub: claims.userId,
      cid: claims.clientId,
      gid: claims.grantId,
      iat: issuedAt,
      exp: issuedAt + MCP_OAUTH_ACCESS_TOKEN_EXPIRATION_SECONDS,
    },
    `${secret}${ACCESS_TOKEN_KEY_SUFFIX}`,
    'HS256',
  );
  return `${MCP_OAUTH_ACCESS_TOKEN_PREFIX}${token}`;
}

/**
 * アクセストークンの接頭辞、署名、期限を確かめる。
 *
 * 許可が取り消されていないかは確かめないため、呼び出し側で許可の行を読む。
 *
 * @param token - 要求のトークン。
 * @param secret - `resolveJwtSecret` で得た秘密鍵。
 * @returns 許可の内容。無効な場合は `null`。
 */
export async function verifyMcpAccessToken(
  token: string,
  secret: string,
): Promise<McpAccessTokenClaims | null> {
  if (!token.startsWith(MCP_OAUTH_ACCESS_TOKEN_PREFIX)) {
    return null;
  }
  try {
    const payload = await verify(
      token.slice(MCP_OAUTH_ACCESS_TOKEN_PREFIX.length),
      `${secret}${ACCESS_TOKEN_KEY_SUFFIX}`,
      'HS256',
    );
    const { sub, cid, gid } = payload;
    if (
      typeof sub !== 'string' ||
      typeof cid !== 'string' ||
      typeof gid !== 'string'
    ) {
      return null;
    }
    return { userId: sub, clientId: cid, grantId: gid };
  } catch {
    return null;
  }
}

/**
 * PKCE (`S256`) の `code_verifier` が、認可の要求の `code_challenge` に対応するかを判定する。
 *
 * @param codeVerifier - トークンの要求の値。
 * @param codeChallenge - 認可コードと共に保存した値。
 * @returns 形式が正しく、ハッシュが一致する場合は `true`。
 */
export async function verifyPkceCodeVerifier(
  codeVerifier: string,
  codeChallenge: string,
): Promise<boolean> {
  if (!CODE_VERIFIER_PATTERN.test(codeVerifier)) {
    return false;
  }
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(codeVerifier),
  );
  return bytesToBase64Url(new Uint8Array(digest)) === codeChallenge;
}
