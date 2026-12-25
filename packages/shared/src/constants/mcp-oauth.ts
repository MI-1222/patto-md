/**
 * Remote MCP の OAuth 認可に関する定数。
 *
 * patto-md が認可サーバーになる側の値で、GitHub と Discord のログインに使う `auth.ts` の `OAUTH_*` とは別である。
 *
 * @module
 */

/** OAuth クライアントの `client_id` の接頭辞。 */
export const MCP_OAUTH_CLIENT_ID_PREFIX = 'pmd_oci_';

/** OAuth クライアントの Client Secret の接頭辞。 */
export const MCP_OAUTH_CLIENT_SECRET_PREFIX = 'pmd_ocs_';

/** 認可コードの接頭辞。 */
export const MCP_OAUTH_AUTHORIZATION_CODE_PREFIX = 'pmd_oac_';

/** アクセストークンの接頭辞。 */
export const MCP_OAUTH_ACCESS_TOKEN_PREFIX = 'pmd_oat_';

/** リフレッシュトークンの接頭辞。 */
export const MCP_OAUTH_REFRESH_TOKEN_PREFIX = 'pmd_ort_';

/** 認可コードの有効期限 (秒、5 分)。 */
export const MCP_OAUTH_AUTHORIZATION_CODE_EXPIRATION_SECONDS = 5 * 60;

/** アクセストークンの有効期限 (秒、15 分)。 */
export const MCP_OAUTH_ACCESS_TOKEN_EXPIRATION_SECONDS = 15 * 60;

/** リフレッシュトークンの有効期限 (秒、90 日)。最後の利用を起点に数え、利用に応じて延ばす。 */
export const MCP_OAUTH_REFRESH_TOKEN_EXPIRATION_SECONDS = 90 * 24 * 60 * 60;

/** 1 ユーザーが発行できる OAuth クライアントの最大件数。 */
export const MAX_MCP_OAUTH_CLIENTS_PER_USER = 10;

/** OAuth クライアントの名前の最小文字数。 */
export const MIN_MCP_OAUTH_CLIENT_NAME_LENGTH = 1;

/** OAuth クライアントの名前の最大文字数。 */
export const MAX_MCP_OAUTH_CLIENT_NAME_LENGTH = 50;

/** 登録できるリダイレクト URI の最大文字数。 */
export const MAX_MCP_OAUTH_REDIRECT_URI_LENGTH = 512;

/** 登録を許可するリダイレクト URI のホスト名。完全一致で照合する。 */
export const MCP_OAUTH_REDIRECT_HOSTS = [
  'oauth-redirect.googleusercontent.com',
  'oauth-redirect-sandbox.googleusercontent.com',
  'oauth-redirect-test.googleusercontent.com',
] as const;

/** 登録を許可するリダイレクト URI のパスの先頭。 */
export const MCP_OAUTH_REDIRECT_PATH_PREFIXES = ['/r/', '/a/'] as const;

/** 認可の要求のクエリ文字列の最大文字数。`state` は 1,000 文字を超えることがあるため、余裕を持たせる。 */
export const MAX_MCP_OAUTH_AUTHORIZATION_QUERY_LENGTH = 8192;

/** 同意の API が、クライアントの発行者と違うアカウントを拒否するときの、エラーの詳細の値。 */
export const MCP_OAUTH_OTHER_ACCOUNT_REASON = 'mcp_oauth_other_account';
