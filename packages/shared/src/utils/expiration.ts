/**
 * 有効期限のプリセットと状態を扱う共通処理。
 *
 * R2 キーのプレフィックスや日時からプリセットを求める処理、有効期限の状態の判定、
 * 猶予の期間や期限接近の境界にあたる日時の計算を提供する。
 * API の更新の検証と、Web の更新の署名要求は、同じ規則で文書の有効期限の種類を判定する。
 *
 * @module
 */

import {
  EXPIRATION_APPROACHING_MS,
  EXPIRATION_GRACE_PERIOD_MS,
  EXPIRATION_PRESETS,
  EXPIRATION_R2_PREFIX_MAP,
  type ExpirationPreset,
} from '../constants/expiration.ts';

/** 作成日時と有効期限の差が、この時間以下なら `1day` とみなす境界 (時間単位)。 */
const ONE_DAY_MAX_HOURS = 36;

/** 作成日時と有効期限の差が、この時間以下なら `7days` とみなす境界 (時間単位)。 */
const SEVEN_DAYS_MAX_HOURS = 14 * 24;

/**
 * R2 キーの先頭にある有効期限のプレフィックスを取り出す。
 *
 * @param key - R2 オブジェクトキー。
 * @returns プレフィックス (`exp-1d/` など)。含まない場合は `null`。
 */
export function extractExpirationPrefix(key: string): string | null {
  const preset = resolveExpirationPresetFromKey(key);
  return preset === undefined ? null : EXPIRATION_R2_PREFIX_MAP[preset];
}

/**
 * R2 キーのプレフィックスから、有効期限のプリセットを求める。
 *
 * @param key - R2 オブジェクトキー。
 * @returns プリセット。プレフィックスを含まないキー (`temp/uploads/` など) は `undefined`。
 */
export function resolveExpirationPresetFromKey(
  key: string,
): ExpirationPreset | undefined {
  return EXPIRATION_PRESETS.find((preset) =>
    key.startsWith(EXPIRATION_R2_PREFIX_MAP[preset]),
  );
}

/**
 * 作成日時と有効期限の差から、有効期限のプリセットを推定する。
 *
 * 有効期限が `null` なら `never`。差が 36 時間以下なら `1day`、14 日以下なら `7days`、
 * それを超えれば `30days` とする。有効期限を延長した文書は作成日時が変わらないため、
 * 延長後の文書には当てはまらない。プレフィックスを持たない旧形式のキーの文書にだけ使う。
 *
 * @param expiresAt - 有効期限の ISO 8601 文字列。無期限は `null`。
 * @param createdAt - 作成日時の ISO 8601 文字列。
 * @returns 推定したプリセット。日時が不正な場合、作成日時が無い場合、有効期限が作成日時以前の場合は `undefined`。
 */
export function inferExpirationPresetFromDates(
  expiresAt: string | null,
  createdAt: string | undefined,
): ExpirationPreset | undefined {
  if (expiresAt === null) {
    return 'never';
  }
  if (createdAt === undefined) {
    return undefined;
  }

  const diffHours =
    (new Date(expiresAt).getTime() - new Date(createdAt).getTime()) /
    (1000 * 60 * 60);
  if (Number.isNaN(diffHours) || diffHours <= 0) {
    return undefined;
  }
  if (diffHours <= ONE_DAY_MAX_HOURS) {
    return '1day';
  }
  if (diffHours <= SEVEN_DAYS_MAX_HOURS) {
    return '7days';
  }
  return '30days';
}

/**
 * 文書の有効期限の状態。
 *
 * - `permanent`: 無期限
 * - `active`: 有効期限内で、一般に公開している
 * - `grace`: 有効期限を過ぎ、猶予の期間内にある。閲覧できるのは所有者とフォルダ管理者だけで、
 *   再公開は文書の `edit` の権限があれば行える
 * - `purged`: 猶予の期間も過ぎた。R2 の実体は、ライフサイクルルールが削除する
 */
export type ExpiryState = 'permanent' | 'active' | 'grace' | 'purged';

/**
 * 有効期限から、猶予の期間が終わる日時を求める。
 *
 * @param expiresAt - 有効期限の ISO 8601 文字列。
 * @returns 猶予の終わりの ISO 8601 文字列。日時が不正な場合は `null`。
 */
export function calculateGraceEndsAt(expiresAt: string): string | null {
  const expiresMs = new Date(expiresAt).getTime();
  if (Number.isNaN(expiresMs)) {
    return null;
  }
  return new Date(expiresMs + EXPIRATION_GRACE_PERIOD_MS).toISOString();
}

/**
 * 文書の有効期限の状態を求める。
 *
 * 有効期限ちょうどの時刻は、期限切れ (`grace`) とみなす。猶予の終わりちょうどの時刻は、`purged` とみなす。
 *
 * 次の図は、時刻の経過と再公開による状態の移り変わりを示す。
 * 再公開 (`POST /api/documents/:id/renew`) は、有効期限の状態を理由には拒否しないが、
 * 本文か添付の実体がストレージに無いと失敗する。
 *
 * ```mermaid
 * stateDiagram-v2
 *   state "permanent（無期限）" as permanent
 *   state "期限あり" as dated {
 *     [*] --> active
 *     state "active（期限内）" as active
 *     state "grace（猶予の期間）" as grace
 *     state "purged（猶予も経過）" as purged
 *     active --> grace : 期限に到達
 *     grace --> purged : 期限から 7 日が経過
 *     active --> active : 再公開
 *     grace --> active : 再公開
 *     purged --> active : 再公開
 *   }
 *   [*] --> permanent : 無期限で公開
 *   [*] --> dated : 期限を付けて公開
 *   dated --> permanent : 無期限へ再公開（所有者のある文書）
 *   permanent --> dated : 期限を付けて再公開
 * ```
 *
 * @param expiresAt - 有効期限の ISO 8601 文字列。無期限は `null`。
 * @param now - 判定に使う現在日時。
 * @returns 有効期限の状態。有効期限の日時が不正な場合は、安全側の `purged`。
 */
export function resolveExpiryState(
  expiresAt: string | null,
  now: Date,
): ExpiryState {
  if (expiresAt === null) {
    return 'permanent';
  }
  const expiresMs = new Date(expiresAt).getTime();
  if (Number.isNaN(expiresMs)) {
    return 'purged';
  }
  const nowMs = now.getTime();
  if (nowMs < expiresMs) {
    return 'active';
  }
  return nowMs < expiresMs + EXPIRATION_GRACE_PERIOD_MS ? 'grace' : 'purged';
}

/**
 * 猶予の期間内の文書を引くための、有効期限の下限を求める。
 *
 * `expires_at > 下限` を満たす文書は、有効期限内か猶予の期間内にある。
 *
 * @param now - 判定に使う現在日時。
 * @returns 下限の ISO 8601 文字列。
 */
export function calculateGraceCutoff(now: Date): string {
  return new Date(now.getTime() - EXPIRATION_GRACE_PERIOD_MS).toISOString();
}

/**
 * 期限接近の文書を引くための、有効期限の上限を求める。
 *
 * `expires_at > 現在日時 AND expires_at <= 上限` を満たす文書は、有効期限内で、
 * 期限までの残りが `EXPIRATION_APPROACHING_DAYS` 以内にある。
 *
 * @param now - 判定に使う現在日時。
 * @returns 上限の ISO 8601 文字列。
 */
export function calculateApproachingCutoff(now: Date): string {
  return new Date(now.getTime() + EXPIRATION_APPROACHING_MS).toISOString();
}
