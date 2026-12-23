/**
 * 数式の要素に付けるクラス名。
 *
 * サーバー側の Markdown の描画 (`lib/markdown/renderer.ts`) と、ブラウザ側の数式の描画 (`lib/math/renderer.ts`) で共有する。
 * ブラウザ側のスクリプトが `unified` などの描画の依存を読み込まないよう、定数だけをこのモジュールに置く。
 *
 * @module
 */

/** 描画前の数式の原文を持つ要素のクラス名。ブラウザ側の描画はこのクラスの要素を探す。 */
export const MATH_SOURCE_CLASS = 'math-source';

/** 行内の数式の要素のクラス名。 */
export const MATH_INLINE_CLASS = 'math-inline';

/** 別行立ての数式の要素のクラス名。 */
export const MATH_DISPLAY_CLASS = 'math-display';

/** 描画に失敗し、原文のまま残した数式の要素のクラス名。 */
export const MATH_ERROR_CLASS = 'math-error';

/**
 * 描画した数式の外側の要素 (`span.math-inline`、`div.math-display`) に、TeX の原文を持たせる属性の名前。
 * 選択した数式のコピーで、MathML の文字の代わりにこの原文をクリップボードへ入れる。
 */
export const MATH_TEX_ATTRIBUTE = 'data-math-tex';

/** 別行立ての数式を包む要素のクラス名。表と同じく、行番号の属性と行のアンカーを持つ。 */
export const MATH_CONTAINER_CLASS = 'math-container';
