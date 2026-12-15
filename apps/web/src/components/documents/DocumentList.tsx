import type { FC, ReactNode } from 'react';

/**
 * 一覧の列の定義。題名、タグ (広い画面だけ)、期限、作成、操作の順に並べる。
 *
 * 題名の列には最小の幅 (12rem) を持たせる。`minmax(0,1fr)` のままでは、ほかの列が先に幅を取り、題名が消える。
 * タグの列は、題名を押しつぶさないよう上限を 10rem に抑える。
 * 各行 (`DocumentRow`) は subgrid でこの列を引き継ぐ。行ごとに期限などの幅が違っても、列の位置がそろう。
 * 狭い画面では列を使わず、行の中で折り返す。
 */
const LIST_GRID_CLASS =
  'md:grid md:grid-cols-[minmax(12rem,1fr)_auto_auto_auto] lg:grid-cols-[minmax(12rem,1fr)_minmax(0,10rem)_auto_auto_auto]';

/** 列の見出しのセルに共通のクラス。 */
const HEADER_CELL_CLASS = 'py-2 font-medium';

/** `DocumentList` の `props` 定義。 */
export interface DocumentListProps {
  /** 一覧の行。`DocumentRow` を並べる。 */
  children: ReactNode;
}

/**
 * 文書の一覧の外枠。列の見出しと、行を並べるリストを持つ。
 *
 * 見出しは広い画面だけに出す。見出しは見た目のための行で、各行の要素が意味を持つため、支援技術には読ませない。
 */
export const DocumentList: FC<DocumentListProps> = ({ children }) => (
  <div className={`border-t border-neutral-800 ${LIST_GRID_CLASS}`}>
    <div
      aria-hidden="true"
      className="hidden border-b border-neutral-800 px-3 text-left text-xs text-neutral-500 md:col-span-full md:grid md:grid-cols-subgrid md:gap-x-4"
    >
      <span className={HEADER_CELL_CLASS}>タイトル</span>
      <span className={`hidden lg:block ${HEADER_CELL_CLASS}`}>タグ</span>
      <span className={HEADER_CELL_CLASS}>期限</span>
      <span className={HEADER_CELL_CLASS}>作成</span>
      <span className={`text-right ${HEADER_CELL_CLASS}`}>操作</span>
    </div>
    <ul className="md:col-span-full md:grid md:grid-cols-subgrid">
      {children}
    </ul>
  </div>
);

/** `DocumentListSkeleton` の `props` 定義。 */
export interface DocumentListSkeletonProps {
  /** 出す行の数。 */
  rows?: number;
}

/**
 * 一覧の読み込み中に出す、行の形の骨組み。
 */
export const DocumentListSkeleton: FC<DocumentListSkeletonProps> = ({
  rows = 6,
}) => (
  <div aria-hidden="true" className="border-t border-neutral-800">
    {Array.from({ length: rows }).map((_, index) => (
      <div
        key={index}
        className="flex items-center gap-4 border-b border-neutral-800/80 px-3 py-3"
      >
        <div className="size-4 shrink-0 animate-pulse rounded bg-neutral-800" />
        <div className="h-4 flex-1 animate-pulse rounded bg-neutral-800" />
        <div className="hidden h-4 w-24 animate-pulse rounded bg-neutral-800/60 lg:block" />
        <div className="h-5 w-16 animate-pulse rounded-md bg-neutral-800/60" />
        <div className="hidden h-3 w-12 animate-pulse rounded bg-neutral-800/50 sm:block" />
        <div className="size-7 animate-pulse rounded-lg bg-neutral-800/50" />
      </div>
    ))}
  </div>
);
