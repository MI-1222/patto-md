/**
 * HAST の要素を扱う、`rehype` プラグイン共通の補助関数。
 *
 * @module
 */
import type { Element } from 'hast';

/** 要素の `className` プロパティを、文字列の配列として返す。 */
export function getClassList(node: Element): string[] {
  const rawClassName = node.properties?.className as unknown;
  if (Array.isArray(rawClassName)) {
    return rawClassName.map((c) => String(c));
  }
  return typeof rawClassName === 'string' ? rawClassName.split(' ') : [];
}
