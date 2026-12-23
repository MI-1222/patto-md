/**
 * 同時編集の部屋の、1 日 (UTC) あたりの稼働時間の記録 (`collab_usage_daily`)。
 *
 * 部屋が動いている秒数を、貸出を延ばすときと、解除するときに加算する。
 * 貸出の期限が切れた後の区間は、起点が分からず数えないため、実際より少なく記録することがある。
 * 上限の判定は、その分の余裕を持った線で行う。
 *
 * @module
 */

import { COLLAB_DAILY_ROOM_SECONDS_LIMIT } from '@patto-md/shared';

/**
 * 日付の文字列 (UTC の `YYYY-MM-DD`) を返す。
 *
 * @param now - 現在の日時。
 */
export function toUsageDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * 稼働時間を加算する。
 *
 * @param db - D1 データベース。
 * @param seconds - 加算する秒数。0 以下なら、何も書き込まず、現在の合計を返す。
 * @param now - 現在の日時。
 * @returns 加算後の、その日の稼働時間の合計 (秒)。
 * @throws {Error} D1 の操作に失敗した場合。
 */
export async function addCollabUsageSeconds(
  db: D1Database,
  seconds: number,
  now: Date = new Date(),
): Promise<number> {
  if (seconds <= 0) {
    return getCollabUsageSeconds(db, now);
  }
  const row = await db
    .prepare(
      `INSERT INTO collab_usage_daily (day, room_seconds) VALUES (?, ?)
       ON CONFLICT(day) DO UPDATE SET room_seconds = room_seconds + excluded.room_seconds
       RETURNING room_seconds`,
    )
    .bind(toUsageDay(now), Math.floor(seconds))
    .first<{ room_seconds: number }>();
  return row?.room_seconds ?? 0;
}

/**
 * その日の稼働時間の合計を返す。
 *
 * @param db - D1 データベース。
 * @param now - 現在の日時。
 * @returns 稼働時間の合計 (秒)。記録が無ければ 0。
 * @throws {Error} D1 の操作に失敗した場合。
 */
export async function getCollabUsageSeconds(
  db: D1Database,
  now: Date = new Date(),
): Promise<number> {
  const row = await db
    .prepare('SELECT room_seconds FROM collab_usage_daily WHERE day = ?')
    .bind(toUsageDay(now))
    .first<{ room_seconds: number }>();
  return row?.room_seconds ?? 0;
}

/**
 * 1 日の稼働時間の上限に達しているかを判定する。
 *
 * @param usedSeconds - その日の稼働時間の合計 (秒)。
 * @param limitSeconds - 上限 (秒)。
 */
export function isCollabDailyLimitReached(
  usedSeconds: number,
  limitSeconds: number = COLLAB_DAILY_ROOM_SECONDS_LIMIT,
): boolean {
  return usedSeconds >= limitSeconds;
}
