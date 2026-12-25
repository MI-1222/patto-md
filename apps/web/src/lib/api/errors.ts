/**
 * API 通信の失敗を表すエラー型と、関連する判定。
 * 例外から画面に出す文言を取り出す `getErrorMessage` も、この失敗を主な対象として置く。
 *
 * @module
 */

import {
  DOCUMENT_MODIFIED_REASON,
  MCP_OAUTH_OTHER_ACCOUNT_REASON,
  TOKEN_REJECTED_REASON,
  type DocumentFolderSummary,
  type DocumentResponse,
  type FolderResponse,
} from '@patto-md/shared';

/**
 * API通信時のエラーを表現するクラス。
 */
export class ApiError extends Error {
  /** HTTPステータスコード。 */
  readonly status: number;
  /** 詳細情報オブジェクト。 */
  readonly details?: unknown;
  /** 回数の上限 (429) で断られたとき、`Retry-After` が示す、やり直せるまでの秒数。示されなかった場合は `undefined`。 */
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    status: number,
    details?: unknown,
    options: { retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

/**
 * 更新が、編集の元にした版の後に他の更新があったために断られた (409) エラーか判定する。
 *
 * 更新の要求に `expectedUpdatedAt` を指定した場合に限り、API が返す。
 * 他の 409 (他の操作との競合、キーの重複) は含めない。
 *
 * @param error - 捕捉したエラー。
 * @returns 統合が要る断りなら `true`。
 */
export function isDocumentModifiedError(error: unknown): error is ApiError {
  if (!(error instanceof ApiError) || error.status !== 409) return false;
  const details = error.details;
  return (
    typeof details === 'object' &&
    details !== null &&
    (details as { reason?: unknown }).reason === DOCUMENT_MODIFIED_REASON
  );
}

/**
 * 認証が必要な API が、未認証(ログインの期限切れなど)を理由に断ったかを返す。
 *
 * 状態コードだけで判定する。エラーの文言に `401` が含まれるかどうかでは判定しない。
 *
 * @param error - 捕捉したエラー。
 * @returns 状態コードが 401 の `ApiError` なら `true`。
 */
export function isUnauthorizedError(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 401;
}

/**
 * 更新などの認可が、送ったトークンの無効 (形式の不正、未指定、ロールの不足) を理由に断られたエラーか判定する。
 *
 * API が示す `details.reason` で判定する。凍結、ストレージへの転送の失敗、通信エラーなど、
 * トークンが有効でも起きる 401 と 403 は該当しない。
 *
 * @param error - 捕捉したエラー。
 * @returns トークンの無効による断りなら `true`。
 */
export function isTokenRejectedError(error: unknown): error is ApiError {
  if (!(error instanceof ApiError)) return false;
  const details = error.details;
  return (
    typeof details === 'object' &&
    details !== null &&
    (details as { reason?: unknown }).reason === TOKEN_REJECTED_REASON
  );
}

/**
 * OAuth の同意が、クライアントの発行者と違うアカウントでのログインを理由に断られたエラーか判定する。
 *
 * API が示す `details.reason` で判定する。許可されていないオリジンなど、ほかの 403 は該当しない。
 *
 * @param error - 捕捉したエラー。
 * @returns 発行者と違うアカウントによる断りなら `true`。
 */
export function isOtherAccountError(error: unknown): error is ApiError {
  if (!(error instanceof ApiError) || error.status !== 403) return false;
  const details = error.details;
  return (
    typeof details === 'object' &&
    details !== null &&
    (details as { reason?: unknown }).reason === MCP_OAUTH_OTHER_ACCOUNT_REASON
  );
}

/**
 * `Retry-After` ヘッダーの値を、秒数として読む。
 *
 * 秒数の形式のみを扱い、日時の形式や不正な値は `undefined` とする。
 * API は常に秒数で返す。
 *
 * @param value - ヘッダーの値。無ければ `null`。
 * @returns 0 以上の整数の秒数。読めない場合は `undefined`。
 */
export function parseRetryAfterSeconds(
  value: string | null,
): number | undefined {
  if (value === null || !/^\d+$/.test(value.trim())) {
    return undefined;
  }
  return Number.parseInt(value.trim(), 10);
}

/**
 * 例外から、利用者に見せる理由の文言を取り出す。
 *
 * @param error - 捕捉した例外。
 * @param fallback - 例外から理由を取れないときの文言。
 * @returns `Error` のメッセージ。`Error` でない場合と、メッセージが空の場合は `fallback`。
 */
export function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * パスコード保護の文書で、本文が伏せられた応答を表すエラー。
 *
 * 本文を必要とする呼び出しが、空の本文を成功として扱わないようにするために投げる。
 * 解錠の画面の表示など、伏せられた状態を扱う呼び出しは、`fetchDocument` の `allowMasked` を指定して、例外にせず受け取る。
 */
export class ProtectedDocumentError extends ApiError {
  /** 本文と添付が伏せられた、保護文書の情報。 */
  readonly document: DocumentResponse;
  /** 原因のフォルダ。パスコード保護のフォルダが原因の場合に限り、文書自身の保護が原因なら `undefined`。 */
  readonly folder?: DocumentFolderSummary;

  constructor(
    document: DocumentResponse,
    message: string = 'この文書はパスコードで保護されています。',
    folder?: DocumentFolderSummary,
  ) {
    super(message, 401);
    this.name = 'ProtectedDocumentError';
    this.document = document;
    this.folder = folder;
  }
}

/** パスコード保護のフォルダで、閲覧の認証が無いときに返る、名前と保護の状態。 */
export type ProtectedFolderSummary = Pick<
  FolderResponse,
  'id' | 'slug' | 'title' | 'isProtected'
>;

/**
 * パスコード保護のフォルダで、閲覧の認証が無く、名前と保護の状態だけが返された応答を表すエラー。
 *
 * 呼び出し側は、これを捕まえて、パスコードの入力画面を出す。
 */
export class ProtectedFolderError extends ApiError {
  /** 名前と保護の状態だけを持つ、フォルダの情報。 */
  readonly folder: ProtectedFolderSummary;

  constructor(
    folder: ProtectedFolderSummary,
    message: string = 'このフォルダはパスコードで保護されています。',
  ) {
    super(message, 401);
    this.name = 'ProtectedFolderError';
    this.folder = folder;
  }
}
