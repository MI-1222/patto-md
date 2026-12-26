/** 背後のスクロールを止めているモーダルの数。 */
let lockCount = 0;

/** 止める前の `<html>` のスタイル。 */
let previousStyle = { overflow: '', paddingRight: '' };

/**
 * モーダルを開いている間、背後の画面をスクロールさせない。
 *
 * 縦のスクロールバーが消えて画面が横にずれないよう、その幅だけ右に余白を足す。
 * モーダルを重ねた場合は、すべてを閉じるまで止める。
 *
 * @returns 元に戻す関数。2 回目以降の呼び出しは何もしない。
 */
export function lockBackgroundScroll(): () => void {
  const root = document.documentElement;
  if (lockCount === 0) {
    const scrollbarWidth = window.innerWidth - root.clientWidth;
    previousStyle = {
      overflow: root.style.overflow,
      paddingRight: root.style.paddingRight,
    };
    root.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      root.style.paddingRight = `${scrollbarWidth}px`;
    }
  }
  lockCount += 1;

  let isReleased = false;
  return () => {
    if (isReleased) return;
    isReleased = true;
    lockCount -= 1;
    if (lockCount === 0) {
      root.style.overflow = previousStyle.overflow;
      root.style.paddingRight = previousStyle.paddingRight;
    }
  };
}
