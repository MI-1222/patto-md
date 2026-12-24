/**
 * 本文のブロックへ行番号の属性とアンカーを付ける `rehype` プラグイン。
 *
 * Markdown の原本の位置情報から、行へのリンク (`#L12`) と範囲選択に使う属性を付与する。
 *
 * @module
 */
import { visit } from 'unist-util-visit';
import type { Root as HastRoot, Element } from 'hast';
import { MATH_CONTAINER_CLASS, MATH_DISPLAY_CLASS } from '../math/constants';
import { getClassList } from './hastUtils';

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
 * マウスとタッチだけで使う行リンクの属性。Tab で止めず、読み上げもしない。
 * 行と段落のすべてで止まると、キーボードで本文の後ろへ進めないため、キーボードの対象は見出しのアンカーに限る。
 */
const POINTER_ONLY_PROPERTIES = { ariaHidden: 'true' } as const;

/**
 * Markdown原本の位置情報(`position`)に基づき、ブロック要素・テーブル・別行立ての数式・コード行へ行番号属性を付与し、
 * 左側アンカーボタンを注入するHAST走査プラグイン。
 */
export function rehypeAddLineNumbers() {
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
                    ...POINTER_ONLY_PROPERTIES,
                    className: ['line-number'],
                    'data-line': String(lineNumber),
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
                ...POINTER_ONLY_PROPERTIES,
                className: ['line-anchor'],
                'data-line': String(startLine),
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
                ...POINTER_ONLY_PROPERTIES,
                className: ['line-anchor'],
                'data-line': String(startLine),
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
              ...(isHeading
                ? {
                    role: 'button',
                    tabIndex: 0,
                    ariaLabel: `${headingId || `L${startLine}`} へのパーマリンク`,
                  }
                : POINTER_ONLY_PROPERTIES),
              className: isHeading
                ? ['line-anchor', 'heading-anchor']
                : ['line-anchor'],
              'data-line': String(startLine),
              ...(headingId ? { 'data-heading-id': headingId } : {}),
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
