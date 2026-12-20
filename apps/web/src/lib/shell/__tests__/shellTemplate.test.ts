import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { OgpMetadata } from '../../ogp';
import { buildShellHtml, escapeHtmlText, SHELL_TOKENS } from '../shellTemplate';

/** 目印を持つ、殻の代わりの HTML。 */
const TEMPLATE = [
  '<html><head>',
  '<meta name="robots" content="noindex, nofollow">',
  `<link rel="canonical" href="${SHELL_TOKENS.canonicalUrl}">`,
  `<title>${SHELL_TOKENS.title}</title>`,
  `<meta name="description" content="${SHELL_TOKENS.description}">`,
  `<meta property="og:title" content="${SHELL_TOKENS.title}">`,
  `<meta property="og:image" content="${SHELL_TOKENS.imageUrl}">`,
  `<meta property="article:published_time" content="${SHELL_TOKENS.publishedTime}">`,
  `<meta property="article:modified_time" content="${SHELL_TOKENS.modifiedTime}">`,
  `<meta name="twitter:card" content="${SHELL_TOKENS.cardType}">`,
  '</head><body></body></html>',
].join('');

/** 公開の文書の OGP。 */
function createOgp(overrides: Partial<OgpMetadata> = {}): OgpMetadata {
  return {
    title: '題名 - patto-md',
    description: '説明',
    imageUrl: 'https://api.example.com/api/assets/exp-7d/doc/og.png',
    cardType: 'summary_large_image',
    noindex: false,
    canonicalUrl: 'https://example.com/p/abc123def456',
    ogType: 'article',
    publishedTime: '2026-12-17T00:00:00.000Z',
    modifiedTime: '2026-12-18T00:00:00.000Z',
    ...overrides,
  };
}

describe('殻へのメタタグの差し込み', () => {
  it('すべての目印を、文書の値で置き換える。', () => {
    const html = buildShellHtml(TEMPLATE, createOgp());

    expect(html).not.toContain('__PATTO_SHELL');
    expect(html).not.toContain('patto-shell.invalid');
    expect(html).toContain('<title>題名 - patto-md</title>');
    expect(html).toContain(
      '<meta property="og:title" content="題名 - patto-md">',
    );
    expect(html).toContain(
      '<meta property="og:image" content="https://api.example.com/api/assets/exp-7d/doc/og.png">',
    );
    expect(html).toContain(
      '<link rel="canonical" href="https://example.com/p/abc123def456">',
    );
    expect(html).toContain('content="summary_large_image"');
    expect(html).toContain('content="2026-12-17T00:00:00.000Z"');
    expect(html).toContain('content="2026-12-18T00:00:00.000Z"');
  });

  it('文書の値に含まれる HTML と引用符は、エスケープして、属性やタグを壊さない。', () => {
    const html = buildShellHtml(
      TEMPLATE,
      createOgp({ title: '"><script>alert(1)</script>', description: "a'&b" }),
    );

    expect(html).not.toContain('<script>');
    expect(html).toContain(
      '<title>&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>',
    );
    expect(html).toContain('content="a&#39;&amp;b"');
  });

  it('置換の特殊なパターン (`$&` など) を、そのまま文字として扱う。', () => {
    const html = buildShellHtml(TEMPLATE, createOgp({ title: "$& $' $1" }));

    expect(html).toContain('<title>$&amp; $&#39; $1</title>');
  });

  it('巡回してよい文書は、殻が持つ `noindex` のタグを取り除く。', () => {
    const html = buildShellHtml(TEMPLATE, createOgp({ noindex: false }));

    expect(html).not.toContain('name="robots"');
  });

  it('巡回を拒む文書は、`noindex` のタグを残す。', () => {
    const html = buildShellHtml(TEMPLATE, createOgp({ noindex: true }));

    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
  });

  it('公開と更新の日時が無い場合は、その `article:*` のタグごと取り除く。', () => {
    const html = buildShellHtml(
      TEMPLATE,
      createOgp({ publishedTime: undefined, modifiedTime: undefined }),
    );

    expect(html).not.toContain('article:published_time');
    expect(html).not.toContain('article:modified_time');
  });

  it('日時の片方だけが無い場合は、その片方のタグだけを取り除く。', () => {
    const html = buildShellHtml(
      TEMPLATE,
      createOgp({ publishedTime: undefined }),
    );

    expect(html).not.toContain('article:published_time');
    expect(html).toContain('article:modified_time');
  });

  it('API のベース URL を指定した場合だけ、接続先を上書きするスクリプトを `</head>` の前に入れる。', () => {
    const without = buildShellHtml(TEMPLATE, createOgp());
    const withApi = buildShellHtml(TEMPLATE, createOgp(), {
      apiBaseUrl: 'https://api.example.com',
    });

    expect(without).not.toContain('__PATTO_API_URL__');
    expect(withApi).toContain(
      '<script>window.__PATTO_API_URL__="https://api.example.com";</script></head>',
    );
  });

  it('API のベース URL に `<` が含まれても、スクリプトを閉じさせない。', () => {
    const html = buildShellHtml(TEMPLATE, createOgp(), {
      apiBaseUrl: 'https://a.example.com/</script><b>',
    });

    expect(html).not.toContain('</script><b>');
    expect(html).toContain('\\u003c/script>');
  });
});

describe('HTML のエスケープ', () => {
  it('`&`、`<`、`>`、引用符を、実体参照へ置き換える。', () => {
    expect(escapeHtmlText(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });
});

describe('殻の元のファイルとの契約', () => {
  /** 作業ディレクトリ (`apps/web`) からの、ファイルの内容。 */
  const readSource = (path: string) =>
    readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');

  it('殻のページは、すべての目印を `BaseLayout` の指定に使う。', () => {
    const page = readSource('src/pages/viewer-shell.astro');

    for (const key of [
      'title',
      'description',
      'imageUrl',
      'canonicalUrl',
      'cardType',
      'publishedTime',
      'modifiedTime',
    ] as const) {
      expect(page, key).toContain(`SHELL_TOKENS.${key}`);
    }
  });

  it('`BaseLayout` が、取り除く対象の `noindex` のタグを、同じ形で出す。', () => {
    const layout = readSource('src/layouts/BaseLayout.astro');

    expect(layout).toContain(
      '<meta name="robots" content="noindex, nofollow" />',
    );
    expect(layout).toContain('property="article:published_time"');
    expect(layout).toContain('property="article:modified_time"');
  });
});
