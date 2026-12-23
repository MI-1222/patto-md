/**
 * 期限切れの後の扱い (猶予の期間と、ファイルの物理削除の時期) を説明する文言。
 *
 * 日数は共有の定数から組み立て、実装と説明が食い違わないようにする。
 *
 * @module
 */
import {
  EXPIRATION_GRACE_PERIOD_DAYS,
  EXPIRATION_PRESETS,
  EXPIRATION_SECONDS_MAP,
  R2_LIFECYCLE_DELETE_DAYS_MAP,
  type ExpirationPreset,
} from '@patto-md/shared';

/** 期限のあるプリセット (期限による物理削除の対象)。 */
type DeletablePreset = Exclude<ExpirationPreset, 'never'>;

/** 物理削除の日数を示す対象の有効期限。共有のプリセットから、無期限を除いて導く。 */
const DELETABLE_PRESETS: readonly DeletablePreset[] = EXPIRATION_PRESETS.filter(
  (preset): preset is DeletablePreset => preset !== 'never',
);

/** 1 日の秒数。 */
const SECONDS_PER_DAY = 86400;

/**
 * 有効期限のプリセットを、説明で使う日数の表記にする。
 *
 * @param preset - 期限のあるプリセット。
 * @returns `7 日` のような表記。
 */
function formatPresetDays(preset: DeletablePreset): string {
  return `${(EXPIRATION_SECONDS_MAP[preset] as number) / SECONDS_PER_DAY} 日`;
}

/**
 * 期限切れの後の扱いの要点を返す。
 *
 * 一般の閲覧は期限切れですぐに止まる一方、ファイルは直ちに消えないことを伝える。
 * 一時的な共有が期限と同時に消えるという期待との違いを、利用者が読み取れるようにする。
 *
 * @returns 要点の文章。
 */
export function describeGracePeriodSummary(): string {
  return `期限を過ぎると、一般の閲覧はすぐに止まります。ただし、ファイルはすぐには消えません。期限の後 ${EXPIRATION_GRACE_PERIOD_DAYS} 日間は、所有者(ログイン中のアカウント)とフォルダ管理者が文書を取得できます。所有者は再公開、フォルダ管理者は整理または削除もできます。`;
}

/**
 * ファイルが物理的に削除される時期を返す。
 *
 * 期限のある有効期限 (現在は 1 日、7 日、30 日) の文書は、期限の日数に猶予の日数を足した日数 (8 日、14 日、37 日) 後を目安に削除される。
 * 日数は、ファイルをアップロードした時点から数える。再公開した文書は、再公開の時点から数え直す。
 * 文書の削除は、文書を閲覧できなくするだけで、ファイルの物理削除は早めない。
 *
 * @returns 削除の時期の文章。
 */
export function describeDeletionSchedule(): string {
  const parts = DELETABLE_PRESETS.map(
    (preset) =>
      `有効期限 ${formatPresetDays(preset)}の文書は ${R2_LIFECYCLE_DELETE_DAYS_MAP[preset]} 日後`,
  );
  return `ファイルの物理削除は、公開から ${parts.join('、')}が目安です。再公開した文書は、その時点から数え直します。無期限の文書は、期限による削除の対象になりません。`;
}

/**
 * 期限切れの後の扱いの文章 (要点と削除の時期) を、1 つの文字列にして返す。
 * ツールチップなど、1 つの文字列で見せる場所に使う。
 *
 * @returns 要点と削除の時期をつなげた文章。
 */
export function describeGracePeriod(): string {
  return `${describeGracePeriodSummary()}${describeDeletionSchedule()}`;
}
