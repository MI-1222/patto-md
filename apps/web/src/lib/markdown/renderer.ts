import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkRehype from 'remark-rehype';
import rehypeSlug from 'rehype-slug';
import rehypePrism from 'rehype-prism-plus/common';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import { visit } from 'unist-util-visit';
import type { Root as HastRoot, Element } from 'hast';
import {
  MATH_CONTAINER_CLASS,
  MATH_DISPLAY_CLASS,
  MATH_INLINE_CLASS,
  MATH_SOURCE_CLASS,
} from '../math/constants';
import { remarkPandocMath } from './pandocMath';

/** Markdownレンダリングのオプション定義。 */
export interface RenderMarkdownOptions {
  /**
   * `/api/assets/` で始まる画像パスに前置するAPIベースURL。
   * 指定時は絶対URLへ置換され、未指定時は相対パスを維持する。
   */
  assetBaseUrl?: string;
}

/** Markdownレンダリング結果オブジェクト。 */
export interface RenderMarkdownResult {
  /** 完全サニタイズ済みのHTML文字列。 */
  html: string;
}

/**
 * 既存の属性配列から指定プロパティ定義を除外し、新しい定義を追加するヘルパー。
 */
function updateAttributeDefinitions(
  existing: Array<string | [string, ...unknown[]]> = [],
  removeName: string,
  additions: Array<string | [string, ...unknown[]]>,
): Array<string | [string, ...unknown[]]> {
  const filtered = existing.filter((item) => {
    const name = typeof item === 'string' ? item : item[0];
    return name !== removeName;
  });
  return [...filtered, ...additions];
}

/** 要素の属性リストから既存の `className` 制限(タプル定義)を除去し、クラス名と行番号属性を許可する定義を返却する。 */
function allowClassAndLineAttributes(
  existing: Array<string | [string, ...unknown[]]> = [],
  additional: Array<string | [string, ...unknown[]]> = [],
): Array<string | [string, ...unknown[]]> {
  return updateAttributeDefinitions(existing, 'className', [
    'className',
    'class',
    ...lineAttributes,
    ...additional,
  ]);
}

/** 行番号リンクおよびディープリンク用の許可属性リスト。 */
const lineAttributes: string[] = [
  'id',
  'data-line',
  'data-line-start',
  'data-line-end',
  'dataLine',
  'dataLineStart',
  'dataLineEnd',
  'data-heading-id',
  'dataHeadingId',
  'line',
  'role',
  'tabIndex',
  'tabindex',
  'title',
  'ariaLabel',
  'aria-label',
  'ariaHidden',
  'aria-hidden',
];

/**
 * サニタイズ処理用のカスタムスキーマ。
 * シンタックスハイライト、見出しアンカー、GFMテーブル、行番号リンクの属性を保護する。
 */
export const sanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: '',
  attributes: {
    ...defaultSchema.attributes,
    h1: allowClassAndLineAttributes(defaultSchema.attributes?.h1),
    h2: allowClassAndLineAttributes(defaultSchema.attributes?.h2),
    h3: allowClassAndLineAttributes(defaultSchema.attributes?.h3),
    h4: allowClassAndLineAttributes(defaultSchema.attributes?.h4),
    h5: allowClassAndLineAttributes(defaultSchema.attributes?.h5),
    h6: allowClassAndLineAttributes(defaultSchema.attributes?.h6),
    div: allowClassAndLineAttributes(defaultSchema.attributes?.div, [
      'style',
      'data-mermaid-code',
    ]),
    span: allowClassAndLineAttributes(defaultSchema.attributes?.span, [
      'style',
      'ariaHidden',
    ]),
    p: allowClassAndLineAttributes(defaultSchema.attributes?.p),
    blockquote: allowClassAndLineAttributes(
      defaultSchema.attributes?.blockquote,
    ),
    ul: allowClassAndLineAttributes(defaultSchema.attributes?.ul),
    ol: allowClassAndLineAttributes(defaultSchema.attributes?.ol),
    li: allowClassAndLineAttributes(defaultSchema.attributes?.li),
    code: allowClassAndLineAttributes(
      defaultSchema.attributes?.code as Array<string | [string, ...unknown[]]>,
      ['style'],
    ),
    pre: allowClassAndLineAttributes(defaultSchema.attributes?.pre, [
      'style',
      'data-mermaid-code',
    ]),
    a: updateAttributeDefinitions(
      defaultSchema.attributes?.a as Array<string | [string, ...unknown[]]>,
      'className',
      [
        'className',
        'class',
        'target',
        'rel',
        'title',
        'ariaHidden',
        'ariaLabel',
        ...lineAttributes,
      ],
    ),
    img: [
      ...(defaultSchema.attributes?.img || []),
      'loading',
      'decoding',
      'className',
      'class',
      ...lineAttributes,
    ],
    table: allowClassAndLineAttributes(defaultSchema.attributes?.table),
    thead: [...(defaultSchema.attributes?.thead || []), ...lineAttributes],
    tbody: [...(defaultSchema.attributes?.tbody || []), ...lineAttributes],
    tr: allowClassAndLineAttributes(defaultSchema.attributes?.tr),
    th: allowClassAndLineAttributes(defaultSchema.attributes?.th, ['align']),
    td: allowClassAndLineAttributes(defaultSchema.attributes?.td, ['align']),
    hr: [...(defaultSchema.attributes?.hr || []), ...lineAttributes],
  },
};

/** HAST内のMermaidコードブロックを一時的に退避し、`rehypePrism` による構文分解を防ぐ `rehype` プラグイン。 */
function rehypeProtectMermaid() {
  return (tree: HastRoot) => {
    visit(tree, 'element', (node: Element, index, parent) => {
      if (
        node.tagName === 'pre' &&
        Array.isArray(node.children) &&
        node.children.length > 0
      ) {
        const firstChild = node.children[0];
        if (
          firstChild &&
          firstChild.type === 'element' &&
          firstChild.tagName === 'code'
        ) {
          const rawClassName = firstChild.properties?.className as unknown;
          const classList: string[] = Array.isArray(rawClassName)
            ? rawClassName.map((c) => String(c))
            : typeof rawClassName === 'string'
              ? rawClassName.split(' ')
              : [];

          const isMermaid = classList.some(
            (c: string) => c === 'language-mermaid' || c === 'mermaid',
          );

          if (isMermaid) {
            /** コードブロック内の生テキスト。 */
            const codeText = firstChild.children
              .filter((c) => c.type === 'text')
              .map((c) => (c as { value: string }).value)
              .join('');

            /** 一時的なMermaid退避用要素。 */
            const placeholderNode: Element = {
              type: 'element',
              tagName: 'div',
              properties: {
                className: ['mermaid-block'],
                'data-mermaid-code': codeText,
              },
              children: [{ type: 'text', value: codeText }],
            };

            if (parent && typeof index === 'number') {
              (parent.children as unknown[])[index] = placeholderNode;
            }
          }
        }
      }
    });
  };
}

/** 要素の `className` プロパティを、文字列の配列として返す。 */
function getClassList(node: Element): string[] {
  const rawClassName = node.properties?.className as unknown;
  if (Array.isArray(rawClassName)) {
    return rawClassName.map((c) => String(c));
  }
  return typeof rawClassName === 'string' ? rawClassName.split(' ') : [];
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

/** 一時退避されたMermaid要素を、安全な `<pre class="mermaid"><code>` 構造へ復元する `rehype` プラグイン。 */
function rehypeRestoreMermaid() {
  return (tree: HastRoot) => {
    visit(tree, 'element', (node: Element) => {
      if (
        node.tagName === 'div' &&
        Array.isArray(node.properties?.className) &&
        node.properties.className.includes('mermaid-block')
      ) {
        /** 退避されていたMermaid生コード文字列。 */
        const codeText = String(node.properties['data-mermaid-code'] ?? '');
        node.children = [
          {
            type: 'element',
            tagName: 'pre',
            properties: {
              className: ['mermaid'],
              'data-mermaid-code': codeText,
            },
            children: [
              {
                type: 'element',
                tagName: 'code',
                properties: {},
                children: [{ type: 'text', value: codeText }],
              },
            ],
          },
        ];
      }
    });
  };
}

/** 行番号属性(`data-line`)を付与する対象ブロック要素タグ一覧。 */
const BLOCK_TAGS = new Set([
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'ul',
  'ol',
  'li',
  'table',
  'tr',
  'pre',
  'hr',
]);

/** 直下のブロックのアンカーを自身が担う親のタグ (箇条書きの項目と引用)。直下の別行立ての数式にはアンカーを付けない。 */
const NESTED_BLOCK_PARENT_TAGS = new Set(['li', 'blockquote']);

/** 左側にホバーアンカーアイコンを表示するブロックタグ一覧(見出しおよび本文)。 */
const ANCHOR_BLOCK_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'blockquote',
  'li',
]);

/**
 * Markdown原本の位置情報(`position`)に基づき、ブロック要素・テーブル・別行立ての数式・コード行へ行番号属性を付与し、
 * 左側アンカーボタンを注入するHAST走査プラグイン。
 */
function rehypeAddLineNumbers() {
  return (tree: HastRoot, file?: { value?: unknown }) => {
    /** 重複付与を防止するための採番済みIDセット。 */
    const usedIds = new Set<string>();
    /** 原本Markdown文字列を行ごとに分割した配列。 */
    const rawMarkdown = typeof file?.value === 'string' ? file.value : '';
    const rawLines = rawMarkdown ? rawMarkdown.split(/\r?\n/) : [];

    visit(tree, 'element', (node: Element, index, parent) => {
      if (node.tagName === 'pre') {
        const isMermaid =
          Array.isArray(node.properties?.className) &&
          node.properties.className.includes('mermaid');

        if (!isMermaid && Array.isArray(node.children)) {
          const codeEl = node.children.find(
            (c): c is Element => c.type === 'element' && c.tagName === 'code',
          );

          if (codeEl && Array.isArray(codeEl.children)) {
            const codeLines = codeEl.children.filter(
              (c): c is Element =>
                c.type === 'element' &&
                c.tagName === 'span' &&
                Array.isArray(c.properties?.className) &&
                c.properties.className.includes('code-line'),
            );

            if (codeLines.length > 0 && node.position?.start?.line) {
              const preStartLine = node.position.start.line;
              const preEndLine = node.position.end?.line ?? preStartLine;

              /**
               * 原本行テキストまたは位置情報の差分からフェンスコードブロック(` ``` ` または `~~~`)かを判定する。
               * 原本行が存在する場合は先頭のフェンス記号を直接検証し、インデントコードブロックや空行を含む例外ケースでも正確に採番する。
               */
              const startLineText =
                preStartLine >= 1 && preStartLine <= rawLines.length
                  ? rawLines[preStartLine - 1].trimStart()
                  : null;

              const isFenced =
                startLineText !== null
                  ? /^(`{3,}|~{3,})/.test(startLineText)
                  : preEndLine - preStartLine >= codeLines.length + 1;

              const firstLineNumber = isFenced
                ? preStartLine + 1
                : preStartLine;

              codeLines.forEach((lineNode, index) => {
                const lineNumber = firstLineNumber + index;
                lineNode.properties = lineNode.properties || {};
                lineNode.properties['data-line'] = String(lineNumber);
                const lineId = `L${lineNumber}`;
                if (!lineNode.properties.id && !usedIds.has(lineId)) {
                  lineNode.properties.id = lineId;
                  usedIds.add(lineId);
                }

                /** 行の左端にクリック可能な独立した行番号リンク要素。 */
                const lineNumberEl: Element = {
                  type: 'element',
                  tagName: 'span',
                  properties: {
                    role: 'button',
                    tabIndex: 0,
                    className: ['line-number'],
                    'data-line': String(lineNumber),
                    ariaLabel: `L${lineNumber}へのパーマリンク`,
                    title:
                      'クリックで行リンクをコピー (Shift+クリックで範囲選択)',
                  },
                  children: [{ type: 'text', value: String(index + 1) }],
                };
                lineNode.children = [lineNumberEl, ...lineNode.children];
              });
            }
          }
        }
      }

      if (
        node.tagName === 'table' &&
        parent &&
        typeof index === 'number' &&
        node.position?.start?.line
      ) {
        const startLine = node.position.start.line;
        const endLine = node.position.end?.line ?? startLine;

        const lineId = `L${startLine}`;
        if (!usedIds.has(lineId)) {
          usedIds.add(lineId);
        }

        /**
         * テーブル要素を包むラッパーコンテナ。
         *
         * WHATWG HTML仕様上、`<table>` 直下への `<span>` 挿入による構文崩れを防ぐため、
         * 外側ラッパーにアンカーボタンを配置し、内部をレスポンシブ横スクロールコンテナとする。
         * 内部の `table` への重複付与を防ぎ、外側ラッパーにのみ行属性とアンカーを持たせる。
         */
        const tableContainerEl: Element = {
          type: 'element',
          tagName: 'div',
          properties: {
            className: ['table-container', 'line-block'],
            'data-line-start': String(startLine),
            'data-line-end': String(endLine),
            'data-line': String(startLine),
            id: lineId,
          },
          children: [
            {
              type: 'element',
              tagName: 'span',
              properties: {
                role: 'button',
                tabIndex: 0,
                className: ['line-anchor'],
                'data-line': String(startLine),
                ariaLabel: `L${startLine}へのパーマリンク`,
                title: 'クリックで行リンクをコピー (Shift+クリックで範囲選択)',
              },
              children: [
                {
                  type: 'element',
                  tagName: 'span',
                  properties: {
                    className: ['line-anchor-icon'],
                    ariaHidden: 'true',
                  },
                  children: [{ type: 'text', value: '#' }],
                },
              ],
            },
            {
              type: 'element',
              tagName: 'div',
              properties: {
                className: ['table-scroll'],
              },
              children: [node],
            },
          ],
        };

        (parent.children as unknown[])[index] = tableContainerEl;
        return;
      }

      if (
        node.tagName === 'div' &&
        getClassList(node).includes(MATH_DISPLAY_CLASS) &&
        parent &&
        typeof index === 'number' &&
        node.position?.start?.line
      ) {
        const startLine = node.position.start.line;
        const endLine = node.position.end?.line ?? startLine;
        const lineAttributes = {
          'data-line-start': String(startLine),
          'data-line-end': String(endLine),
          'data-line': String(startLine),
        };

        /**
         * 箇条書きの項目 (`li`) と引用 (`blockquote`) の直下の数式は、その中の段落と同じく、親がアンカーを担う。
         * 数式にもアンカーを付けると、項目の先頭の数式で同じ行のアンカーが 2 つ重なる。
         */
        if (
          parent.type === 'element' &&
          NESTED_BLOCK_PARENT_TAGS.has(parent.tagName)
        ) {
          (parent.children as unknown[])[index] = {
            type: 'element',
            tagName: 'div',
            properties: {
              className: [MATH_CONTAINER_CLASS],
              ...lineAttributes,
            },
            children: [node],
          } satisfies Element;
          return;
        }

        const lineId = `L${startLine}`;
        const hasLineId = !usedIds.has(lineId);
        if (hasLineId) {
          usedIds.add(lineId);
        }

        /**
         * 別行立ての数式を包む要素。
         *
         * ブラウザ側の描画は内側の `.math-source` の要素だけを置き換えるため、行番号の属性と行のアンカーは外側に持たせる。
         * アンカーを数式の要素の中に置くと、描画に使う原文 (`textContent`) に `#` が混ざる。
         */
        const mathContainerEl: Element = {
          type: 'element',
          tagName: 'div',
          properties: {
            className: [MATH_CONTAINER_CLASS, 'line-block'],
            ...lineAttributes,
            ...(hasLineId ? { id: lineId } : {}),
          },
          children: [
            {
              type: 'element',
              tagName: 'span',
              properties: {
                role: 'button',
                tabIndex: 0,
                className: ['line-anchor'],
                'data-line': String(startLine),
                ariaLabel: `L${startLine}へのパーマリンク`,
                title: 'クリックで行リンクをコピー (Shift+クリックで範囲選択)',
              },
              children: [
                {
                  type: 'element',
                  tagName: 'span',
                  properties: {
                    className: ['line-anchor-icon'],
                    ariaHidden: 'true',
                  },
                  children: [{ type: 'text', value: '#' }],
                },
              ],
            },
            node,
          ],
        };

        (parent.children as unknown[])[index] = mathContainerEl;
        return;
      }

      if (BLOCK_TAGS.has(node.tagName) && node.position?.start?.line) {
        const startLine = node.position.start.line;
        const endLine = node.position.end?.line ?? startLine;

        /** リスト項目(`li`)または引用(`blockquote`)の内側にネストされた段落かどうかの判定フラグ。親要素がアンカーを担うため二重付与を防ぐ。 */
        const isNestedParagraph =
          node.tagName === 'p' &&
          parent &&
          typeof parent === 'object' &&
          'tagName' in parent &&
          ((parent as Element).tagName === 'li' ||
            (parent as Element).tagName === 'blockquote');

        node.properties = node.properties || {};
        node.properties['data-line-start'] = String(startLine);
        node.properties['data-line-end'] = String(endLine);
        node.properties['data-line'] = String(startLine);

        if (!isNestedParagraph) {
          const existingClass = node.properties.className;
          const classList: string[] = Array.isArray(existingClass)
            ? existingClass.map(String)
            : [];
          if (!classList.includes('line-block')) {
            node.properties.className = [...classList, 'line-block'];
          }

          if (!node.properties.id && !node.tagName.startsWith('h')) {
            const lineId = `L${startLine}`;
            if (!usedIds.has(lineId)) {
              node.properties.id = lineId;
              usedIds.add(lineId);
            }
          }
        }

        if (
          !isNestedParagraph &&
          ANCHOR_BLOCK_TAGS.has(node.tagName) &&
          Array.isArray(node.children)
        ) {
          const isHeading = node.tagName.startsWith('h');
          const headingId = isHeading
            ? String(node.properties.id || '')
            : undefined;

          const lineAnchorEl: Element = {
            type: 'element',
            tagName: 'span',
            properties: {
              role: 'button',
              tabIndex: 0,
              className: isHeading
                ? ['line-anchor', 'heading-anchor']
                : ['line-anchor'],
              'data-line': String(startLine),
              ...(headingId ? { 'data-heading-id': headingId } : {}),
              ariaLabel: isHeading
                ? `${headingId || `L${startLine}`} へのパーマリンク`
                : `L${startLine}へのパーマリンク`,
              title: 'クリックでリンクをコピー (Shift+クリックで範囲選択)',
            },
            children: [
              {
                type: 'element',
                tagName: 'span',
                properties: {
                  className: ['line-anchor-icon'],
                  ariaHidden: 'true',
                },
                children: [{ type: 'text', value: '#' }],
              },
            ],
          };
          node.children = [lineAnchorEl, ...node.children];
        }
      }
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
    },
  });

  return {
    html: String(file),
  };
}

/** バッククォートで囲んだコードブロックの走査用正規表現。開始行は行頭 (インデント 3 つまで) に置き、情報文字列にバッククォートを含めない。閉じる行が無ければ末尾までを対象にする。 */
const BACKTICK_FENCED_CODE_PATTERN =
  /^ {0,3}(`{3,})[^`\n]*\n[\s\S]*?(?:^ {0,3}\1`*[ \t]*$|(?![\s\S]))/gm;

/** チルダで囲んだコードブロックの走査用正規表現。 */
const TILDE_FENCED_CODE_PATTERN =
  /^ {0,3}(~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1~*[ \t]*$|(?![\s\S]))/gm;

/** 行内コードの走査用正規表現。同じ長さのバッククォートの並びで囲んだ範囲を 1 つの行内コードとする。 */
const INLINE_CODE_PATTERN = /(?<!`)(`+)(?!`)([\s\S]+?)(?<!`)\1(?!`)/g;

/** 退避した行内コードの内容を、本文中で指す記号の走査用正規表現。私用領域の文字で挟み、Markdown の記法と衝突させない。 */
const INLINE_CODE_PLACEHOLDER_PATTERN = /\uE000(\d+)\uE001/g;

/**
 * 行内コードの内容を取り出す。
 *
 * 改行は空白に置き換える。前後が空白で、空白だけではない場合は、区切りとの間に入れた空白を 1 つずつ除く。
 *
 * @param content - 区切りの内側。
 * @returns 行内コードの内容。
 */
function unwrapInlineCode(content: string): string {
  const flattened = content.replace(/\r?\n/g, ' ');
  if (
    flattened.length > 2 &&
    flattened.startsWith(' ') &&
    flattened.endsWith(' ') &&
    flattened.trim().length > 0
  ) {
    return flattened.slice(1, -1);
  }
  return flattened;
}

/**
 * Markdown本文から装飾記号を除去し、OGP用の要約テキストを抽出する。
 *
 * コードブロックは取り除き、行内コードは内容だけを残す。
 * 行内コードの内容は記法として解釈しないため、`![](/a.png)` のような内容も除去せずに残す。
 * 行内コードの区切りは、Markdown の規則に合わせて同じ長さのバッククォートの並びで判定する。
 * このため、バッククォートを含むコードを `` ` `` や ` ``` ` で囲んだ本文も、概要に残る。
 *
 * @param markdown - 抽出元のMarkdown文字列。
 * @param maxLength - 抽出する最大文字数。デフォルトは 140 文字。
 * @returns 抽出したプレーンテキスト。
 */
export function extractDescription(
  markdown: string,
  maxLength: number = 140,
): string {
  if (!markdown || typeof markdown !== 'string') {
    return '';
  }

  /** 行内コードの内容。後続の記法除去から守るため、記号に置き換えて退避する。 */
  const inlineCodeContents: string[] = [];

  /** 各種Markdown装飾記号を除去したプレーンテキスト。 */
  const plainText = markdown
    .replace(BACKTICK_FENCED_CODE_PATTERN, '')
    .replace(TILDE_FENCED_CODE_PATTERN, '')
    .replace(INLINE_CODE_PATTERN, (_match, _delimiter, content: string) => {
      inlineCodeContents.push(unwrapInlineCode(content));
      return `\uE000${inlineCodeContents.length - 1}\uE001`;
    })
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s+/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/[*_]{1,3}([^*_]+)[*_]{1,3}/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(
      INLINE_CODE_PLACEHOLDER_PATTERN,
      (_match, index: string) => inlineCodeContents[Number(index)] ?? '',
    )
    .replace(/\s+/g, ' ')
    .trim();

  if (plainText.length <= maxLength) {
    return plainText;
  }

  return `${plainText.slice(0, maxLength)}...`;
}
