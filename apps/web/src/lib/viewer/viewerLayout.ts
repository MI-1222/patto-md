/**
 * 閲覧画面の配置の Tailwind CSS のクラスと、本文を包む要素の `id`。
 * サーバーで描画する閲覧ページと、ブラウザで組み立てる `DocumentViewer` が、同じ見た目にするために共有する。
 *
 * 配置は部品にしない。Astro は、フレームワークの部品の slot を除くために部品の出力全体を文字列置換するため、
 * 本文を slot に入れると、本文の属性の値まで書き換わり、スクリプトの混入を招く。
 *
 * @module
 */

/**
 * 読み物の幅。左右の余白を含めて 688px とし、本文の 1 行を約 40 字にする。
 * 固定する題名の帯も、本文と左端をそろえるために、同じ幅を使う。
 */
export const VIEWER_WIDTH_CLASS = 'max-w-[43rem]';

/**
 * 画面全体の幅と余白。題名、操作、本文、通報の左右の余白は、この要素だけが持つ。
 * 読み物の幅の制限は画面向けのため、印刷では 896px まで使う。
 * 幅の広い画面の横の目次を、この要素を基準に右へ置くため、`relative` にする。
 */
export const VIEWER_CONTAINER_CLASS = `relative mx-auto ${VIEWER_WIDTH_CLASS} px-4 py-6 sm:px-6 sm:py-8 print:max-w-4xl print:p-0`;

/** 本文を包む要素。上の線で、題名と操作の領域から区切る。 */
export const VIEWER_BODY_CLASS =
  'border-t border-line pt-6 sm:pt-8 print:border-0 print:pt-0';

/** 本文の後に置く、通報の入口の欄。 */
export const VIEWER_FOOTER_CLASS =
  'mt-8 border-t border-line pt-3 print:hidden';

/** 本文を包む要素の `id`。タブが、変更履歴の表示の間にこの要素を隠す。 */
export const DOCUMENT_BODY_CONTAINER_ID = 'document-body';
