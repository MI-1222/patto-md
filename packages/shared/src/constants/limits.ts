/**
 * システム全体で共有する制約値および定数定義。
 */

/** 単一ファイルの最大サイズ(バイト単位、10MB)。 */
export const MAX_SINGLE_FILE_SIZE = 10 * 1024 * 1024;

/** ドキュメント全体の合計最大ファイルサイズ(バイト単位、30MB)。 */
export const MAX_TOTAL_FILE_SIZE = 30 * 1024 * 1024;

/** OGP 画像 (ブラウザが生成する PNG) の最大サイズ (バイト単位、300KB)。 */
export const MAX_OGP_IMAGE_SIZE = 300 * 1024;

/**
 * 文書のメタデータだけを求めたときに、本文から読む先頭のバイト数。
 * 説明文の抽出と先頭画像の検出に使い、大きい文書でも読む量を一定に抑える。
 */
export const DOCUMENT_META_EXCERPT_BYTES = 8 * 1024;

/** OGP 画像の MIME タイプ。 */
export const OGP_IMAGE_MIME_TYPE = 'image/png';

/**
 * パスコード保護の文書とフォルダに OGP 画像を指定したときの、API のエラーの文言。
 * 画像には題名と説明が描かれるため、保護の文書には付けられない。クライアントは、この文言を見て画像なしでやり直す。
 */
export const OGP_IMAGE_PROTECTED_MESSAGE =
  'パスコード保護の文書には、OGP 画像を設定できません。';

/** 1 つの文書に紐づけられる添付ファイルの最大件数。 */
export const MAX_ATTACHMENTS_PER_DOCUMENT = 50;

/** 許可する画像MIMEタイプのリスト。 */
export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
] as const;

/** 許可する画像MIMEタイプの型。 */
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

/** 許可するテキストMIMEタイプのリスト。 */
export const ALLOWED_TEXT_MIME_TYPES = ['text/markdown', 'text/plain'] as const;

/** 許可するテキストMIMEタイプの型。 */
export type AllowedTextMimeType = (typeof ALLOWED_TEXT_MIME_TYPES)[number];

/** アップロードを許可する全MIMEタイプのリスト。 */
export const ALLOWED_MIME_TYPES = [
  ...ALLOWED_IMAGE_MIME_TYPES,
  ...ALLOWED_TEXT_MIME_TYPES,
] as const;

/** アップロードを許可するMIMEタイプの型。 */
export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

/** ドキュメントタイトルの最小文字数。 */
export const MIN_TITLE_LENGTH = 1;

/** ドキュメントタイトルの最大文字数。 */
export const MAX_TITLE_LENGTH = 100;

/** 文書の要約・抜粋の最大文字数。 */
export const MAX_DESCRIPTION_LENGTH = 500;

/** 添付ファイル名の最大文字数。 */
export const MAX_FILE_NAME_LENGTH = 255;

/** MCP の 1 回の要求で渡せる添付画像の最大件数。 */
export const MAX_MCP_IMAGES_PER_REQUEST = 10;

/** 公開用Slugの文字数(NanoID Base62)。 */
export const SLUG_LENGTH = 12;

/** 公開用Slugの検証用正規表現パターン。 */
export const SLUG_PATTERN = /^[A-Za-z0-9]{12}$/;

/**
 * 文書の一覧 (`GET /api/documents?ids=`) で一度に指定できる ID の最大件数。
 *
 * 重複を除いた件数に適用し、超えた要求は 400 になる。
 * Web がローカルストレージに保持する ID の件数と同じ値にしている。
 */
export const MAX_DOCUMENT_LIST_IDS = 100;

/** 有効期限プリセットの選択肢リスト。 */
export const EXPIRATION_PRESETS = ['1day', '7days', '30days', 'never'] as const;

/** 有効期限プリセットの型。 */
export type ExpirationPreset = (typeof EXPIRATION_PRESETS)[number];

/** 各有効期限プリセットに対応する秒数マッピング(neverはnull)。 */
export const EXPIRATION_SECONDS_MAP: Record<ExpirationPreset, number | null> = {
  '1day': 86400,
  '7days': 604800,
  '30days': 2592000,
  never: null,
};

/**
 * 有効期限 (`expires_at`) を過ぎた文書を、所有者とフォルダ管理者だけが扱える猶予の日数。
 *
 * 一般の閲覧は、有効期限を過ぎた時点で遮断する。R2 の物理削除だけを、この日数だけ遅らせる。
 */
export const EXPIRATION_GRACE_PERIOD_DAYS = 7;

/** 猶予の期間を、ミリ秒で表した値。 */
export const EXPIRATION_GRACE_PERIOD_MS =
  EXPIRATION_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;

/**
 * 有効期限が近いとみなす日数。
 *
 * 有効期限までの残りがこの日数以内の文書を、一覧の絞り込みで期限接近として扱う。
 */
export const EXPIRATION_APPROACHING_DAYS = 3;

/** 期限接近とみなす期間を、ミリ秒で表した値。 */
export const EXPIRATION_APPROACHING_MS =
  EXPIRATION_APPROACHING_DAYS * 24 * 60 * 60 * 1000;

/**
 * 有効期限プリセットごとの、R2 のライフサイクルルールが物理削除するまでの日数。
 *
 * 有効期限の日数に猶予の日数を足した値である。`never` は削除しない。
 * 起点は、R2 のオブジェクトを作った (アップロードした) 時点である。有効期限の起点は文書を登録した時点のため、
 * アップロードから登録までの時間だけ、猶予の終わりより先に削除の対象になりうる。
 * R2 のライフサイクルルールは、バケットの設定として手作業で適用する。
 */
export const R2_LIFECYCLE_DELETE_DAYS_MAP: Record<
  ExpirationPreset,
  number | null
> = {
  '1day': 1 + EXPIRATION_GRACE_PERIOD_DAYS,
  '7days': 7 + EXPIRATION_GRACE_PERIOD_DAYS,
  '30days': 30 + EXPIRATION_GRACE_PERIOD_DAYS,
  never: null,
};

/** 有効期限プリセットに対応するR2オブジェクトキーのプレフィックスマッピング。 */
export const EXPIRATION_R2_PREFIX_MAP: Record<ExpirationPreset, string> = {
  '1day': 'exp-1d/',
  '7days': 'exp-7d/',
  '30days': 'exp-30d/',
  never: 'permanent/',
};

/** R2オブジェクトキーの有効期限プレフィックス型。 */
export type ExpirationR2Prefix =
  (typeof EXPIRATION_R2_PREFIX_MAP)[ExpirationPreset];

/** R2 Presigned PUT URL の有効期限(秒単位、5分)。 */
export const PRESIGNED_URL_EXPIRATION_SECONDS = 300;

/**
 * Presigned PUT の署名に含める、条件付き書き込みのヘッダー名。
 *
 * クライアントは、署名 URL への PUT に、このヘッダーを `PRESIGNED_PUT_CONDITION_VALUE` の値で付ける。
 * 付けない PUT は署名が一致せず、R2 が拒否する。
 */
export const PRESIGNED_PUT_CONDITION_HEADER = 'If-None-Match';

/** Presigned PUT の条件付き書き込みのヘッダーの値。同じキーにオブジェクトが無い場合に限って書き込ませる。 */
export const PRESIGNED_PUT_CONDITION_VALUE = '*';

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

/**
 * MCP で受け付ける Markdown 本文の最大サイズ(UTF-8 のバイト数、1 MiB)。
 *
 * MCP の本文は JSON に埋め込んで Workers が受け取るため、直接アップロードする経路の上限より小さい。
 * 入力の本文に加え、画像パスを配信 URL に置換して保存する本文にも適用する。
 * MCP で保存した本文は、そのまま `update_document` に渡せる大きさになる。
 */
export const MAX_MCP_CONTENT_BYTES = 1024 * 1024;

/** MCP の一覧の取得 (`list_documents`、`list_folders`) の、1 ページあたりの既定の件数。 */
export const MCP_LIST_DEFAULT_LIMIT = 20;

/** MCP の一覧の取得の、1 ページあたりの最大件数。 */
export const MCP_LIST_MAX_LIMIT = 50;

/** 1 つの文書に保持するリビジョンの最大件数。超えた分は、古い版から削除する。 */
export const MAX_DOCUMENT_REVISIONS = 30;

/** リビジョンを作った更新の経路の選択肢リスト。REST API (Web と CLI を含む) と MCP を区別する。 */
export const DOCUMENT_REVISION_SOURCES = ['api', 'mcp'] as const;

/**
 * リビジョンを作った更新の実行者の種別の選択肢リスト。
 * 利用者の識別子は公開せず、利用者か、トークンだけで更新した者かを区別する。
 */
export const DOCUMENT_REVISION_ACTOR_KINDS = ['user', 'token'] as const;

/** 文書の公開状態の選択肢リスト。 */
export const DOCUMENT_STATUSES = [
  'published',
  'expired',
  'deleted',
  'suspended',
] as const;

/** ドキュメント公開範囲の選択肢リスト。 */
export const DOCUMENT_VISIBILITIES = [
  'public',
  'unlisted',
  'protected',
] as const;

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

/** レートリミット超過時の既定エラーメッセージ。 */
export const RATE_LIMIT_EXCEEDED_MESSAGE =
  'リクエスト回数の上限を超えました。しばらく待ってから再試行してください。';

/** OAuth対応プロバイダの選択肢リスト。 */
export const OAUTH_PROVIDERS = ['discord', 'github'] as const;

/** OAuth対応プロバイダ種別の型。 */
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

/** OAuth認可開始APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_AUTH_START_LIMIT = 10;

/** OAuth認可開始APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_AUTH_START_WINDOW_SECONDS = 60;

/** OAuthコールバック受信APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_AUTH_CALLBACK_LIMIT = 10;

/** OAuthコールバック受信APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_AUTH_CALLBACK_WINDOW_SECONDS = 60;

/** 通報理由の選択肢リスト。 */
export const ABUSE_REPORT_REASONS = [
  'spam',
  'phishing',
  'malware',
  'illegal',
  'other',
] as const;

/** 通報理由種別の型。 */
export type AbuseReportReason = (typeof ABUSE_REPORT_REASONS)[number];

/** 通報理由の表示用ラベルマッピング。 */
export const ABUSE_REPORT_REASON_LABELS: Record<AbuseReportReason, string> = {
  spam: 'スパム・広告目的の投稿',
  phishing: 'フィッシング・詐欺サイトへの誘導',
  malware: 'マルウェア・悪意あるスクリプトの配布',
  illegal: '違法コンテンツ・著作権侵害',
  other: 'その他（利用規約違反）',
};

/** 通報詳細テキストの最大文字数。 */
export const MAX_ABUSE_REPORT_DETAILS_LENGTH = 500;

/** 通報APIのレートリミット上限(1分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_DOCUMENT_REPORT_LIMIT = 3;

/** 通報APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_DOCUMENT_REPORT_WINDOW_SECONDS = 60;

/** PAT発行APIのレートリミット上限(1分あたりの最大リクエスト数、ユーザー単位)。 */
export const RATE_LIMIT_PAT_CREATE_LIMIT = 5;

/** PAT発行APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_PAT_CREATE_WINDOW_SECONDS = 60;

/** フォルダの slug の最小文字数。 */
export const MIN_FOLDER_SLUG_LENGTH = 3;

/** フォルダの slug の最大文字数。 */
export const MAX_FOLDER_SLUG_LENGTH = 40;

/**
 * フォルダの slug の形式。
 *
 * 小文字の英数字とハイフンだけを使い、ハイフンは先頭、末尾、連続を許さない。
 * 長さは `MIN_FOLDER_SLUG_LENGTH` と `MAX_FOLDER_SLUG_LENGTH` で別に検査する。
 */
export const FOLDER_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** ランダムに生成するフォルダの slug の既定の文字数。 */
export const RANDOM_FOLDER_SLUG_LENGTH = 12;

/**
 * ランダムに生成するフォルダの slug の最小文字数。
 * 推測されにくさに頼る URL のため、36 種の文字で 8 文字 (約 2.8 兆通り) を下限にする。
 */
export const MIN_RANDOM_FOLDER_SLUG_LENGTH = 8;

/**
 * フォルダの slug として使えない予約語。
 *
 * サービスの機能名や、将来の経路と紛らわしい語を含む。
 * 別名にも同じ制限を適用する。比較は小文字にそろえた後の完全一致で行う。
 */
export const RESERVED_FOLDER_SLUGS = [
  'about',
  'abuse',
  'admin',
  'administrator',
  'aliases',
  'all',
  'api',
  'assets',
  'auth',
  'create',
  'delete',
  'docs',
  'documents',
  'edit',
  'explore',
  'folder',
  'folders',
  'health',
  'help',
  'index',
  'login',
  'logout',
  'mcp',
  'migrate',
  'mine',
  'new',
  'null',
  'oauth',
  'privacy',
  'resolve',
  'root',
  'search',
  'settings',
  'static',
  'support',
  'system',
  'tag',
  'tags',
  'terms',
  'tokens',
  'undefined',
  'upload',
  'user',
  'users',
  'www',
] as const;

/** タグの最大文字数 (正規化の後のコードポイント数)。 */
export const MAX_TAG_LENGTH = 32;

/** フォルダの公開範囲の選択肢リスト。文書の公開範囲と同じ値を使う。 */
export const FOLDER_VISIBILITIES = DOCUMENT_VISIBILITIES;

/** 1 つのフォルダに付けられる別名の最大件数。 */
export const MAX_FOLDER_ALIASES = 5;

/** フォルダの名前の最小文字数。文書のタイトルと同じ値を使う。 */
export const MIN_FOLDER_TITLE_LENGTH = MIN_TITLE_LENGTH;

/** フォルダの名前の最大文字数。文書のタイトルと同じ値を使う。 */
export const MAX_FOLDER_TITLE_LENGTH = MAX_TITLE_LENGTH;

/**
 * 1 つの文書に付けられるタグの最大件数。
 * 利用者全体や、システム全体で作れるタグの種類の数には、上限を設けない。
 */
export const MAX_TAGS_PER_DOCUMENT = 30;

/**
 * 1 つのフォルダの部分木 (子孫のフォルダを含む) の文書で使えるタグの種類の上限の既定値。
 * フォルダの管理者は、フォルダごとにこの値より下げられるが、上げられない。DB の列の制約も同じ値を持つ。
 */
export const MAX_TAGS_PER_FOLDER = 200;

/** 文書一覧のタイトル検索 (`q`) の最大文字数。前後の空白を除いた後の長さで数える。 */
export const MAX_DOCUMENT_TITLE_QUERY_LENGTH = 100;

/** タグの件数の一覧で、件数の上限を指定しなかったときの件数。 */
export const TAG_COUNT_DEFAULT_LIMIT = 50;

/** タグの件数の一覧で、一度に返せるタグの最大件数。 */
export const MAX_TAG_COUNT_LIMIT = 100;

/**
 * 全体の公開一覧のタグの件数を数える、新しい公開文書の件数。
 * 全体の文書を数えると、タグの行の総数に比例して D1 の読み取りが増えるため、最近の文書に限る。
 */
export const PUBLIC_TAG_COUNT_RECENT_DOCUMENTS = 500;

/** タグの絞り込みの式の最大文字数 (UTF-16 のコード単位)。 */
export const MAX_TAG_FILTER_LENGTH = 500;

/**
 * タグの絞り込みの式に書けるタグの最大数 (同じタグの重複も数える)。
 * 1 つのタグが 1 つの束縛変数になるため、D1 の 1 クエリの束縛変数の上限 (100 個) に収まる値にする。
 */
export const MAX_TAG_FILTER_TERMS = 20;

/** タグの絞り込みの式で、括弧を入れ子にできる最大の深さ。SQL の入れ子の深さを抑える。 */
export const MAX_TAG_FILTER_DEPTH = 5;

/** フォルダ作成 API のレートリミット上限 (1 分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_FOLDER_CREATE_LIMIT = 3;

/** フォルダ作成 API のレートリミットウィンドウ秒数 (1 分)。 */
export const RATE_LIMIT_FOLDER_CREATE_WINDOW_SECONDS = 60;

/** フォルダの更新、削除、別名の操作 API のレートリミット上限 (1 分あたりの最大リクエスト数)。 */
export const RATE_LIMIT_FOLDER_UPDATE_LIMIT = 10;

/** フォルダの更新、削除、別名の操作 API のレートリミットウィンドウ秒数 (1 分)。 */
export const RATE_LIMIT_FOLDER_UPDATE_WINDOW_SECONDS = 60;

/** 1 人が所有できるフォルダの最大件数 (階層の子フォルダも含む)。 */
export const MAX_FOLDERS_PER_OWNER = 100;

/**
 * フォルダの階層の最大の段数。最上位のフォルダを 1 段として数える。
 * 最上位の深さが 0 なので、深さは 0 以上 `MAX_FOLDER_DEPTH` 未満になる。
 */
export const MAX_FOLDER_DEPTH = 10;

/** 表示名の更新APIのレートリミット上限(1分あたりの最大リクエスト数、ユーザー単位)。 */
export const RATE_LIMIT_PROFILE_UPDATE_LIMIT = 10;

/** 表示名の更新APIのレートリミットウィンドウ秒数(1分)。 */
export const RATE_LIMIT_PROFILE_UPDATE_WINDOW_SECONDS = 60;
