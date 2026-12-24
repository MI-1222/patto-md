import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import Header from '../Header.astro';

/** 指定のパスのヘッダーを描画し、項目ごとに強調の有無を返す。 */
async function highlightedItems(path: string) {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  const html = await container.renderToString(Header, {
    request: new Request(`https://web.example.test${path}`),
  });
  /** 項目のリンクの開始タグが、強調の色を持つか。 */
  const isActive = (key: string) => {
    const tag = new RegExp(`<a\\b[^>]*data-header-nav="${key}"[^>]*>`).exec(
      html,
    )?.[0];
    if (!tag) throw new Error(`ヘッダーの項目が見つかりません: ${key}`);
    return tag.includes('text-blue-400');
  };
  return { all: isActive('all-documents'), mine: isActive('my-documents') };
}

describe('ヘッダーの文書一覧の強調 (`Header.astro` の描画)', () => {
  // 事前描画の時点の `Astro.url` は、`build.format: 'file'` のため `.html` が付く。
  it.each(['/documents', '/documents/', '/documents.html'])(
    '%j では「公開一覧」を強調する。',
    async (path) => {
      expect(await highlightedItems(path)).toEqual({ all: true, mine: false });
    },
  );

  it('`mine=1` なら「マイ文書」を強調する。', async () => {
    expect(await highlightedItems('/documents?mine=1')).toEqual({
      all: false,
      mine: true,
    });
  });

  it.each(['/documents-foo', '/documents/foo', '/p/abc'])(
    '文書一覧でない %j では、どちらも強調しない。',
    async (path) => {
      expect(await highlightedItems(`${path}?mine=1`)).toEqual({
        all: false,
        mine: false,
      });
    },
  );
});

describe('ヘッダーの項目名 (`Header.astro` の描画)', () => {
  it('`/my` へのリンクの文字は「設定」にする。', async () => {
    const renderers = await loadRenderers([getContainerRenderer()]);
    const container = await AstroContainer.create({ renderers });
    const html = await container.renderToString(Header);
    const link = /<a\b[^>]*href="\/my\?tab=tokens"[^>]*>([\s\S]*?)<\/a>/.exec(
      html,
    );
    expect(link?.[1].trim()).toBe('設定');
  });
});

describe('狭い画面のヘッダー (`Header.astro` の描画)', () => {
  it('374px 以下ではロゴの文字を画面から隠し、リンクの読み上げ名として残す。', async () => {
    const renderers = await loadRenderers([getContainerRenderer()]);
    const container = await AstroContainer.create({ renderers });
    const html = await container.renderToString(Header);
    const link = /<a\b[^>]*href="\/"[^>]*>([\s\S]*?)<\/a>/.exec(html)?.[1];
    const name = /<span\b[^>]*class="([^"]*)"[^>]*>\s*patto-md\s*<\/span>/.exec(
      link ?? '',
    );
    expect(name).not.toBeNull();
    // `hidden` は読み上げからも消えるため、`sr-only` で隠す。
    expect(name?.[1].split(' ')).toContain('max-[375px]:sr-only');
    expect(name?.[1].split(' ')).not.toContain('max-[375px]:hidden');
    expect(name?.[0]).not.toContain('aria-hidden');
  });
});
