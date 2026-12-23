import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkRehype from 'remark-rehype';
import rehypeSlug from 'rehype-slug';
import rehypePrism from 'rehype-prism-plus/common';
import rehypeSanitize from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import { visit } from 'unist-util-visit';
import type { Root as HastRoot, Element } from 'hast';
import {
  MATH_DISPLAY_CLASS,
  MATH_INLINE_CLASS,
  MATH_SOURCE_CLASS,
} from '../math/constants';
import { remarkPandocMath } from './pandocMath';
import { getClassList } from './hastUtils';
import { rehypeAddLineNumbers } from './rehypeLineNumbers';
import { rehypeProtectMermaid, rehypeRestoreMermaid } from './rehypeMermaid';
import { rehypeMarkTitleHeading } from './rehypeTitleHeading';
import { sanitizeSchema } from './sanitizeSchema';

// 既存の参照先 (`./renderer`) からも使えるよう、再エクスポートする。
export { sanitizeSchema };

/** Markdownレンダリングのオプション定義。 */
export interface RenderMarkdownOptions {
  /**
   * `/api/assets/` で始まる画像パスに前置するAPIベースURL。
   * 指定時は絶対URLへ置換され、未指定時は相対パスを維持する。
   */
  assetBaseUrl?: string;
  /**
   * 画面が本文の上に出す文書のタイトル。
   * 指定時は、これと一致する先頭の H1 に、隠すための印 (`data-title-heading`) を付ける。
   */
  documentTitle?: string;
}

/** Markdownレンダリング結果オブジェクト。 */
export interface RenderMarkdownResult {
  /** 完全サニタイズ済みのHTML文字列。 */
  html: string;
}

/** 要素の直下にあるテキストを連結して返す。 */
function getDirectText(node: Element): string {
  return node.children
    .filter((c) => c.type === 'text')
    .map((c) => (c as { value: string }).value)
    .join('');
}

/**
 * `remark-math` が出力した数式の要素を、ブラウザで描画する前の原文の要素へ置き換える `rehype` プラグイン。
 *
 * 行内の数式は `<code class="math-inline math-source">`、別行立ての数式は `<div class="math-display math-source">` にする。
 * 別行立ての数式を `pre` から外すことで、`rehypePrism` の行の分解と、コード行の行番号の付与を受けないようにする。
 * 別行立ての数式には元の位置情報を残し、`rehypeAddLineNumbers` が行のアンカーを持つ外側の要素で包む。
 * 描画はブラウザ側 (`lib/math`) で行い、JavaScript が無い閲覧では原文の LaTeX をそのまま表示する。
 */
function rehypeMathSource() {
  return (tree: HastRoot) => {
    visit(tree, 'element', (node: Element, index, parent) => {
      if (
        node.tagName === 'code' &&
        getClassList(node).includes('math-inline')
      ) {
        node.properties = { className: [MATH_INLINE_CLASS, MATH_SOURCE_CLASS] };
        return;
      }

      if (node.tagName !== 'pre' || !parent || typeof index !== 'number') {
        return;
      }
      const codeEl = node.children.find(
        (c): c is Element => c.type === 'element' && c.tagName === 'code',
      );
      if (!codeEl || !getClassList(codeEl).includes('math-display')) {
        return;
      }

      /** 別行立ての数式の原文を持つ要素。 */
      const displayEl: Element = {
        type: 'element',
        tagName: 'div',
        properties: { className: [MATH_DISPLAY_CLASS, MATH_SOURCE_CLASS] },
        children: [{ type: 'text', value: getDirectText(codeEl) }],
        position: node.position,
      };
      (parent.children as unknown[])[index] = displayEl;
    });
  };
}

/**
 * HAST内の画像ノードを走査し、アセットURLを正規化する `rehype` プラグイン。
 * `file.data.assetBaseUrl` からベースURLを取得し、`/api/assets/` で始まる画像パスを絶対URLへ変換する。
 */
function rehypeResolveAssetUrls() {
  return (tree: HastRoot, file: { data?: Record<string, unknown> }) => {
    const baseUrl = file.data?.assetBaseUrl;
    if (typeof baseUrl !== 'string' || baseUrl.length === 0) {
      return;
    }
    /** 末尾のスラッシュを除去して正規化したAPIベースURL。 */
    const normalizedBase = baseUrl.replace(/\/+$/, '');

    visit(tree, 'element', (node: Element) => {
      if (node.tagName === 'img' && node.properties?.src) {
        const src = String(node.properties.src);
        if (src.startsWith('/api/assets/')) {
          node.properties.src = `${normalizedBase}${src}`;
        }
      }
    });
  };
}

/**
 * モジュールスコープで初期化し、イミュータブルに凍結した `unified` プロセッサ。
 * リクエストごとのプラグイン再登録処理を省き、Cloudflare Workers や Cloudflare Pages での実行負荷を抑える。
 */
const markdownProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkPandocMath)
  .use(remarkRehype, { allowDangerousHtml: false })
  .use(rehypeSlug)
  // 行のアンカーの `#` が見出しの文字に混ざる前に、タイトルと比べる。
  .use(rehypeMarkTitleHeading)
  .use(rehypeMathSource)
  .use(rehypeProtectMermaid)
  .use(rehypePrism, { ignoreMissing: true })
  .use(rehypeRestoreMermaid)
  .use(rehypeAddLineNumbers)
  .use(rehypeResolveAssetUrls)
  .use(
    rehypeSanitize,
    sanitizeSchema as unknown as Parameters<typeof rehypeSanitize>[0],
  )
  .use(rehypeStringify)
  .freeze();

/**
 * Markdown文字列をHTMLへ変換する。
 * GFM拡張構文、見出しアンカー、コードハイライト、サニタイズ処理を適用する。
 * 数式 (`$...$`、`$$...$$`) は描画せず、ブラウザ側で描画するための原文の要素として出力する (`lib/math`)。
 * 数式は Pandoc と同じ規則で区切り、`$5 と $10` のような金額の表記を数式にしない。行を占める `$$` の数式を別行立てにする (`remarkPandocMath`)。
 *
 * @param markdown - レンダリング対象のMarkdown文字列。
 * @param options - アセットURL解決オプション。
 * @returns サニタイズ済みHTMLを含む変換結果。
 */
export async function renderMarkdown(
  markdown: string,
  options: RenderMarkdownOptions = {},
): Promise<RenderMarkdownResult> {
  const file = await markdownProcessor.process({
    value: markdown,
    data: {
      assetBaseUrl: options.assetBaseUrl,
      documentTitle: options.documentTitle,
    },
  });

  return {
    html: String(file),
  };
}
