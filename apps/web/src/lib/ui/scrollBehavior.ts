/**
 * 動きを減らす設定 (`prefers-reduced-motion: reduce`) を判定するメディアクエリ。
 */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/**
 * `window.scrollTo` などに渡すスクロールの挙動を、利用者の動きの設定から選ぶ。
 *
 * 動きを減らす設定では、滑らかなスクロールをやめて `auto` を返す。長い距離を滑らかに動かす演出は、動きに敏感な利用者の負担になるためである。
 * 設定は途中で変わりうるため、値を保持せず呼び出しのたびに読み直す。
 * `matchMedia` が無い環境 (サーバー側の描画など) では判定できないため、`smooth` を返す。
 *
 * @returns 動きを減らす設定なら `auto`、それ以外は `smooth`。
 */
export function getPreferredScrollBehavior(): ScrollBehavior {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return 'smooth';
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches ? 'auto' : 'smooth';
}
