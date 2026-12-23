/**
 * 同時編集中の貸出 (`documents.collab_until`)。
 *
 * 同時編集の部屋は、開いている間、文書の本文を預かる。部屋の外から本文が書き換わると、部屋は衝突と判定して、
 * 保存していない編集ごと捨てる。そのため、貸出の期限が切れるまでは、本文の R2 キーを変える更新を拒否する。
 * `PUT` と再公開は 409 を返し、MCP の更新はツールのエラーを返す。
 * 題名やフォルダなど、本文のキーを変えない更新は拒否しない。
 *
 * 期限は文字列のまま比較する。書き込みは、必ず `Date#toISOString` の書式 (ミリ秒と `Z` を含む) に限る。
 *
 * @module
 */

import { COLLAB_ACTIVE_MESSAGE as SHARED_COLLAB_ACTIVE_MESSAGE } from '@patto-md/shared';

/** 貸出の期間 (ミリ秒)。部屋が異常終了した場合に、本文の更新が止まる最長の期間でもある。 */
export const COLLAB_LEASE_MS = 10 * 60 * 1000;

/** 貸出中に、部屋の外からの本文の更新を拒否するときのメッセージ。画面が見分けられるよう、共有の定数を使う。 */
export const COLLAB_ACTIVE_MESSAGE = SHARED_COLLAB_ACTIVE_MESSAGE;

/**
 * 貸出が有効かを判定する。
 *
 * @param until - 文書の `collab_until`。
 * @param now - 現在の日時。
 * @returns 期限より前なら `true`。
 */
export function isCollabLeaseActive(
  until: string | null | undefined,
  now: Date = new Date(),
): boolean {
  return typeof until === 'string' && until > now.toISOString();
}

/**
 * 貸出が無い (無い、または期限が過ぎている) ことを表す SQL の条件。`?` には現在の日時 (ISO 8601) を束縛する。
 * 本文のキーを変える更新の、書き込みの条件に加える。確認から書き込みまでの間に始まった貸出を見逃さないためである。
 */
export const COLLAB_LEASE_FREE_SQL =
  '(collab_until IS NULL OR collab_until <= ?)';

/**
 * 貸出を始める、または延ばす。公開中の文書だけが対象。
 *
 * @param db - D1 データベース。
 * @param documentId - 文書の識別子。
 * @param now - 現在の日時。
 * @returns 貸出の期限 (ISO 8601)。
 * @throws {Error} D1 の操作に失敗した場合。
 */
export async function renewCollabLease(
  db: D1Database,
  documentId: string,
  now: Date = new Date(),
): Promise<string> {
  const until = new Date(now.getTime() + COLLAB_LEASE_MS).toISOString();
  await db
    .prepare(
      "UPDATE documents SET collab_until = ? WHERE id = ? AND status = 'published'",
    )
    .bind(until, documentId)
    .run();
  return until;
}

/**
 * 貸出を終える。
 *
 * @param db - D1 データベース。
 * @param documentId - 文書の識別子。
 * @throws {Error} D1 の操作に失敗した場合。
 */
export async function releaseCollabLease(
  db: D1Database,
  documentId: string,
): Promise<void> {
  await db
    .prepare('UPDATE documents SET collab_until = NULL WHERE id = ?')
    .bind(documentId)
    .run();
}

/**
 * 貸出の期限を読む。
 *
 * @param db - D1 データベース。
 * @param documentId - 文書の識別子。
 * @returns 貸出の期限 (ISO 8601)。貸出が無い、または文書が無ければ `null`。
 * @throws {Error} D1 の操作に失敗した場合。
 */
export async function readCollabLeaseUntil(
  db: D1Database,
  documentId: string,
): Promise<string | null> {
  const row = await db
    .prepare('SELECT collab_until FROM documents WHERE id = ?')
    .bind(documentId)
    .first<{ collab_until: string | null }>();
  return row?.collab_until ?? null;
}

/**
 * 貸出の期限から、貸出を最後に延ばした時刻を求める。期限が切れている貸出は、延ばした時刻を持たない。
 *
 * @param until - 貸出の期限 (ISO 8601)。
 * @param now - 現在の日時。
 * @returns 最後に延ばした時刻 (ミリ秒)。貸出が有効でなければ `null`。
 */
export function resolveLeaseRenewedAt(
  until: string | null | undefined,
  now: Date,
): number | null {
  if (!isCollabLeaseActive(until, now)) {
    return null;
  }
  return Date.parse(until as string) - COLLAB_LEASE_MS;
}
