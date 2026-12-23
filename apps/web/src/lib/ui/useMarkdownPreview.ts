import { useEffect, useRef, useState, type RefObject } from 'react';
import { renderMarkdown } from '../markdown';
import { loadPele, renderAllMermaidBlocks } from '../mermaid';
import { renderAllMathBlocks } from '../math';

/** 本文の変化をまとめる時間 (ミリ秒)。 */
const PREVIEW_DEBOUNCE_MS = 150;

/** プレビューの本文の要素の、見た目のクラス。編集画面と同時編集で共有する。 */
export const PREVIEW_ARTICLE_CLASS =
  'prose max-w-none text-neutral-200 prose-invert prose-headings:font-bold prose-headings:tracking-tight prose-headings:text-neutral-100 prose-a:text-blue-400 prose-a:no-underline hover:prose-a:underline prose-code:rounded prose-code:bg-neutral-800 prose-code:px-1.5 prose-code:py-0.5 prose-code:font-mono prose-code:text-sm prose-code:text-neutral-200 prose-pre:border prose-pre:border-neutral-800 prose-pre:bg-neutral-950/80 prose-table:overflow-x-auto prose-img:rounded-lg [&>h1[data-title-heading]]:hidden';

/** `useMarkdownPreview` の設定。 */
export interface MarkdownPreviewOptions {
  /** プレビューする Markdown の本文。 */
  markdown: string;
  /** 添付の配信元の API のベース URL。 */
  apiBaseUrl: string | undefined;
  /** プレビューの上に出すタイトル。一致する先頭の H1 は隠す。 */
  documentTitle?: string;
  /**
   * プレビューが画面に出ているか。偽の間は、変換も図と数式の描画もしない。
   * 見えない要素では図の寸法が測れないため、真になったときに描画し直す。
   * 既定は `true`。
   */
  enabled?: boolean;
}

/** `useMarkdownPreview` の戻り値。 */
export interface MarkdownPreview {
  /** 変換した HTML。まだ変換していなければ空。変換に失敗した場合は、直前の結果。 */
  html: string;
  /** 直近の変換に失敗したか。 */
  failed: boolean;
  /** 図と数式を描画する範囲の要素に付ける `ref`。 */
  containerRef: RefObject<HTMLDivElement | null>;
}

/**
 * Markdown のプレビューを作る。
 *
 * 本文の変化を 150 ミリ秒まとめてから HTML にし、表示の後に図 (Mermaid) と数式を描画する。
 * 表示し直した直後の変換は、まとめずに始める。
 *
 * @param options - 本文、添付の配信元、タイトル、表示の有無。
 * @returns 変換した HTML と、描画する範囲の `ref`。
 */
export function useMarkdownPreview({
  markdown,
  apiBaseUrl,
  documentTitle,
  enabled = true,
}: MarkdownPreviewOptions): MarkdownPreview {
  const [html, setHtml] = useState('');
  const [failed, setFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  /** 表示していなかったか。表示し直すときは、古い内容を早く置き換えるため、待たずに変換する。 */
  const wasHiddenRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      wasHiddenRef.current = true;
      return;
    }
    let cancelled = false;
    const delayMs = wasHiddenRef.current ? 0 : PREVIEW_DEBOUNCE_MS;
    const timer = setTimeout(async () => {
      wasHiddenRef.current = false;
      try {
        const rendered = await renderMarkdown(markdown, {
          assetBaseUrl: apiBaseUrl,
          documentTitle,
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
    }, delayMs);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [markdown, apiBaseUrl, documentTitle, enabled]);

  useEffect(() => {
    if (enabled) void loadPele();
  }, [enabled]);

  useEffect(() => {
    if (enabled && containerRef.current) {
      void renderAllMermaidBlocks(containerRef.current);
      void renderAllMathBlocks(containerRef.current);
    }
  }, [html, enabled]);

  return { html, failed, containerRef };
}
