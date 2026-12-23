/**
 * 文書一覧のページ送り。
 *
 * @module
 */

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
    <div className="flex items-center justify-between border-t border-neutral-800 pt-6">
      <div className="text-xs text-neutral-400">
        <span className="font-mono text-neutral-200">{page}</span> ページ目
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onChange(page - 1)}
          className="rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-1.5 text-xs text-neutral-300 transition-colors hover:bg-neutral-800 disabled:opacity-40 disabled:hover:bg-neutral-900/60"
        >
          前へ
        </button>

        <button
          type="button"
          disabled={!hasNext}
          onClick={() => onChange(page + 1)}
          className="rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-1.5 text-xs text-neutral-300 transition-colors hover:bg-neutral-800 disabled:opacity-40 disabled:hover:bg-neutral-900/60"
        >
          次へ
        </button>
      </div>
    </div>
  );
}
