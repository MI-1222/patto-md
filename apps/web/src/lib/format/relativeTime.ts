import { formatDate } from './dateTime';

/** 相対時間で示す期間の上限(日数)。これに達した日時は、年月日で示す。 */
const RELATIVE_TIME_LIMIT_DAYS = 7;

/**
 * 日時を、現在からの相対時間(例: `3分前`、`2日前`)で整形する。
 *
 * 1 分未満は `たった今`、7 日を過ぎたものは年月日(例: `2024/01/05`)にする。
 * 未来の日時(端末の時計のずれなど)は、`たった今` として扱う。
 *
 * @param value - ISO 8601 形式の日時文字列。
 * @param now - 現在時刻(ミリ秒)。既定は現在。
 * @returns 整形した文字列。読めない値は `-`。
 */
export function formatRelativeTime(
  value: string,
  now: number = Date.now(),
): string {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) {
    return '-';
  }

  const diffMinutes = Math.floor((now - time) / 60_000);
  if (diffMinutes < 1) {
    return 'たった今';
  }
  if (diffMinutes < 60) {
    return `${diffMinutes}分前`;
  }
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) {
    return `${diffHours}時間前`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < RELATIVE_TIME_LIMIT_DAYS) {
    return `${diffDays}日前`;
  }
  return formatDate(value);
}
