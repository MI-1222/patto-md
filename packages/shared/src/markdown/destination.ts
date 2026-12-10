import type { Data, Processor } from 'unified';
import type { Node } from 'unist';
import type { SourceRange } from './types.ts';

/** `mdast-util-from-markdown` の拡張の型 (remark-parse が `unified` の `Data` に登録する)。 */
type FromMarkdownExtension = Extract<
  NonNullable<Data['fromMarkdownExtensions']>[number],
  { exit?: unknown }
>;

/**
 * 画像、リンク、参照の定義のリンク先 (destination) の、原文での範囲を記録する remark のプラグインを作る。
 *
 * micromark の `resourceDestination` (`![alt](dest "title")` の `dest`) と `definitionDestination`
 * (`[label]: dest "title"` の `dest`) のトークンを終えた時点で、構築中のノード (スタックの末尾) に範囲を対応付ける。
 * 範囲は山括弧 (`<dest>`) を含み、title は含まない。
 * ノードの `url` はエスケープや文字参照を解いた値のため、原文の置換にはこの範囲を使う。
 *
 * micromark は先頭の BOM (U+FEFF) を読み飛ばし、位置に数えない。原文が BOM で始まる場合は、
 * 範囲を原文の文字列の位置に合わせるため `offsetShift` に 1 を渡す。
 *
 * @param ranges - ノードから範囲を引く表。解析のたびに新しい表を渡す。
 * @param offsetShift - トークンの位置に足す値。原文が BOM で始まる場合は 1。
 * @returns `unified().use()` に渡すプラグイン。
 */
export function remarkDestinationRanges(
  ranges: WeakMap<Node, SourceRange>,
  offsetShift = 0,
) {
  return function (this: Processor) {
    /** トークンの範囲を、構築中のノードに対応付けるハンドラ。 */
    const extension: FromMarkdownExtension = {
      exit: {
        resourceDestination(token) {
          const node = this.stack[this.stack.length - 1];
          if (node) {
            ranges.set(node, {
              start: token.start.offset + offsetShift,
              end: token.end.offset + offsetShift,
            });
          }
        },
        definitionDestination(token) {
          const node = this.stack[this.stack.length - 1];
          if (node) {
            ranges.set(node, {
              start: token.start.offset + offsetShift,
              end: token.end.offset + offsetShift,
            });
          }
        },
      },
    };

    const data = this.data();
    const extensions =
      data.fromMarkdownExtensions || (data.fromMarkdownExtensions = []);
    extensions.push(extension);
  };
}
