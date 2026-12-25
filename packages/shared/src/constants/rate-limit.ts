/**
 * API のレートリミットの上限とウィンドウ秒数。
 *
 * `_LIMIT` と `_WINDOW_SECONDS` の対で 1 つの API の制限を表す。
 *
 * @module
 */

/** アップロード署名発行APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_UPLOAD_SIGN_LIMIT = 10;

/** アップロード署名発行APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_UPLOAD_SIGN_WINDOW_SECONDS = 60;

/** ドキュメントコミットAPIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_DOCUMENT_COMMIT_LIMIT = 3;

/** ドキュメントコミットAPIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS = 60;

/** ドキュメント更新APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_DOCUMENT_UPDATE_LIMIT = 5;

/** ドキュメント更新APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS = 60;

/** 同時編集中の添付の登録APIのレートリミット上限(1分あたりの最大リクエスト数)。署名の発行と同じ回数にそろえる。 */
export const RATE_LIMIT_COLLAB_ATTACHMENT_LIMIT = 10;

/** 同時編集中の添付の登録APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_COLLAB_ATTACHMENT_WINDOW_SECONDS = 60;

/** ドキュメント整理API (フォルダへの移動とタグの付け替え) のレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT = 30;

/** ドキュメント整理APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_ORGANIZE_WINDOW_SECONDS = 60;

/** 履歴の保存の設定変更APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_LIMIT = 10;

/** 履歴の保存の設定変更APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_WINDOW_SECONDS = 60;

/** ドキュメント削除APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_DOCUMENT_DELETE_LIMIT = 5;

/** ドキュメント削除APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS = 60;

/** ドキュメント再公開・有効期限延長APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_DOCUMENT_RENEW_LIMIT = 5;

/** ドキュメント再公開・有効期限延長APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_RENEW_WINDOW_SECONDS = 60;

/** ドキュメント所有権移譲(Claim)APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_DOCUMENT_CLAIM_LIMIT = 5;

/** ドキュメント所有権移譲(Claim)APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_CLAIM_WINDOW_SECONDS = 60;

/** パスコード照合APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_VERIFY_PASSCODE_LIMIT = 5;

/** パスコード照合APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS = 60;

/**
 * 文書の閲覧 API のレートリミット上限(1分あたりの最大リクエスト数、IP 単位)。
 *
 * Web の SSR 経由の要求は数えず、API の直接の呼び出しだけを数える。
 */
export const RATE_LIMIT_DOCUMENT_VIEW_LIMIT = 60;

/** 文書の閲覧 API のレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS = 60;

/**
 * 文書の一覧 API のレートリミット上限(1分あたりの最大リクエスト数、IP 単位)。
 *
 * 一覧は D1 の読み取りが多いため、閲覧より低く抑える。
 * Web の SSR 経由の要求は数えず、API の直接の呼び出しだけを数える。
 */
export const RATE_LIMIT_DOCUMENT_LIST_LIMIT = 30;

/** 文書の一覧 API のレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_LIST_WINDOW_SECONDS = 60;

/** MCP エンドポイントのレートリミット上限(1分あたりの最大リクエスト数、ユーザー単位)。 */
export const RATE_LIMIT_MCP_REQUEST_LIMIT = 60;

/** MCP エンドポイントのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_MCP_REQUEST_WINDOW_SECONDS = 60;

/** レートリミット超過時の既定エラーメッセージ。 */
export const RATE_LIMIT_EXCEEDED_MESSAGE =
  'リクエスト回数の上限を超えました。しばらく待ってから再試行してください。';

/** OAuth認可開始APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_AUTH_START_LIMIT = 10;

/** OAuth認可開始APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_AUTH_START_WINDOW_SECONDS = 60;

/** OAuthコールバック受信APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_AUTH_CALLBACK_LIMIT = 10;

/** OAuthコールバック受信APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_AUTH_CALLBACK_WINDOW_SECONDS = 60;

/** 通報APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_DOCUMENT_REPORT_LIMIT = 3;

/** 通報APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_REPORT_WINDOW_SECONDS = 60;

/** PAT発行APIのレートリミット上限(1分あたりの最大リクエスト数、ユーザー単位)。 */
export const RATE_LIMIT_PAT_CREATE_LIMIT = 5;

/** PAT発行APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_PAT_CREATE_WINDOW_SECONDS = 60;

/** フォルダ作成 API のレートリミット上限 (1 分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_FOLDER_CREATE_LIMIT = 3;

/** フォルダ作成 API のレートリミットウィンドウ秒数 (1 分)。 */
export const RATE_LIMIT_FOLDER_CREATE_WINDOW_SECONDS = 60;

/** フォルダの更新、削除、別名の操作 API のレートリミット上限 (1 分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_FOLDER_UPDATE_LIMIT = 10;

/** フォルダの更新、削除、別名の操作 API のレートリミットウィンドウ秒数 (1 分)。 */
export const RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS = 60;

/** 表示名の更新APIのレートリミット上限(1分あたりの最大リクエスト数、ユーザー単位)。 */
export const RATE_LIMIT_PROFILE_UPDATE_LIMIT = 10;

/** 表示名の更新APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_PROFILE_UPDATE_WINDOW_SECONDS = 60;

/** MCP の OAuth クライアント発行APIのレートリミット上限(1分あたりの最大リクエスト数、ユーザー単位)。 */
export const RATE_LIMIT_MCP_OAUTH_CLIENT_CREATE_LIMIT = 5;

/** MCP の OAuth クライアント発行APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_MCP_OAUTH_CLIENT_CREATE_WINDOW_SECONDS = 60;

/** MCP の OAuth の同意APIのレートリミット上限(1分あたりの最大リクエスト数、ユーザー単位)。 */
export const RATE_LIMIT_MCP_OAUTH_CONSENT_LIMIT = 10;

/** MCP の OAuth の同意APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_MCP_OAUTH_CONSENT_WINDOW_SECONDS = 60;

/** MCP の OAuth のトークンと失効のエンドポイントのレートリミット上限(1分あたりの最大リクエスト数、クライアント単位)。 */
export const RATE_LIMIT_MCP_OAUTH_TOKEN_LIMIT = 30;

/** MCP の OAuth のトークンと失効のエンドポイントのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_MCP_OAUTH_TOKEN_WINDOW_SECONDS = 60;
