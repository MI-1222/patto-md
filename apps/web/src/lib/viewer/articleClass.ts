/**
 * 閲覧ページの本文 (`<article>`) に付ける、Tailwind CSS のクラス。
 * サーバーで描画する画面と、ブラウザで描画する画面で、同じ見た目にするために共有する。
 */
export const VIEWER_ARTICLE_CLASS =
  'prose prose-invert max-w-none pl-3.5 sm:pl-6 text-neutral-200 [&>h1[data-title-heading]]:hidden prose-headings:font-bold prose-headings:tracking-tight prose-headings:text-neutral-100 prose-a:text-blue-400 prose-a:no-underline hover:prose-a:underline prose-code:rounded prose-code:bg-neutral-800 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-mono prose-code:text-sm prose-code:text-neutral-200 prose-pre:border prose-pre:border-neutral-800 prose-pre:bg-neutral-950/80 prose-img:rounded-lg prose-table:overflow-x-auto';
