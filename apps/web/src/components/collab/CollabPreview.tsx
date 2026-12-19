/**
 * 同時編集の本文のプレビュー。
 *
 * 本文の変化を 150 ミリ秒まとめてから、Markdown を HTML にして表示する。
 * 図 (Mermaid) と数式は、表示の後に描画する。見た目は、編集画面のプレビューと同じ。
 */

import { useEffect, useRef, useState } from 'react';
import { renderMarkdown } from '../../lib/markdown';
import { loadPele, renderAllMermaidBlocks } from '../../lib/mermaid';
import { renderAllMathBlocks } from '../../lib/math';

/** 本文の変化をまとめる時間 (ミリ秒)。 */
const PREVIEW_DEBOUNCE_MS = 150;

/** `CollabPreview` の `props`。 */
export interface CollabPreviewProps {
  /** プレビューする Markdown の本文。 */
  markdown: string;
  /** 添付の配信元の API のベース URL。 */
  apiBaseUrl: string;
}

/**
 * プレビュー。
 *
 * @param props - 本文と、添付の配信元。
 */
export function CollabPreview({ markdown, apiBaseUrl }: CollabPreviewProps) {
  const [html, setHtml] = useState('');
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const rendered = await renderMarkdown(markdown, {
          assetBaseUrl: apiBaseUrl,
        });
        if (!cancelled) {
          setHtml(rendered.html);
          setFailed(false);
        }
      } catch (error) {
        console.error('プレビュー生成エラー:', error);
        if (!cancelled) {
          setFailed(true);
        }
      }
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [markdown, apiBaseUrl]);

  useEffect(() => {
    void loadPele();
  }, []);

  useEffect(() => {
    if (containerRef.current) {
      void renderAllMermaidBlocks(containerRef.current);
      void renderAllMathBlocks(containerRef.current);
    }
  }, [html]);

  return (
    <div className="min-h-64 rounded-xl border border-neutral-800 bg-neutral-900/40 p-6 md:max-h-130 md:overflow-y-auto">
      {failed && (
        <p role="alert" className="mb-3 text-sm text-red-400">
          プレビューの生成に失敗しました。本文は、そのまま残っています。
        </p>
      )}
      <div
        ref={containerRef}
        className="prose max-w-none text-neutral-200 prose-invert prose-headings:font-bold prose-headings:tracking-tight prose-headings:text-neutral-100 prose-a:text-blue-400 prose-a:no-underline hover:prose-a:underline prose-code:rounded prose-code:bg-neutral-800 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-mono prose-code:text-sm prose-code:text-neutral-200 prose-pre:border prose-pre:border-neutral-800 prose-pre:bg-neutral-950/80 prose-table:overflow-x-auto prose-img:rounded-lg [&>h1:first-child]:hidden"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
