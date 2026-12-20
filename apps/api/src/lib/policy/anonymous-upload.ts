/**
 * 匿名 (未ログイン) の文書の作成を、運用者の設定で拒否するための判定。
 *
 * 設定は環境変数 `ALLOW_ANONYMOUS_UPLOAD` で、未設定なら従来どおり許す (`lib/policy/site-config.ts`)。
 * 拒否するのは文書の「作成」だけで、編集用・更新用のトークンによる既存の文書の更新は拒否しない。
 */

import { verifyTokenHash } from '@patto-md/shared';

/**
 * 文書の編集用・更新用のトークンで、既存の文書の更新のための署名を許すかを判定する。
 *
 * 文書が公開中で有効期限内であり、トークンが `edit` か `modify` のトークンに一致する場合に限り `true` を返す。
 * 無期限の文書に限る判定は `canSignNeverWithDocumentToken` (`lib/policy/expiration-policy.ts`) が持つ。
 *
 * @param db - D1 データベース。
 * @param documentId - 更新する文書の ID。
 * @param token - 要求の `Authorization` で受け取った能力トークン。
 * @param now - 有効期限の判定に使う現在の日時。
 * @returns 署名を許す場合は `true`。
 * @throws {Error} D1 の参照に失敗した場合。
 */
export async function canSignWithDocumentToken(
  db: D1Database,
  documentId: string,
  token: string,
  now: Date = new Date(),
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
  if (!doc || doc.status !== 'published') {
    return false;
  }
  if (doc.expires_at !== null && Date.parse(doc.expires_at) <= now.getTime()) {
    return false;
  }
  return (
    (await verifyTokenHash(token, doc.edit_token_hash)) ||
    (await verifyTokenHash(token, doc.modify_token_hash))
  );
}
