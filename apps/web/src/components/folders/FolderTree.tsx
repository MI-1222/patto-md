import {
  useEffect,
  useRef,
  useState,
  type FC,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import {
  resolveTreeKey,
  type TreeFolder,
  type TreeRow,
} from '../../lib/folders/folderTree';
import {
  ChevronRightIcon,
  DocumentIcon,
  FolderIcon,
  FolderOpenIcon,
} from '../svg/ActionIcons';

/** フォルダの階層ツリーの `props` 定義。 */
export interface FolderTreeProps {
  /** 表示する行。`flattenTree` の結果を渡す。 */
  rows: TreeRow[];
  /** 選んでいるフォルダの ID。 */
  selectedFolderId: string;
  /** フォルダの矢印を押したときに、開閉を切り替える。 */
  onToggleFolder: (folderId: string) => void;
  /** フォルダの行を選んだときに呼ぶ。閉じていれば、開いて読み込むのは呼び出し側が行う。 */
  onSelectFolder: (folderId: string) => void;
  /** 文書の行を選んだときに呼ぶ。選んだ文書のページへ、すぐに移る。 */
  onOpenDocument: (document: DocumentListItem) => void;
  /** 「さらに読み込む」を押したときに呼ぶ。 */
  onLoadMore: (folderId: string) => void;
  /** 読み込みに失敗したフォルダで、「もう一度読み込む」を押したときに呼ぶ。 */
  onRetry: (folderId: string) => void;
}

/** 1 段ごとの字下げの幅(px)。 */
const INDENT_PX = 14;

/** 行の左の余白(px)。 */
const BASE_PADDING_PX = 8;

/**
 * フォルダ行へカーソルを重ねたときの説明を作る。
 *
 * 説明文と、文書と子フォルダの数、投稿の受付の状態を、フォルダの行だけに出す。
 *
 * @param folder - フォルダの情報。
 * @returns ブラウザの `title` に出す文字列。
 */
export function describeFolderHover(folder: TreeFolder): string {
  const lines = [folder.title];
  if (folder.description) {
    lines.push(folder.description);
  }
  const counts: string[] = [];
  if (folder.documentCount !== null) {
    counts.push(`文書 ${folder.documentCount} 件`);
  }
  if (folder.childCount > 0) {
    counts.push(`子フォルダ ${folder.childCount} 件`);
  }
  if (counts.length > 0) {
    lines.push(counts.join(' ・ '));
  }
  if (folder.acceptSubmissions) {
    lines.push('投稿受付中');
  }
  return lines.join('\n');
}

/**
 * フォルダと文書を 1 本に並べる、エクスプローラーの形の階層ツリー。
 *
 * 矢印キー(上下で移動、右で開く、左で閉じる)、Home、End、Enter で操作できる。
 * 高さを制限し、中でスクロールする。行の追加や削除でも、スクロールの位置は保たれる。
 */
export const FolderTree: FC<FolderTreeProps> = ({
  rows,
  selectedFolderId,
  onToggleFolder,
  onSelectFolder,
  onOpenDocument,
  onLoadMore,
  onRetry,
}) => {
  /** `tabIndex` を持つ(キーボードで入る)行のキー。 */
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  /** 次の描画の後に、フォーカスを移す行のキー。 */
  const pendingFocusRef = useRef<string | null>(null);

  /** フォーカスの対象になる(フォルダと文書の)行のキー。 */
  const itemKeys = rows
    .filter((row) => row.type === 'folder' || row.type === 'document')
    .map((row) => row.key);
  /** 行が消えていたら、先頭の行へ戻す。 */
  const activeKey =
    focusKey !== null && itemKeys.includes(focusKey)
      ? focusKey
      : (itemKeys[0] ?? null);

  useEffect(() => {
    const key = pendingFocusRef.current;
    if (key === null) return;
    pendingFocusRef.current = null;
    const element = containerRef.current?.querySelector<HTMLElement>(
      `[data-tree-key="${CSS.escape(key)}"]`,
    );
    element?.focus();
    element?.scrollIntoView?.({ block: 'nearest' });
  });

  /** 行を選ぶ。 */
  const activate = (row: TreeRow) => {
    if (row.type === 'folder') {
      onSelectFolder(row.folderId);
    } else if (row.type === 'document') {
      onOpenDocument(row.document);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-tree-key]',
    );
    if (!target || target !== event.target) return;
    const currentKey = target.dataset.treeKey ?? '';
    const action = resolveTreeKey(rows, currentKey, event.key);
    if (action.type === 'none') return;
    event.preventDefault();
    if (action.type === 'focus') {
      if (action.key === currentKey) return;
      pendingFocusRef.current = action.key;
      setFocusKey(action.key);
    } else if (action.type === 'toggle') {
      onToggleFolder(action.folderId);
    } else {
      const row = rows.find((candidate) => candidate.key === action.key);
      if (row) activate(row);
    }
  };

  /** 行そのものにフォーカスが移ったら、`tabIndex` の対象を合わせる。 */
  const handleRowFocus = (event: FocusEvent<HTMLElement>, key: string) => {
    if (event.target === event.currentTarget) setFocusKey(key);
  };

  const handleRowClick = (event: MouseEvent, row: TreeRow) => {
    event.stopPropagation();
    setFocusKey(row.key);
    activate(row);
  };

  return (
    <div
      ref={containerRef}
      role="tree"
      aria-label="フォルダの階層"
      onKeyDown={handleKeyDown}
      className="max-h-80 overflow-y-auto overscroll-contain rounded-lg border border-neutral-800 bg-neutral-950/40 py-1 text-xs"
    >
      {rows.map((row) => {
        const paddingLeft = BASE_PADDING_PX + row.depth * INDENT_PX;

        if (row.type === 'folder') {
          const selected = row.folderId === selectedFolderId;
          return (
            <div
              key={row.key}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-expanded={row.expanded}
              aria-selected={selected}
              tabIndex={row.key === activeKey ? 0 : -1}
              data-tree-key={row.key}
              onFocus={(event) => handleRowFocus(event, row.key)}
              title={describeFolderHover(row.folder)}
              onClick={(event) => handleRowClick(event, row)}
              style={{ paddingLeft }}
              className={`flex cursor-pointer items-center gap-1.5 py-1 pr-2 outline-none focus-visible:ring-1 focus-visible:ring-blue-500 ${
                selected
                  ? 'bg-blue-500/10 text-blue-300'
                  : 'text-neutral-200 hover:bg-neutral-800/60'
              }`}
            >
              <button
                type="button"
                tabIndex={-1}
                aria-label={
                  row.expanded
                    ? `${row.folder.title} を閉じる`
                    : `${row.folder.title} を開く`
                }
                onClick={(event) => {
                  event.stopPropagation();
                  setFocusKey(row.key);
                  event.currentTarget
                    .closest<HTMLElement>('[data-tree-key]')
                    ?.focus();
                  onToggleFolder(row.folderId);
                }}
                className="inline-flex size-4 shrink-0 items-center justify-center text-neutral-400 hover:text-neutral-100"
              >
                <ChevronRightIcon
                  className={`size-3 transition-transform ${
                    row.expanded ? 'rotate-90' : ''
                  }`}
                />
              </button>
              {row.expanded ? (
                <FolderOpenIcon className="size-4 shrink-0 text-neutral-400" />
              ) : (
                <FolderIcon className="size-4 shrink-0 text-neutral-400" />
              )}
              <span className="truncate">{row.folder.title}</span>
              {row.loading && (
                <span
                  aria-label="読み込み中"
                  className="ml-auto size-3 shrink-0 animate-spin rounded-full border-2 border-neutral-500 border-t-transparent"
                />
              )}
            </div>
          );
        }

        if (row.type === 'document') {
          return (
            <div
              key={row.key}
              role="treeitem"
              aria-level={row.depth + 1}
              aria-selected={false}
              tabIndex={row.key === activeKey ? 0 : -1}
              data-tree-key={row.key}
              onFocus={(event) => handleRowFocus(event, row.key)}
              title={
                row.document.description
                  ? `${row.document.title}\n${row.document.description}`
                  : row.document.title
              }
              onClick={(event) => handleRowClick(event, row)}
              style={{ paddingLeft: paddingLeft + 20 }}
              className="flex cursor-pointer items-center gap-1.5 py-1 pr-2 text-neutral-300 outline-none hover:bg-neutral-800/60 focus-visible:ring-1 focus-visible:ring-blue-500"
            >
              <DocumentIcon className="size-4 shrink-0 text-neutral-500" />
              <span className="truncate">{row.document.title}</span>
            </div>
          );
        }

        if (row.type === 'more') {
          return (
            <div
              key={row.key}
              style={{ paddingLeft: paddingLeft + 20 }}
              className="py-1 pr-2"
            >
              {row.errorMessage && (
                <p role="alert" className="mb-1 text-red-300">
                  {row.errorMessage}
                </p>
              )}
              <button
                type="button"
                disabled={row.loading}
                onClick={() => onLoadMore(row.folderId)}
                className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-300 hover:bg-neutral-800 disabled:cursor-wait disabled:opacity-50"
              >
                {row.loading
                  ? '読み込み中...'
                  : row.errorMessage
                    ? 'もう一度読み込む'
                    : 'さらに読み込む'}
              </button>
            </div>
          );
        }

        return (
          <div
            key={row.key}
            style={{ paddingLeft: paddingLeft + 20 }}
            className="py-1 pr-2 text-neutral-500"
          >
            {row.note === 'loading' && (
              <span role="status">読み込み中です。</span>
            )}
            {row.note === 'empty' && <span>空のフォルダです。</span>}
            {row.note === 'error' && (
              <span role="alert" className="text-red-300">
                {row.message ?? '読み込みに失敗しました。'}{' '}
                <button
                  type="button"
                  onClick={() => onRetry(row.folderId)}
                  className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-300 hover:bg-neutral-800"
                >
                  もう一度読み込む
                </button>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
};
