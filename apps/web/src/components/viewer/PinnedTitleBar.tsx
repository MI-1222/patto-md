/**
 * 閲覧ページで、題名が画面の外へ出た後に、ヘッダーの下へ題名を固定するバー。
 *
 * @module
 */
import { useEffect, useState } from 'react';
import { DOCUMENT_TITLE_ID } from '../../lib/ui/elementIds';
import { VIEWER_WIDTH_CLASS } from '../../lib/viewer/viewerLayout';
import { OutlineMenu } from './OutlineMenu';

/** ヘッダーを測れない場合に使う高さ (px)。文字サイズが既定の場合の、中身の 56px と下の線の 1px。 */
const DEFAULT_HEADER_HEIGHT_PX = 57;

/** `PinnedTitleBar` の `props`。 */
export interface PinnedTitleBarProps {
  /** 文書の題名。 */
  title: string;
}

/**
 * 読んでいる途中で何の文書かを確かめられるよう、題名を小さい文字で固定する。
 * 幅の狭い画面では、右端に目次のボタンを置く。
 *
 * 題名の文字は見出しと重複するため、読み上げの対象にしない。
 * バーの要素は常に置き、`data-pinned-title` を持つ画面では、移動先の上の余白を CSS で広げる。
 */
export function PinnedTitleBar({ title }: PinnedTitleBarProps) {
  const [isPinned, setIsPinned] = useState(false);

  useEffect(() => {
    const heading = document.getElementById(DOCUMENT_TITLE_ID);
    if (!heading) return;
    // ヘッダーの高さは rem で決まり、ブラウザの文字サイズの設定で変わるため、描画した高さを測る。
    const header = document.querySelector('[data-site-header]');
    const headerHeight =
      header?.getBoundingClientRect().height || DEFAULT_HEADER_HEIGHT_PX;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (!entry) return;
        // 画面の下に外れている場合は除き、ヘッダーの裏より上へ出た場合だけ固定する。
        setIsPinned(
          !entry.isIntersecting && entry.boundingClientRect.top < headerHeight,
        );
      },
      { rootMargin: `-${headerHeight}px 0px 0px 0px` },
    );
    observer.observe(heading);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      data-pinned-title=""
      hidden={!isPinned}
      className="fixed inset-x-0 top-[calc(3.5rem+1px)] z-30 h-10 border-b border-line bg-canvas print:hidden"
    >
      <div
        className={`mx-auto flex h-full ${VIEWER_WIDTH_CLASS} items-center gap-2 px-4 sm:px-6`}
      >
        <p
          aria-hidden="true"
          className="line-clamp-2 min-w-0 text-xs leading-4 font-bold wrap-anywhere text-heading"
        >
          {title}
        </p>
        {/* 出ている間だけ置き、隠れるときに一覧も閉じる。押せる高さは、疑似要素で 44px に広げる。 */}
        {isPinned && (
          <OutlineMenu buttonClassName="relative h-8 after:absolute after:inset-x-0 after:-top-1.25 after:-bottom-2.5" />
        )}
      </div>
    </div>
  );
}
