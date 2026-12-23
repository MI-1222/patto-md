/**
 * 同時編集の部屋の数の上限の判定。
 *
 * 部屋の数は、貸出が有効な文書の数で表す (`documents.collab_until` が現在より後の文書)。
 * 部屋が異常終了した場合も、貸出の期限が切れれば数えなくなる。
 * 判定と部屋の開始の間は排他しないため、同時に始まった要求が、上限を少し超えることはある。
 *
 * @module
 */

import { COLLAB_MAX_ROOMS } from '@patto-md/shared';

/**
 * 貸出が有効な文書の数を数える。
 *
 * @param db - D1 データベース。
 * @param now - 現在の日時。
 * @returns 同時に動いている部屋の数。
 * @throws {Error} D1 の操作に失敗した場合。
 */
export async function countActiveCollabRooms(
  db: D1Database,
  now: Date = new Date(),
): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COUNT(*) AS count FROM documents WHERE collab_until > ? AND status = 'published'",
    )
    .bind(now.toISOString())
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/**
 * 新しい部屋を始められるかを判定する。
 *
 * @param activeRooms - 同時に動いている部屋の数。
 * @param maxRooms - 部屋の数の上限。
 * @returns 上限に達していなければ `true`。
 */
export function canStartCollabRoom(
  activeRooms: number,
  maxRooms: number = COLLAB_MAX_ROOMS,
): boolean {
  return activeRooms < maxRooms;
}
