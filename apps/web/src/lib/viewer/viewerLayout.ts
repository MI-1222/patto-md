/**
 * 閲覧画面の枠の Tailwind CSS のクラスと、本文を包む要素の `id`。
 * サーバーで描画する閲覧ページと、ブラウザで組み立てる `DocumentViewer` が、同じ見た目にするために共有する。
 *
 * 枠は部品にしない。Astro は、フレームワークの部品の slot を除くために部品の出力全体を文字列置換するため、
 * 本文を slot に入れると、本文の属性の値まで書き換わり、スクリプトの混入を招く。
 *
 * @module
 */

/** 画面全体の幅と余白。 */
export const VIEWER_CONTAINER_CLASS =
  'mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12 print:p-0';

/** 題名、操作、本文、通報を包む枠。 */
export const VIEWER_CARD_CLASS =
  'overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900/40 shadow-2xl backdrop-blur-sm print:overflow-visible print:rounded-none print:border-0 print:bg-transparent print:shadow-none print:backdrop-blur-none';

/** 本文を包む要素。 */
export const VIEWER_BODY_CLASS = 'px-4 py-6 sm:px-8 sm:py-10 print:p-0';

/** 本文の後に置く、通報の入口の欄。 */
export const VIEWER_FOOTER_CLASS =
  'border-t border-neutral-800/60 bg-neutral-950/20 px-6 py-4 sm:px-8 print:hidden';

/** 本文を包む要素の `id`。タブが、変更履歴の表示の間にこの要素を隠す。 */
export const DOCUMENT_BODY_CONTAINER_ID = 'document-body';
