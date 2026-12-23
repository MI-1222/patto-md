/**
 * 文書の有効期限、猶予期間、R2 のライフサイクルに関する定数。
 *
 * @module
 */

/** 有効期限プリセットの選択肢リスト。 */
export const EXPIRATION_PRESETS = ['1day', '7days', '30days', 'never'] as const;

/**
 * 有効期限プリセットの型。
 *
 * @useDeclaredType
 */
export type ExpirationPreset = (typeof EXPIRATION_PRESETS)[number];

/** 各有効期限プリセットに対応する秒数マッピング(neverはnull)。 */
export const EXPIRATION_SECONDS_MAP: Record<ExpirationPreset, number | null> = {
  '1day': 86400,
  '7days': 604800,
  '30days': 2592000,
  never: null,
};

/**
 * 有効期限 (`expires_at`) を過ぎた文書を、所有者とフォルダ管理者が閲覧できる猶予の日数。
 *
 * 一般の閲覧は、有効期限を過ぎた時点で遮断する。R2 の物理削除だけを、この日数だけ遅らせる。
 */
export const EXPIRATION_GRACE_PERIOD_DAYS = 7;

/** 猶予の期間を、ミリ秒で表した値。 */
export const EXPIRATION_GRACE_PERIOD_MS =
  EXPIRATION_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;

/**
 * 有効期限が近いとみなす日数。
 *
 * 有効期限までの残りがこの日数以内の文書を、一覧の絞り込みで期限接近として扱う。
 */
export const EXPIRATION_APPROACHING_DAYS = 3;

/** 期限接近とみなす期間を、ミリ秒で表した値。 */
export const EXPIRATION_APPROACHING_MS =
  EXPIRATION_APPROACHING_DAYS * 24 * 60 * 60 * 1000;

/**
 * 有効期限プリセットごとの、R2 のライフサイクルルールが物理削除するまでの日数。
 *
 * 有効期限の日数に猶予の日数を足した値である。`never` は削除しない。
 * 起点は、R2 のオブジェクトを作った (アップロードした) 時点である。有効期限の起点は文書を登録した時点のため、
 * アップロードから登録までの時間だけ、猶予の終わりより先に削除の対象になりうる。
 * R2 のライフサイクルルールは、バケットの設定として手作業で適用する。
 */
export const R2_LIFECYCLE_DELETE_DAYS_MAP: Record<
  ExpirationPreset,
  number | null
> = {
  '1day': 1 + EXPIRATION_GRACE_PERIOD_DAYS,
  '7days': 7 + EXPIRATION_GRACE_PERIOD_DAYS,
  '30days': 30 + EXPIRATION_GRACE_PERIOD_DAYS,
  never: null,
};

/** 有効期限プリセットに対応するR2オブジェクトキーのプレフィックスマッピング。 */
export const EXPIRATION_R2_PREFIX_MAP: Record<ExpirationPreset, string> = {
  '1day': 'exp-1d/',
  '7days': 'exp-7d/',
  '30days': 'exp-30d/',
  never: 'permanent/',
};

/** R2オブジェクトキーの有効期限プレフィックス型。 */
export type ExpirationR2Prefix =
  (typeof EXPIRATION_R2_PREFIX_MAP)[ExpirationPreset];
