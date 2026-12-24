import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import PublishPage from '../index.astro';

describe('公開の画面のページ', () => {
  it('内容を表す見出しは、画面に出さない形で 1 つだけ置く。', async () => {
    const renderers = await loadRenderers([getContainerRenderer()]);
    const container = await AstroContainer.create({ renderers });
    const html = await container.renderToString(PublishPage, {
      request: new Request('https://web.example.test/'),
    });

    expect(html.match(/<h1\b/g)).toHaveLength(1);
    expect(html).toMatch(
      /<h1\b[^>]*class="sr-only"[^>]*>\s*Markdownを公開する\s*<\/h1>/,
    );
  });
});
