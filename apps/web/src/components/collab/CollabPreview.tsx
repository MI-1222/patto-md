/**
 * 同時編集の本文のプレビュー。
 *
 * 本文の変化を 150 ミリ秒まとめてから、Markdown を HTML にして表示する。
 * 図 (Mermaid) と数式は、表示の後に描画する。見た目は、編集画面のプレビューと同じ。
 *
 * @module
 */

import {
  PREVIEW_ARTICLE_CLASS,
  useMarkdownPreview,
} from '../../lib/ui/useMarkdownPreview';

/** `CollabPreview` の `props`。 */
export interface CollabPreviewProps {
  /** プレビューする Markdown の本文。 */
  markdown: string;
  /** 添付の配信元の API のベース URL。 */
  apiBaseUrl: string;
  /** 文書のタイトル。一致する先頭の H1 は、閲覧画面と同じく隠す。 */
  documentTitle: string;
}

/**
 * プレビュー。
 *
 * @param props - 本文、添付の配信元、タイトル。
 */
export function CollabPreview({
  markdown,
  apiBaseUrl,
  documentTitle,
}: CollabPreviewProps) {
  const { html, failed, containerRef } = useMarkdownPreview({
    markdown,
    apiBaseUrl,
    documentTitle,
  });

  return (
    // 2 列以上の画面では入力欄と同じ高さにして、中をスクロールする。
    <div
      role="region"
      aria-label="プレビューの本文"
      tabIndex={0}
      className="min-h-64 rounded-xl border border-neutral-800 bg-neutral-900/40 p-6 outline-focus focus-visible:outline-2 md:h-130 md:overflow-y-auto print:h-auto print:overflow-visible"
    >
      {failed && (
        <p role="alert" className="mb-3 text-sm text-red-400">
          プレビューの生成に失敗しました。本文は、そのまま残っています。
        </p>
      )}
      <div
        ref={containerRef}
        className={PREVIEW_ARTICLE_CLASS}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
