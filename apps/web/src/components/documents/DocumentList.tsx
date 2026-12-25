import type { FC, ReactNode } from 'react';

/** `DocumentList` の `props` 定義。 */
export interface DocumentListProps {
  /** 一覧の行。`DocumentRow` を並べる。 */
  children: ReactNode;
}

/** 文書の一覧の外枠。行を並べるリストを持つ。列の見出しは出さない。 */
export const DocumentList: FC<DocumentListProps> = ({ children }) => (
  <ul className="border-t border-line">{children}</ul>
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
  <div aria-hidden="true" className="border-t border-line">
    {Array.from({ length: rows }).map((_, index) => (
      <div
        key={index}
        className="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] gap-2 border-b border-line px-1 py-3 max-sm:grid-cols-[2.75rem_minmax(0,1fr)_auto] sm:px-3 pointer-coarse:grid-cols-[2.75rem_minmax(0,1fr)_auto]"
      >
        <div className="size-4 justify-self-center rounded bg-surface-strong motion-safe:animate-pulse" />
        <div className="h-4 w-3/5 rounded bg-surface-strong motion-safe:animate-pulse" />
        <div className="size-7 rounded-lg bg-surface motion-safe:animate-pulse" />
        <div className="col-start-2 h-3 w-2/5 rounded bg-surface motion-safe:animate-pulse" />
      </div>
    ))}
  </div>
);
