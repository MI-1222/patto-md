/**
 * パスコード、閲覧トークン、OAuth セッションに関する定数。
 *
 * @module
 */

/**
 * パスコードの最小文字数。
 *
 * 照合 API の試行回数の制限は、拠点ごとに数える Soft Rate Limit で、上限を保証しない。
 * 総当たりを現実的でなくするため、文字数で強さを確保する。
 * 既に設定済みのパスコードには適用せず、新しく設定または変更する場合だけ検証する。
 */
export const MIN_PASSCODE_LENGTH = 8;

/** パスコードの最大文字数。 */
export const MAX_PASSCODE_LENGTH = 32;

/** 閲覧認証トークン(`JWT`)の有効期限(秒単位、24時間)。 */
export const VIEW_TOKEN_EXPIRATION_SECONDS = 86400;

/** パスコード認証 `Cookie` 名のプレフィックス。 */
export const PASSCODE_AUTH_COOKIE_PREFIX = 'patto_doc_auth_';

/** OAuth対応プロバイダの選択肢リスト。 */
export const OAUTH_PROVIDERS = ['discord', 'github'] as const;

/**
 * OAuth対応プロバイダ種別の型。
 *
 * @useDeclaredType
 */
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

/** OAuthセッション認証 `Cookie` 名。 */
export const AUTH_SESSION_COOKIE_NAME = 'patto_session';

/** OAuth CSRF対策用 `state` `Cookie` 名。 */
export const OAUTH_STATE_COOKIE_NAME = 'patto_oauth_state';

/** OAuthリダイレクト先復帰用 `Cookie` 名。 */
export const OAUTH_RETURN_TO_COOKIE_NAME = 'patto_oauth_return_to';

/** OAuthセッションの有効期限(秒単位、7日間)。 */
export const AUTH_SESSION_EXPIRATION_SECONDS = 7 * 24 * 60 * 60;

/** OAuth `state` `Cookie` の有効期限(秒単位、5分間)。 */
export const OAUTH_STATE_EXPIRATION_SECONDS = 300;
