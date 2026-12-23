/**
 * 文書のタイトル、slug、状態、公開範囲、リビジョンに関する制約値。
 *
 * @module
 */

/** ドキュメントタイトルの最小文字数。 */
export const MIN_TITLE_LENGTH = 1;

/** ドキュメントタイトルの最大文字数。 */
export const MAX_TITLE_LENGTH = 100;

/** 文書の要約・抜粋の最大文字数。 */
export const MAX_DESCRIPTION_LENGTH = 500;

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

/** 文書一覧のタイトル検索 (`q`) の最大文字数。前後の空白を除いた後の長さで数える。 */
export const MAX_DOCUMENT_TITLE_QUERY_LENGTH = 100;
