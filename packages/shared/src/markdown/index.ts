/**
 * Markdown の画像の参照の解析と置換の入口。
 *
 * 本文を remark の構文木にして画像の参照を抽出し、リンク先の原文での範囲で URL を置き換える。
 * 画像を公開する経路どうしで、同じ書き方を同じ結果で扱うために共有する。
 * remark に依存するため、パッケージの入口 (`@patto-md/shared`) からは再エクスポートせず、
 * `@patto-md/shared/markdown` から読み込む。
 */

export * from './types.ts';
export * from './path.ts';
export * from './traverse.ts';
export * from './parser.ts';
export * from './replace.ts';
export * from './scan.ts';
