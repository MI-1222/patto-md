import { describe, expect, it } from 'vitest';
import { VIEWER_ARTICLE_CLASS } from '../../viewer/articleClass';
import { PREVIEW_ARTICLE_CLASS } from '../../ui/useMarkdownPreview';
import { renderMarkdown } from '../renderer';

/** 描画した HTML の先頭の H1 が、隠す対象の印を持つかを返す。 */
async function isTitleHeading(
  markdown: string,
  documentTitle: string,
): Promise<boolean> {
  const { html } = await renderMarkdown(markdown, { documentTitle });
  return /^<h1[^>]*\sdata-title-heading/.test(html);
}

describe('タイトルと重なる先頭の見出し', () => {
  it('タイトルと一致する先頭の H1 だけを隠すことに成功。', async () => {
    const markdown = '# 2026年度 第3四半期 報告書\n\n本文。';

    expect(await isTitleHeading(markdown, '2026年度 第3四半期 報告書')).toBe(
      true,
    );
    expect(await isTitleHeading(markdown, '報告')).toBe(false);
    for (const articleClass of [VIEWER_ARTICLE_CLASS, PREVIEW_ARTICLE_CLASS]) {
      expect(articleClass).toContain('[&>h1[data-title-heading]]:hidden');
      expect(articleClass).not.toContain('h1:first-child');
    }
  });

  it.each([
    ['書式を除いた文字列 (Web の公開)', '# **第3** `四半期`', '第3 四半期'],
    [
      '原文のままの文字列 (CLI の公開)',
      '# **第3** `四半期`',
      '**第3** `四半期`',
    ],
    ['下線の形の見出し', '第3四半期\n===', '第3四半期'],
  ])('%sのタイトルに一致することに成功。', async (_, markdown, title) => {
    expect(await isTitleHeading(markdown, title)).toBe(true);
  });

  it.each([
    ['画像を含む見出し', '# ![ロゴ](/a.png) 報告', '報告'],
    ['タイトルが上限で切れた見出し', '# 報告の続き', '報告'],
    ['先頭にない H1', '本文。\n\n# 報告', '報告'],
  ])('%sは残すことに成功。', async (_, markdown, title) => {
    const { html } = await renderMarkdown(markdown, { documentTitle: title });
    expect(html).not.toContain('data-title-heading');
  });
});
