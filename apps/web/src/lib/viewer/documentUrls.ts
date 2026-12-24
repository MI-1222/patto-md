/**
 * 表示している閲覧ページの、コピー用の URL。
 *
 * @module
 */

/** 共有用の URL を返す。トークンが渡らないよう、クエリとハッシュは含めない。 */
export function buildShareUrl(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

/**
 * 管理用の URL を返す。開いたブラウザに編集の権限が渡るため、画面には表示しない。
 *
 * @param editToken - 文書の `edit` トークン。
 */
export function buildAdminUrl(editToken: string): string {
  return `${buildShareUrl()}#edit_token=${editToken}`;
}
