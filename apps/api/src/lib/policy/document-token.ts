/**
 * 文書の編集用・更新用のトークンで、署名を許すかを判定する処理の共通部分。
 *
 * 署名を許す条件 (有効期限内か、無期限か) は、判定ごとに異なる。
 * 文書の取得と、トークンの照合だけを共通にする。
 *
 * @module
 */

import { verifyTokenHash } from '@patto-md/shared';

/** トークンの判定に使う、文書の列。 */
export interface DocumentTokenTarget {
  /** 文書の状態。 */
  status: string;
  /** 有効期限。無期限の場合は `null`。 */
  expires_at: string | null;
  /** 編集用トークンのハッシュ。 */
  edit_token_hash: string | null;
  /** 更新用トークンのハッシュ。 */
  modify_token_hash: string | null;
}

/**
 * トークンの判定に使う列を、文書の ID で引く。
 *
 * @param db - D1 データベース。
 * @param documentId - 文書の ID。
 * @returns 文書の列。存在しない場合は `null`。
 * @throws {Error} D1 の参照に失敗した場合。
 */
export async function findDocumentTokenTarget(
  db: D1Database,
  documentId: string,
): Promise<DocumentTokenTarget | null> {
  return await db
    .prepare(
      `SELECT status, expires_at, edit_token_hash, modify_token_hash
       FROM documents
       WHERE id = ?
       LIMIT 1`,
    )
    .bind(documentId)
    .first<DocumentTokenTarget>();
}

/**
 * トークンが、文書の編集用か更新用のトークンのどちらかに一致するかを判定する。
 *
 * 編集用の照合に一致した場合は、更新用の照合を行わない。
 *
 * @param token - 要求の `Authorization` で受け取った能力トークン。
 * @param doc - 文書の列。
 * @returns どちらかに一致する場合は `true`。
 */
export async function matchesEditOrModifyToken(
  token: string,
  doc: Pick<DocumentTokenTarget, 'edit_token_hash' | 'modify_token_hash'>,
): Promise<boolean> {
  return (
    (await verifyTokenHash(token, doc.edit_token_hash)) ||
    (await verifyTokenHash(token, doc.modify_token_hash))
  );
}
