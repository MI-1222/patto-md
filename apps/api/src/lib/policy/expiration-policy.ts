/**
 * 無期限 (`never`) の公開を、ログインした利用者に限るための判定と文言。
 *
 * 匿名の文書は、R2 のライフサイクルで消える有期に限る。
 * 消えない保存は、利用者 (セッションか PAT) に結び付ける。
 * 既存の無期限の文書は、ログインしていなくても、編集用・更新用のトークンで更新できる。
 */

import { verifyTokenHash } from '@patto-md/shared';

/** 匿名の要求で、無期限の署名、登録、MCP の公開を拒否するときの文言。 */
export const NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE =
  '無期限の公開にはログインが必要です。';

/** 所有者のいない文書を、無期限へ再公開しようとしたときの文言。 */
export const NEVER_EXPIRATION_OWNER_REQUIRED_MESSAGE =
  '無期限にするには、ログインして文書をアカウントに保存してください。';

/**
 * 文書の編集用・更新用のトークンで、無期限の文書の更新のための署名を許すかを判定する。
 *
 * 文書が公開中かつ無期限で、トークンが `edit` か `modify` のトークンに一致する場合に限り `true` を返す。
 * 新しい無期限の文書は作れず、既にある無期限の文書の更新 (本文と画像の差し替え) に使う。
 *
 * @param db - D1 データベース。
 * @param documentId - 更新する文書の ID。
 * @param token - 要求の `Authorization` で受け取った能力トークン。
 * @returns 署名を許す場合は `true`。
 * @throws {Error} D1 の参照に失敗した場合。
 */
export async function canSignNeverWithDocumentToken(
  db: D1Database,
  documentId: string,
  token: string,
): Promise<boolean> {
  const doc = await db
    .prepare(
      `SELECT status, expires_at, edit_token_hash, modify_token_hash
       FROM documents
       WHERE id = ?
       LIMIT 1`,
    )
    .bind(documentId)
    .first<{
      status: string;
      expires_at: string | null;
      edit_token_hash: string | null;
      modify_token_hash: string | null;
    }>();
  if (!doc || doc.status !== 'published' || doc.expires_at !== null) {
    return false;
  }
  return (
    (await verifyTokenHash(token, doc.edit_token_hash)) ||
    (await verifyTokenHash(token, doc.modify_token_hash))
  );
}
