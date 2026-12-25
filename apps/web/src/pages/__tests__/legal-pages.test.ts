import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { loadRenderers } from 'astro:container';
import { getContainerRenderer } from '@astrojs/react';
import { CONTACT_FORM_URL } from '../../components/common/contact';
import PrivacyPage from '../privacy.astro';
import TermsPage from '../terms.astro';

/** ページを描画し、HTML の文字列を返す。 */
async function renderPage(
  page: typeof TermsPage,
  pathname: string,
): Promise<string> {
  const renderers = await loadRenderers([getContainerRenderer()]);
  const container = await AstroContainer.create({ renderers });
  return container.renderToString(page, {
    request: new Request(`https://web.example.test${pathname}`),
  });
}

describe('利用規約と情報の取り扱いのページ', () => {
  it('利用規約の見出しの表示に成功。', async () => {
    const html = await renderPage(TermsPage, '/terms');

    expect(html).toMatch(/<h1\b[^>]*>\s*利用規約\s*<\/h1>/);
  });

  it('情報の取り扱いから問い合わせフォームへのリンクの表示に成功。', async () => {
    const html = await renderPage(PrivacyPage, '/privacy');

    expect(html).toMatch(/<h1\b[^>]*>\s*情報の取り扱い\s*<\/h1>/);
    expect(html).toContain(`href="${CONTACT_FORM_URL}"`);
  });

  it('フッターから両方のページへのリンクの表示に成功。', async () => {
    const html = await renderPage(TermsPage, '/terms');
    const footer = /<footer\b[\s\S]*<\/footer>/.exec(html)?.[0] ?? '';

    expect(footer).toContain('href="/terms"');
    expect(footer).toContain('href="/privacy"');
    expect(footer).toContain(`href="${CONTACT_FORM_URL}"`);
  });
});
