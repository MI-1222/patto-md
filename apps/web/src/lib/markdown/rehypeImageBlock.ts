/**
 * 画像 1 枚だけの段落に目印を付ける rehype のプラグイン。
 *
 * 閲覧ページは、目印の付いた段落を、表やコードと同じ幅まで広げる (`global.css`)。
 * CSS の `:only-child` は文字を数えないため、文中の画像と区別できず、変換の時に判定する。
 *
 * @module
 */

import type { Element, ElementContent, Root } from 'hast';
import { visit } from 'unist-util-visit';
import { getClassList } from './hastUtils';

/** 画像 1 枚だけの段落に付ける属性の名前 (hast のプロパティ名)。 */
const IMAGE_BLOCK_PROPERTY = 'dataImageBlock';

/** 段落の中身として数えない子 (空白の文字と、行番号のアンカー) かを返す。 */
function isIgnored(node: ElementContent): boolean {
  if (node.type === 'text') return node.value.trim() === '';
  if (node.type !== 'element') return true;
  return getClassList(node).includes('line-anchor');
}

/** 画像か、画像 1 枚だけを持つリンクかを返す。 */
function isSingleImage(node: ElementContent): boolean {
  if (node.type !== 'element') return false;
  if (node.tagName === 'img') return true;
  if (node.tagName !== 'a') return false;
  const content = node.children.filter((child) => !isIgnored(child));
  return content.length === 1 && isSingleImage(content[0]);
}

/**
 * 画像 1 枚だけの段落に `data-image-block` を付ける。
 * サニタイズで属性が落ちないように、サニタイズの後に適用する。
 */
export function rehypeMarkImageBlocks() {
  return (tree: Root) => {
    visit(tree, 'element', (node: Element) => {
      if (node.tagName !== 'p') return;
      const content = node.children.filter((child) => !isIgnored(child));
      if (content.length === 1 && isSingleImage(content[0])) {
        node.properties[IMAGE_BLOCK_PROPERTY] = '';
      }
    });
  };
}
