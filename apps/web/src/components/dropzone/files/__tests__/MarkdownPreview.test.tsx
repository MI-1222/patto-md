import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '@patto-md/shared/markdown';
import { MarkdownPreview } from '../MarkdownPreview';

/** Markdown を、公開前のプレビューの HTML にする。 */
async function renderPreview(markdown: string): Promise<string> {
  const { ast } = await parseMarkdown(markdown);
  return renderToStaticMarkup(
    <MarkdownPreview
      title={null}
      ast={ast}
      reconciliation={null}
      previewUrlMap={new Map()}
    />,
  );
}

describe('公開前のプレビュー (`MarkdownPreview`)', () => {
  it('見出しと引用は、要素ごとのクラスを付けず、共有の組版に任せる。', async () => {
    const html = await renderPreview(
      '# 一\n\n## 二\n\n### 三\n\n#### 四\n\n> 引用\n',
    );

    expect(html).toContain('markdown-typography');
    expect(html).toContain('data-preview-root=""');
    for (const tag of ['h1', 'h2', 'h3', 'h4', 'blockquote']) {
      expect(html).toContain(`<${tag}>`);
    }
  });

  it('引用の中の段落、強調、箇条書き、表のセルには、無彩色の文字色を付けない。', async () => {
    const html = await renderPreview(
      '> 段落の **太字** と *斜体*\n>\n> - 項目\n>\n> | 列 |\n> | - |\n> | 値 |\n',
    );
    const quote = /<blockquote>(.*)<\/blockquote>/s.exec(html)?.[1] ?? '';

    for (const tag of ['<p ', '<strong ', '<em ', '<ul ', '<td ']) {
      expect(quote).toContain(tag);
    }
    expect(quote).not.toMatch(/text-neutral-/);
  });
});
