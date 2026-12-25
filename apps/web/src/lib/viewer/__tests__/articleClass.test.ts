import { describe, expect, it } from 'vitest';
import { VIEWER_ARTICLE_CLASS } from '../articleClass';
import { PREVIEW_ARTICLE_CLASS } from '../../ui/useMarkdownPreview';

describe('本文の `<article>` のクラス', () => {
  it.each([
    ['閲覧', VIEWER_ARTICLE_CLASS],
    ['プレビュー', PREVIEW_ARTICLE_CLASS],
  ])('%sの本文のリンクは、常に下線を付ける。', (_name, articleClass) => {
    const linkClasses = articleClass
      .split(' ')
      .filter((name) => /(?:^|:)prose-a:.*underline/.test(name));

    expect(linkClasses).toEqual(['prose-a:underline']);
  });

  it('閲覧ページの本文にだけ、`global.css` の規則の目印を付ける。', () => {
    expect(VIEWER_ARTICLE_CLASS.split(' ')).toContain('viewer-article');
    expect(PREVIEW_ARTICLE_CLASS.split(' ')).not.toContain('viewer-article');
  });

  it.each([
    ['閲覧', VIEWER_ARTICLE_CLASS],
    ['プレビュー', PREVIEW_ARTICLE_CLASS],
  ])(
    '%sの本文に、見出しと引用の組版の目印を付ける。',
    (_name, articleClass) => {
      expect(articleClass.split(' ')).toContain('markdown-typography');
    },
  );
});
