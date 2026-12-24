/**
 * 閲覧ページの本文 (`<article>`) に付けるクラスと、プレビューと共有する組版の目印。
 * サーバーで描画する画面と、ブラウザで描画する画面で、同じ見た目にするために共有する。
 * `viewer-article` は、閲覧ページの本文だけに当てる規則 (`global.css`) の目印である。
 */
export const VIEWER_ARTICLE_CLASS =
  'viewer-article markdown-typography prose prose-invert max-w-none text-neutral-200 [&>h1[data-title-heading]]:hidden prose-headings:font-bold prose-headings:tracking-tight prose-headings:text-neutral-100 prose-a:text-blue-400 prose-a:underline prose-code:rounded prose-code:bg-neutral-800 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-mono prose-code:text-sm prose-code:text-neutral-200 prose-pre:border prose-pre:border-neutral-800 prose-pre:bg-neutral-950/80 prose-img:rounded-lg prose-table:overflow-x-auto';
