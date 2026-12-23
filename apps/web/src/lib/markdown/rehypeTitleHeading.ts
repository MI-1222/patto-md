/**
 * 文書のタイトルと重なる先頭の見出しに、印を付ける `rehype` プラグイン。
 *
 * 画面はタイトルを本文の上に出すため、同じ文言の先頭の H1 は隠す。文言が異なる H1 は、利用者が書いた内容として残す。
 *
 * @module
 */
import type { Element, ElementContent, Root as HastRoot } from 'hast';

/** 先頭の H1 に一致する、本文の原文の行。CLI がタイトルを取り出す形に合わせる。 */
const ATX_H1_LINE = /^\s*#\s+(.+)$/;

/** 連続する空白を 1 つにまとめ、前後の空白を除く。 */
function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** 子孫のテキストを連結して返す。 */
function getText(node: ElementContent): string {
  if (node.type === 'text') return node.value;
  return node.type === 'element' ? node.children.map(getText).join('') : '';
}

/** 子孫に画像があるかを返す。 */
function hasImage(node: Element): boolean {
  return node.children.some(
    (child) =>
      child.type === 'element' && (child.tagName === 'img' || hasImage(child)),
  );
}

/**
 * 本文の先頭の H1 がタイトルと一致する場合に、`data-title-heading` を付ける。
 *
 * タイトルは公開の経路で作り方が異なる。Web は書式を除いた文字列、CLI は原文のままの文字列を使うため、
 * 描画後の文字列か、原文の見出し行の、どちらかが一致すれば重なるとみなす。
 * 画像を含む見出しは、タイトルに現れない内容を持つため、印を付けない。
 * タイトルは `file.data.documentTitle` で受け取る。
 */
export function rehypeMarkTitleHeading() {
  return (
    tree: HastRoot,
    file: { value?: unknown; data?: Record<string, unknown> },
  ) => {
    const documentTitle = file.data?.documentTitle;
    if (typeof documentTitle !== 'string') return;
    const title = collapseSpaces(documentTitle);

    const heading = tree.children.find(
      (child): child is Element => child.type === 'element',
    );
    if (heading?.tagName !== 'h1' || hasImage(heading)) return;

    const lineNumber = heading.position?.start.line;
    const sourceLine =
      typeof file.value === 'string' && lineNumber
        ? file.value.split(/\r?\n/)[lineNumber - 1]
        : undefined;
    const candidates = [
      getText(heading),
      sourceLine?.match(ATX_H1_LINE)?.[1] ?? '',
    ];
    if (
      title !== '' &&
      candidates.some((candidate) => collapseSpaces(candidate) === title)
    ) {
      heading.properties.dataTitleHeading = '';
    }
  };
}
