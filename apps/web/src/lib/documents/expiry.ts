/**
 * 文書の有効期限の表示用ヘルパー。
 *
 * 現在時刻を引数で受け取れるため、テストでは固定の時刻を使える。
 *
 * @module
 */
import {
  calculateGraceEndsAt,
  EXPIRATION_APPROACHING_MS,
  resolveExpiryState,
} from '@patto-md/shared';

/**
 * 有効期限までの残り時間を、表示用の文字列にする。
 *
 * @param expiresAt - 有効期限(ISO 8601 形式)。無期限は `null`。
 * @param now - 現在時刻(ミリ秒)。既定は現在。
 * @returns `無期限`、`期限切れ`、`残り N 日`、`残り N 時間`、`残り N 分` のいずれか。日時として読めない値は `-`。
 */
export function formatRemainingTime(
  expiresAt: string | null,
  now: number = Date.now(),
): string {
  if (expiresAt === null) return '無期限';

  const diffMs = new Date(expiresAt).getTime() - now;
  if (Number.isNaN(diffMs)) return '-';
  if (diffMs <= 0) return '期限切れ';

  const diffMinutes = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMinutes / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffDays > 0) return `残り ${diffDays}日`;
  if (diffHours > 0) return `残り ${diffHours}時間`;
  return `残り ${Math.max(1, diffMinutes)}分`;
}

/**
 * 期限が近いか(期限切れは含まない)。範囲は、一覧の「期限が近い」の絞り込みと同じにする。
 *
 * @param expiresAt - 有効期限(ISO 8601 形式)。無期限は `null`。
 * @param now - 現在時刻(ミリ秒)。既定は現在。
 * @returns 残りが `EXPIRATION_APPROACHING_DAYS` 日以内で、まだ切れていなければ `true`。
 */
export function isExpiringSoon(
  expiresAt: string | null,
  now: number = Date.now(),
): boolean {
  if (!expiresAt) return false;
  const diffMs = new Date(expiresAt).getTime() - now;
  return diffMs > 0 && diffMs <= EXPIRATION_APPROACHING_MS;
}

/**
 * 猶予の期間内の文書に添える、猶予の残りの表示を返す。
 *
 * 有効期限を過ぎた後も、猶予の期間内は、所有者とフォルダ管理者が回収できる。有効期限の内の文書、
 * 無期限の文書、猶予の期間も過ぎた文書には、表示は無い。
 *
 * @param expiresAt - 有効期限(ISO 8601 形式)。無期限は `null`。
 * @param now - 現在時刻(ミリ秒)。既定は現在。
 * @returns `猶予期間中 (残り N日)` の形の文字列。猶予の期間内でなければ `null`。
 */
export function formatGraceNote(
  expiresAt: string | null,
  now: number = Date.now(),
): string | null {
  if (resolveExpiryState(expiresAt, new Date(now)) !== 'grace') return null;
  const graceEndsAt = calculateGraceEndsAt(expiresAt as string);
  if (graceEndsAt === null) return null;
  return `猶予期間中 (${formatRemainingTime(graceEndsAt, now)})`;
}
