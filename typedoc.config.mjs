/** 全角文字。前後の改行を空白にしない対象。 */
const WIDE_CHARACTER = /[\u3000-\u30ff\u3400-\u9fff\uff01-\uff60]/;

/**
 * TypeDoc の設定。
 *
 * 改行の規則に関数が要るため、JSON ではなく JavaScript で書く。
 *
 * @type {Partial<import('typedoc').TypeDocOptions>}
 */
export default {
  name: 'patto-md',
  entryPointStrategy: 'packages',
  entryPoints: ['apps/*', 'packages/*'],
  packageOptions: {
    entryPointStrategy: 'expand',
    entryPoints: ['src'],
    exclude: [
      '**/__tests__/**',
      '**/test-utils/**',
      '**/testing/**',
      '**/apps/web/src/**/index.ts',
      '**/packages/shared/src/**/index.ts',
    ],
    excludeExternals: true,
    // `@throws {型}` の型名を出力に残す。
    preservedTypeAnnotationTags: ['@throws'],
  },
  readme: 'README.md',
  projectDocuments: ['docs/*.md'],
  out: 'api-docs',
  plugin: ['@boneskull/typedoc-plugin-mermaid'],
  mermaidSource: 'local',
  ignoredHighlightLanguages: ['mermaid'],
  // 一覧の要約の欄に、コメントの最初の段落を使う。
  useFirstParagraphOfCommentAsSummary: true,
  markdownItLoader(markdownIt) {
    // 日本語の文の途中の改行が、空白として表示されるのを防ぐ。
    markdownIt.renderer.rules.softbreak = (tokens, index) => {
      const previous = tokens[index - 1]?.content.at(-1) ?? '';
      const next = tokens[index + 1]?.content[0] ?? '';
      const joins =
        WIDE_CHARACTER.test(previous) ||
        (previous === '' && WIDE_CHARACTER.test(next));
      return joins ? '' : '\n';
    };
  },
};
