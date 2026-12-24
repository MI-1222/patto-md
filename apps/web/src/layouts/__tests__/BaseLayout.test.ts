import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import BaseLayout from '../BaseLayout.astro';

/** レイアウトを描画し、HTML の文字列を返す。 */
async function renderLayout(): Promise<string> {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  return container.renderToString(BaseLayout, {
    request: new Request('https://web.example.test/'),
    partial: false,
  });
}

/** 指定した要素の開始タグから、クラスの一覧を取り出す。 */
function classesOf(html: string, tag: 'html' | 'body'): string[] {
  const match = new RegExp(`<${tag}\\b[^>]*?\\sclass="([^"]*)"`).exec(html);
  return match ? match[1].split(/\s+/) : [];
}

describe('共通レイアウト (`BaseLayout.astro`)', () => {
  it('地の色、文字色、書体は `html` で指定し、`body` では指定しない。', async () => {
    const html = await renderLayout();

    expect(classesOf(html, 'html')).toEqual(
      expect.arrayContaining([
        'bg-neutral-950',
        'text-neutral-100',
        'font-sans',
      ]),
    );
    const bodyClasses = classesOf(html, 'body');
    expect(bodyClasses).toContain('min-h-full');
    // 選択範囲の配色 (`selection:`) は、地の指定ではないため除く。
    expect(
      bodyClasses.filter(
        (name) =>
          !name.startsWith('selection:') &&
          /(?:^|:)(?:bg|font|text)-/.test(name),
      ),
    ).toEqual([]);
  });
});
