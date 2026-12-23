/**
 * 編集画面の添付の一覧。
 *
 * @module
 */

import { TrashIcon } from '../svg';

/** 一覧の 1 件。 */
export interface AttachmentListItem {
  /** 一覧の中で一意なキー。 */
  key: string;
  /** ファイル名。 */
  fileName: string;
  /** ファイルサイズ (バイト)。 */
  fileSize: number;
  /** 本文の末尾へ、画像の記法を足す。 */
  onInsert: () => void;
  /** 一覧から外す。 */
  onRemove: () => void;
}

/** `AttachmentList` の `props`。 */
export interface AttachmentListProps {
  /** 見出し。後ろに件数を添える。 */
  heading: string;
  /** 一覧の項目。 */
  items: AttachmentListItem[];
  /** 挿入と削除を受け付けないか。 */
  disabled: boolean;
}

/**
 * 添付を、挿入と削除の操作を添えて並べる。項目が無ければ、何も表示しない。
 *
 * @param props - 見出し、項目、操作の可否。
 */
export function AttachmentList({
  heading,
  items,
  disabled,
}: AttachmentListProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/40 p-4">
      <h4 className="text-xs font-semibold tracking-wider text-neutral-400 uppercase">
        {heading} ({items.length})
      </h4>
      <ul className="space-y-2">
        {items.map((item) => (
          <li
            key={item.key}
            className="flex items-center justify-between rounded-lg border border-neutral-800/80 bg-neutral-950/60 px-3 py-2 text-xs"
          >
            <div className="flex items-center gap-2 truncate">
              <span className="truncate font-mono text-neutral-200">
                {item.fileName}
              </span>
              <span className="shrink-0 text-neutral-500">
                ({(item.fileSize / 1024).toFixed(1)} KB)
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={item.onInsert}
                disabled={disabled}
                className="rounded bg-neutral-800 px-2 py-1 text-neutral-300 transition-colors hover:bg-neutral-700 disabled:opacity-50"
              >
                末尾に挿入
              </button>
              <button
                type="button"
                onClick={item.onRemove}
                disabled={disabled}
                className="p-1 text-neutral-500 transition-colors hover:text-rose-400 disabled:opacity-50"
                aria-label="削除"
              >
                <TrashIcon className="size-4" />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
