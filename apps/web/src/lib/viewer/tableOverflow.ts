/**
 * 横にはみ出した表の、続きがある側を示す制御。
 *
 * はみ出しは CSS だけでは判定できないため、表を包む要素 (`.table-container`) にクラスを付ける。
 * 端の陰影は `global.css` で描く。
 *
 * @module
 */

/** 左に続きがある表の包みに付けるクラス。 */
export const MORE_LEFT_CLASS = 'has-more-left';

/** 右に続きがある表の包みに付けるクラス。 */
export const MORE_RIGHT_CLASS = 'has-more-right';

/** 端に達したとみなす残りの幅 (px)。拡大表示では、端まで送っても 1px 未満の残りが出る。 */
const EDGE_TOLERANCE_PX = 1;

/** 表の横スクロールの位置に合わせて、包みのクラスを付け外しする。 */
function updateShade(scroller: HTMLElement): void {
  const container = scroller.parentElement;
  if (!container) return;
  const rest =
    scroller.scrollWidth - scroller.clientWidth - scroller.scrollLeft;
  container.classList.toggle(
    MORE_LEFT_CLASS,
    scroller.scrollLeft > EDGE_TOLERANCE_PX,
  );
  container.classList.toggle(MORE_RIGHT_CLASS, rest > EDGE_TOLERANCE_PX);
}

/**
 * 本文の表に、横スクロールの位置と幅の変化に追従する目印を付ける。
 *
 * @param article - 描画済みの本文の要素。
 * @returns 監視とイベントリスナーを解除するクリーンアップ関数。
 */
export function initTableOverflow(article: HTMLElement): () => void {
  const scrollers = [
    ...article.querySelectorAll<HTMLElement>(
      '.table-container > .table-scroll',
    ),
  ];
  const removers = scrollers.map((scroller) => {
    const onScroll = () => updateShade(scroller);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  });

  // 画面の幅、文字の大きさ、本文の表示の切り替えで、はみ出しが変わる。
  const observer =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => scrollers.forEach(updateShade));
  for (const scroller of scrollers) {
    observer?.observe(scroller);
    if (scroller.firstElementChild) {
      observer?.observe(scroller.firstElementChild);
    }
  }
  scrollers.forEach(updateShade);

  return () => {
    observer?.disconnect();
    removers.forEach((remove) => remove());
  };
}
