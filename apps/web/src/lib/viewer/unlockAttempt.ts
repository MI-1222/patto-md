/**
 * パスコードの照合に成功して読み直した直後であることを、再読み込みをまたいで伝える印。
 *
 * 読み直しても保護されたままなら、認証の情報が保たれなかったと分かる。
 * `Cookie` を断つ設定では `sessionStorage` も使えないことがあるため、`history.state` に持つ。
 *
 * @module
 */

/** 印を持つ `history.state` の項目の名前。 */
const UNLOCKED_AT_KEY = 'pattoUnlockedAt';

/**
 * 印を有効とみなす時間 (ミリ秒)。
 * 印は閲覧の画面では消えない。後で認証の期限が切れて読み直した場合に、誤って案内を出さないために限る。
 */
export const UNLOCK_ATTEMPT_MAX_AGE_MS = 60_000;

/** 照合に成功しても、保護されたままだった場合の案内。 */
export const UNLOCK_NOT_KEPT_MESSAGE =
  'パスコードは一致しましたが、ブラウザが認証の情報を保存できなかった可能性があります。Cookieの設定を確認して、もう一度お試しください。';

/** `history.state` を、項目を読める形で返す。オブジェクトでなければ空にする。 */
function readHistoryState(): Record<string, unknown> {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null ? { ...state } : {};
}

/** 照合に成功したことを記録し、画面を読み直す。 */
export function reloadAfterUnlock(): void {
  window.history.replaceState(
    { ...readHistoryState(), [UNLOCKED_AT_KEY]: Date.now() },
    '',
  );
  window.location.reload();
}

/**
 * 照合に成功して読み直した直後かを調べ、印を消す。解錠の画面を描画した後に呼ぶ。
 *
 * @returns 読み直した直後なら `true`。
 */
export function consumeUnlockAttempt(): boolean {
  const { [UNLOCKED_AT_KEY]: unlockedAt, ...rest } = readHistoryState();
  if (typeof unlockedAt !== 'number') return false;
  window.history.replaceState(rest, '');
  return Date.now() - unlockedAt < UNLOCK_ATTEMPT_MAX_AGE_MS;
}
