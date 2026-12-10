/**
 * 進捗バーの塗りの要素に当てるインラインのスタイル。
 */
export interface ProgressBarFillStyle {
  /** `scaleX(<0 以上 1 以下の比率>)` の形の変換。 */
  transform: string;
}

/**
 * 進捗の百分率から、進捗バーの塗りの要素に当てるスタイルを返す。
 *
 * 幅 (`width`) ではなく `transform: scaleX()` で塗りの長さを表す。`width` の補間は毎フレームのレイアウトの再計算を伴うためである。
 * 塗りの要素は、トラックいっぱいの大きさ (`size-full`) で左端を起点 (`origin-left`) にする前提である。
 * 塗りの伸び縮みの遷移は、動きを減らす設定 (`prefers-reduced-motion: reduce`) でも止めない。進捗の表示は、読み込み中の印と同じく残してよい動きに当たる。
 *
 * @param percent - 進捗の百分率。0 以上 100 以下に丸めてから比率 (0 以上 1 以下) に直す。`NaN` は 0 とみなす。
 * @returns 塗りの要素の `style` に渡すオブジェクト。
 */
export function getProgressBarFillStyle(percent: number): ProgressBarFillStyle {
  const clampedPercent = Number.isNaN(percent)
    ? 0
    : Math.min(Math.max(percent, 0), 100);
  return { transform: `scaleX(${clampedPercent / 100})` };
}
