import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import Header from '../Header.astro';

/** 指定のパスのヘッダーを描画し、項目ごとに現在のページの印の有無を返す。 */
async function highlightedItems(path: string) {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  const html = await container.renderToString(Header, {
    request: new Request(`https://web.example.test${path}`),
  });
  /** 項目のリンクの開始タグが、現在のページの印を持つか。 */
  const isActive = (key: string) => {
    const tag = new RegExp(`<a\\b[^>]*data-header-nav="${key}"[^>]*>`).exec(
      html,
    )?.[0];
    if (!tag) throw new Error(`ヘッダーの項目が見つかりません: ${key}`);
    return tag.includes('aria-current="page"');
  };
  return { all: isActive('all-documents'), mine: isActive('my-documents') };
}

describe('ヘッダーの現在のページの印 (`Header.astro` の描画)', () => {
  // 事前描画の時点の `Astro.url` は、`build.format: 'file'` のため `.html` が付く。
  it.each(['/documents', '/documents/', '/documents.html'])(
    '%j では「公開文書」に印を付ける。',
    async (path) => {
      expect(await highlightedItems(path)).toEqual({ all: true, mine: false });
    },
  );

  it('`mine=1` なら「マイ文書」に印を付ける。', async () => {
    expect(await highlightedItems('/documents?mine=1')).toEqual({
      all: false,
      mine: true,
    });
  });

  it.each(['/documents-foo', '/documents/foo', '/p/abc'])(
    '文書一覧でない %j では、どちらにも印を付けない。',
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

  it('`/documents` へのリンクの文字は「公開文書」にする。', async () => {
    const renderers = await loadRenderers([getContainerRenderer()]);
    const container = await AstroContainer.create({ renderers });
    const html = await container.renderToString(Header);
    const link = /<a\b[^>]*href="\/documents"[^>]*>([\s\S]*?)<\/a>/.exec(html);
    expect(link?.[1].trim()).toBe('公開文書');
  });
});

describe('狭い画面のヘッダー (`Header.astro` の描画)', () => {
  it('高さの計測とフォーカスの余白の打ち消しに使う属性を持つ。', async () => {
    const renderers = await loadRenderers([getContainerRenderer()]);
    const container = await AstroContainer.create({ renderers });
    const html = await container.renderToString(Header);

    expect(/<header\b[^>]*\bdata-site-header\b/.test(html)).toBe(true);
  });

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

describe('設定の項目の現在のページの印 (`Header.astro` の描画)', () => {
  /** 指定のパスのヘッダーを描画し、`/my` へのリンクの開始タグを返す。 */
  async function settingsLink(path: string) {
    const renderers = await loadRenderers([getContainerRenderer()]);
    const container = await AstroContainer.create({ renderers });
    const html = await container.renderToString(Header, {
      request: new Request(`https://web.example.test${path}`),
    });
    return /<a\b[^>]*href="\/my\?tab=tokens"[^>]*>/.exec(html)?.[0];
  }

  // 事前描画の時点の `Astro.url` は `.html` が付く。
  it.each(['/my', '/my/', '/my.html', '/my?tab=tokens'])(
    '%j では印を付ける。',
    async (path) => {
      expect(await settingsLink(path)).toContain('aria-current="page"');
    },
  );

  it.each(['/documents', '/mypage', '/my-foo', '/my/foo'])(
    '%j では印を付けない。',
    async (path) => {
      const link = await settingsLink(path);
      expect(link).toBeDefined();
      expect(link).not.toContain('aria-current="page"');
    },
  );
});

describe('ヘッダーの項目の見た目 (`Header.astro` の描画)', () => {
  it('ページの項目は、等幅にせず、現在のページの下線と 44px の押せる範囲を持つ。', async () => {
    const renderers = await loadRenderers([getContainerRenderer()]);
    const container = await AstroContainer.create({ renderers });
    const html = await container.renderToString(Header);
    const links = [
      ...html.matchAll(/<a\b[^>]*href="\/(?:documents|my)[^"]*"[^>]*>/g),
    ].map((match) => /class="([^"]*)"/.exec(match[0])?.[1].split(' ') ?? []);

    expect(links).toHaveLength(3);
    for (const classes of links) {
      expect(classes).not.toContain('font-mono');
      expect(classes).toContain('aria-[current=page]:underline');
      expect(classes).toContain('aria-[current=page]:decoration-accent');
      expect(classes).toContain('max-sm:min-h-11');
      expect(classes).toContain('max-sm:min-w-11');
      expect(classes).toContain('pointer-coarse:min-h-11');
      expect(classes).toContain('pointer-coarse:min-w-11');
    }
  });
});

describe('GitHub のアイコン (`Header.astro` の描画)', () => {
  it('OS の配色の設定に関係なく、白で塗る。', async () => {
    const renderers = await loadRenderers([getContainerRenderer()]);
    const container = await AstroContainer.create({ renderers });
    const html = await container.renderToString(Header);
    const link =
      /<a\b[^>]*aria-label="GitHub Repository"[^>]*>([\s\S]*?)<\/a>/.exec(
        html,
      )?.[1];
    const classes = /<svg\b[^>]*class="([^"]*)"/.exec(link ?? '')?.[1];
    expect(classes?.split(' ')).toContain('fill-white');
    // `fill-black` は暗い地で見えず、`dark:` の指定は OS の配色で色が変わる。
    expect(classes).not.toContain('fill-black');
    expect(classes).not.toContain('dark:');
  });
});
