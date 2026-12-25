/**
 * MCP の OAuth 認可のメタデータ (`/.well-known/`) のサブルーター。
 *
 * @module
 */

import { TOKEN_SCOPES } from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import {
  MCP_OAUTH_AUTHORIZE_PAGE_PATH,
  MCP_OAUTH_REVOCATION_PATH,
  MCP_OAUTH_TOKEN_PATH,
  MCP_RESOURCE_PATHS,
} from '../lib/auth/mcp-oauth.ts';
import { resolveFrontendOrigin } from '../lib/http/origin.ts';
import type { AppEnv } from '../types.ts';

/** クライアント認証の方式。 */
const CLIENT_AUTH_METHODS = ['client_secret_post', 'client_secret_basic'];

/**
 * メタデータのサブルーター (`/.well-known`)。
 *
 * どちらも認証なしで返す。`issuer` とトークンなどのエンドポイントは要求を受けた API のオリジン、
 * 認可の画面 (`authorization_endpoint`) は Web のオリジンにする。
 * クライアントは利用者が画面で発行するため、`registration_endpoint` は返さない。
 *
 * ### `GET /.well-known/oauth-authorization-server`
 *
 * 認可サーバーのメタデータ (RFC 8414)。
 *
 * ### `GET /.well-known/oauth-protected-resource`、`.../api/mcp`、`.../mcp`
 *
 * 保護されたリソースのメタデータ (RFC 9728)。パスを付けない場合は、`/api/mcp` を返す。
 */
export const oauthMetadataRouter = new Hono<AppEnv>();

oauthMetadataRouter.get('/oauth-authorization-server', (c) => {
  const apiOrigin = new URL(c.req.url).origin;
  const webOrigin = resolveFrontendOrigin(c.req.url, c.env.FRONTEND_ORIGIN);

  return c.json({
    issuer: apiOrigin,
    authorization_endpoint: `${webOrigin}${MCP_OAUTH_AUTHORIZE_PAGE_PATH}`,
    token_endpoint: `${apiOrigin}${MCP_OAUTH_TOKEN_PATH}`,
    revocation_endpoint: `${apiOrigin}${MCP_OAUTH_REVOCATION_PATH}`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: CLIENT_AUTH_METHODS,
    revocation_endpoint_auth_methods_supported: CLIENT_AUTH_METHODS,
    // 削除を含めて全部を示し、同意の画面で利用者が選べるようにする。
    scopes_supported: TOKEN_SCOPES,
  });
});

/**
 * 指定した MCP のパスの、保護されたリソースのメタデータを返す。
 *
 * @param c - 要求のコンテキスト。
 * @param resourcePath - MCP を受け付けるパス。
 */
function respondResourceMetadata(
  c: Context<AppEnv>,
  resourcePath: (typeof MCP_RESOURCE_PATHS)[number],
): Response {
  const apiOrigin = new URL(c.req.url).origin;

  return c.json({
    resource: `${apiOrigin}${resourcePath}`,
    authorization_servers: [apiOrigin],
    scopes_supported: TOKEN_SCOPES,
    bearer_methods_supported: ['header'],
  });
}

oauthMetadataRouter.get('/oauth-protected-resource', (c) =>
  respondResourceMetadata(c, MCP_RESOURCE_PATHS[0]),
);

for (const resourcePath of MCP_RESOURCE_PATHS) {
  oauthMetadataRouter.get(`/oauth-protected-resource${resourcePath}`, (c) =>
    respondResourceMetadata(c, resourcePath),
  );
}
