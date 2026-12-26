/**
 * 文書一覧のページ送り。
 *
 * @module
 */

import { compactButtonClass } from './classes';

/** `DocumentListPagination` の `props`。 */
export interface DocumentListPaginationProps {
  /** 表示中のページ番号。 */
  page: number;
  /** 次のページがあるか。 */
  hasNext: boolean;
  /** 指定のページへ移る。 */
  onChange: (page: number) => void;
}

/**
 * 表示中のページ番号と、前後のページへのボタンを示す。
 *
 * @param props - ページと、移動の通知。
 */
export function DocumentListPagination({
  page,
  hasNext,
  onChange,
}: DocumentListPaginationProps) {
  return (
    <div className="flex items-center justify-between border-t border-line pt-6">
      <div className="text-xs text-fg-muted">
        <span className="font-mono text-fg">{page}</span> ページ目
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          className={compactButtonClass('default')}
        >
          前へ
        </button>

        <button
          type="button"
          disabled={!hasNext}
          onClick={() => onChange(page + 1)}
          className={compactButtonClass('default')}
        >
          次へ
        </button>
      </div>
    </div>
  );
}
