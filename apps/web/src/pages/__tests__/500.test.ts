import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import ServerErrorPage from '../500.astro';

/** 500 のページを描画し、HTML の文字列を返す。 */
async function renderServerErrorPage(): Promise<string> {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  return container.renderToString(ServerErrorPage, {
    request: new Request('https://web.example.test/p/AbCdEf123456'),
  });
}

/** 文言の一致するリンクの、属性の文字列を返す。 */
function findLinkAttributes(html: string, text: string): string | undefined {
  return new RegExp(`<a\\b([^>]*)>\\s*${text}\\s*</a>`).exec(html)?.[1];
}

describe('500 のページ', () => {
  it('同じ URL を開き直す「再試行」を、主要ボタンにする。', async () => {
    const attributes = findLinkAttributes(
      await renderServerErrorPage(),
      '再試行',
    );

    // 空の `href` は、スクリプトが動かなくても、開いている URL を開き直す。
    expect(attributes).toMatch(/\bhref(?:=""|(?=\s|$))/);
    expect(attributes).toContain('bg-primary');
  });

  it('トップページへのリンクを、副ボタンにする。', async () => {
    const attributes = findLinkAttributes(
      await renderServerErrorPage(),
      'トップページへ戻る',
    );

    expect(attributes).toContain('href="/"');
    expect(attributes).toContain('border-line-strong');
    expect(attributes).not.toContain('bg-primary');
  });
});
