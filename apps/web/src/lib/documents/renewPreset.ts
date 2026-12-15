import {
  EXPIRATION_SECONDS_MAP,
  type ExpirationPreset,
} from '@patto-md/shared';

/** 再公開で選べる期間を、短い順に並べたもの。 */
const PRESETS_BY_LENGTH: readonly ExpirationPreset[] = [
  '1day',
  '7days',
  '30days',
  'never',
];

/**
 * 今の有効期限が切れるまでの残りの時間 (ミリ秒)。
 *
 * @param expiresAt - 今の有効期限 (ISO 8601 文字列)。無期限なら `null`。
 * @param now - 現在の時刻。
 * @returns 残りの時間。無期限なら `Infinity`。期限を過ぎていれば 0 以下。
 */
function getRemainingMs(expiresAt: string | null, now: Date): number {
  if (expiresAt === null) return Number.POSITIVE_INFINITY;
  const expiresAtMs = new Date(expiresAt).getTime();
  return Number.isNaN(expiresAtMs) ? 0 : expiresAtMs - now.getTime();
}

/**
 * 再公開の期間が、今の有効期限より短くなるかを判定する。
 *
 * 期限を過ぎた文書 (猶予の期間内) は、短くなるとはみなさない。
 *
 * @param preset - 選んだ期間。
 * @param expiresAt - 今の有効期限 (ISO 8601 文字列)。無期限なら `null`。
 * @param now - 現在の時刻。
 * @returns 今の有効期限より短くなるなら `true`。
 */
export function isRenewShorter(
  preset: ExpirationPreset,
  expiresAt: string | null,
  now: Date = new Date(),
): boolean {
  const seconds = EXPIRATION_SECONDS_MAP[preset];
  if (seconds === null) return false;
  return seconds * 1000 < getRemainingMs(expiresAt, now);
}

/**
 * 再公開の初期の選択を決める。
 *
 * 今の有効期限を縮めないよう、残りの時間以上になる、最も短い期間を選ぶ。
 * 期限を過ぎた文書と、既定の期間 (7 日間) で足りる文書は、7 日間にする。
 * 無期限は、今の文書が無期限で、かつ選べるときだけ初期の選択にする。
 * 有効期限のある文書は、残りが 30 日を超えても無期限にせず、30 日間にする。
 * 残りが 30 日を超えるのは、クライアントの時計が遅れている場合などに限り、
 * 意図せず期限をなくすことを避けるためである。縮まる場合は、画面が警告する。
 *
 * @param expiresAt - 今の有効期限 (ISO 8601 文字列)。無期限なら `null`。
 * @param allowNever - 「無期限」を選べるか。
 * @param now - 現在の時刻。
 * @returns 初期の選択。
 */
export function pickDefaultRenewPreset(
  expiresAt: string | null,
  allowNever: boolean,
  now: Date = new Date(),
): ExpirationPreset {
  const candidates = PRESETS_BY_LENGTH.filter(
    (preset) => preset !== 'never' || (allowNever && expiresAt === null),
  );
  const fitting = candidates.find(
    (preset) => preset !== '1day' && !isRenewShorter(preset, expiresAt, now),
  );
  return fitting ?? candidates[candidates.length - 1];
}

/**
 * 複数の文書をまとめて再公開するときの、初期の選択を決める。
 *
 * 文書ごとの初期の選択 (`pickDefaultRenewPreset`) のうち、最も長い期間にする。
 * 選んだ期間が、どの文書の有効期限も縮めないようにするためである。
 * 有効期限のある文書の初期の選択は 30 日間までのため、残りが 30 日を超える文書は縮まりうる (画面が警告する)。
 *
 * @param expiresAtList - 各文書の今の有効期限 (ISO 8601 文字列)。無期限なら `null`。
 * @param allowNever - 「無期限」を選べるか。
 * @param now - 現在の時刻。
 * @returns 初期の選択。文書が無い場合は 7 日間。
 */
export function pickBulkRenewPreset(
  expiresAtList: readonly (string | null)[],
  allowNever: boolean,
  now: Date = new Date(),
): ExpirationPreset {
  let longestIndex = PRESETS_BY_LENGTH.indexOf('7days');
  for (const expiresAt of expiresAtList) {
    const index = PRESETS_BY_LENGTH.indexOf(
      pickDefaultRenewPreset(expiresAt, allowNever, now),
    );
    longestIndex = Math.max(longestIndex, index);
  }
  return PRESETS_BY_LENGTH[longestIndex];
}

/**
 * 選んだ期間で、今の有効期限より短くなる文書の件数を数える。
 *
 * @param preset - 選んだ期間。
 * @param expiresAtList - 各文書の今の有効期限 (ISO 8601 文字列)。無期限なら `null`。
 * @param now - 現在の時刻。
 * @returns 短くなる文書の件数。
 */
export function countRenewShorter(
  preset: ExpirationPreset,
  expiresAtList: readonly (string | null)[],
  now: Date = new Date(),
): number {
  return expiresAtList.filter((expiresAt) =>
    isRenewShorter(preset, expiresAt, now),
  ).length;
}
