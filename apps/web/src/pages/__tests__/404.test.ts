import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import NotFoundPage from '../404.astro';

/** 404 のページを描画し、HTML の文字列を返す。 */
async function renderNotFoundPage(): Promise<string> {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  return container.renderToString(NotFoundPage, {
    request: new Request('https://web.example.test/no-such-page'),
  });
}

describe('404 のページ', () => {
  it('文書とフォルダのどちらにも通じる見出しを表示する。', async () => {
    const html = await renderNotFoundPage();

    expect(html).toMatch(/<h1\b[^>]*>\s*ページが見つかりません\s*<\/h1>/);
    expect(html).toContain('<title>ページが見つかりません - patto-md</title>');
    expect(html).toContain(
      'content="指定されたページは存在しないか、公開されていません。"',
    );
  });

  it('理由を期限切れと断定せず、次にできることを案内する。', async () => {
    const html = await renderNotFoundPage();

    expect(html).toContain(
      '指定されたURLのページは存在しないか、公開されていません。URLをご確認ください。',
    );
    expect(html).not.toContain('有効期限');
    expect(html).toContain('トップページへ戻る');
  });

  it('トップページへのリンクを、主要ボタンの見た目にする。', async () => {
    const html = await renderNotFoundPage();

    const link = /<a href="\/" class="([^"]*)"[^>]*>\s*トップページへ戻る/.exec(
      html,
    );
    expect(link?.[1]?.split(' ')).toEqual(
      expect.arrayContaining(['bg-primary', 'rounded-control']),
    );
  });
});
