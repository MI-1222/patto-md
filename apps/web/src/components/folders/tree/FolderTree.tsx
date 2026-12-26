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
} from '../../../lib/folders/folderTree';
import { describeFolderCounts } from '../../../lib/folders/folderView';
import { isFocusLost } from '../../../lib/ui/useFocusRequest';
import {
  ChevronRightIcon,
  DocumentIcon,
  FolderIcon,
  FolderOpenIcon,
} from '../../svg/ActionIcons';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';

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
  /** 読み込みに失敗したフォルダで、「再試行」を押したときに呼ぶ。 */
  onRetry: (folderId: string) => void;
}

/** 1 段ごとの字下げの幅(px)。 */
const INDENT_PX = 14;

/** 「再試行」と「さらに読み込む」のボタンのクラス。 */
const LOAD_BUTTON_CLASS = `rounded-control border border-line-strong px-2 py-0.5 text-fg hover:bg-surface-strong disabled:cursor-wait disabled:opacity-50 ${TOUCH_TARGET_CLASS}`;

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
  lines.push(describeFolderCounts(folder));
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

  /** 読み込みのボタンを押したフォルダと、その時点の行。読み込みの完了を待っていなければ `null`。 */
  const awaitedLoadRef = useRef<{
    folderId: string;
    knownKeys: ReadonlySet<string>;
  } | null>(null);

  // 押したボタンは読み込みの間に消えるか無効になるため、終わったら、取り直した行か、失敗のボタンへフォーカスを移す。
  useEffect(() => {
    const awaited = awaitedLoadRef.current;
    if (awaited === null) return;
    const isLoading = rows.some(
      (row) =>
        row.folderId === awaited.folderId &&
        ((row.type === 'more' && row.loading) ||
          (row.type === 'note' && row.note === 'loading')),
    );
    if (isLoading) return;
    awaitedLoadRef.current = null;
    const container = containerRef.current;
    const loadButton = container?.querySelector<HTMLElement>(
      `[data-tree-load="${CSS.escape(awaited.folderId)}"]`,
    );
    // 無効になったボタンにフォーカスを残すブラウザでは、有効に戻ったボタンに残っている。
    const isOnLoadButton = document.activeElement === loadButton;
    if (!isFocusLost() && !isOnLoadButton) return;
    const added = itemKeys.find((key) => !awaited.knownKeys.has(key));
    const target =
      (added === undefined ? loadButton : null) ??
      container?.querySelector<HTMLElement>(
        `[data-tree-key="${CSS.escape(added ?? `f:${awaited.folderId}`)}"]`,
      );
    target?.focus();
  }, [rows]);

  /**
   * 今の行を覚えてから、読み込みを始める。
   *
   * @param folderId - 読み込むフォルダの ID。
   * @param load - 読み込みを始める処理。
   */
  const startLoad = (folderId: string, load: (folderId: string) => void) => {
    awaitedLoadRef.current = { folderId, knownKeys: new Set(itemKeys) };
    load(folderId);
  };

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
      className="max-h-80 overflow-y-auto overscroll-contain rounded-surface border border-line bg-canvas py-1 text-xs"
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
              className={`flex cursor-pointer items-center gap-1.5 py-1 pr-2 outline-focus focus-visible:outline-2 focus-visible:-outline-offset-2 ${TOUCH_TARGET_CLASS} ${
                selected
                  ? 'bg-accent/10 text-accent'
                  : 'text-fg hover:bg-surface'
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
                className="inline-flex size-4 shrink-0 items-center justify-center text-fg-muted hover:text-fg max-sm:size-11 pointer-coarse:size-11"
              >
                <ChevronRightIcon
                  className={`size-3 transition-transform ${
                    row.expanded ? 'rotate-90' : ''
                  }`}
                />
              </button>
              {row.expanded ? (
                <FolderOpenIcon className="size-4 shrink-0 text-fg-muted" />
              ) : (
                <FolderIcon className="size-4 shrink-0 text-fg-muted" />
              )}
              <span className="truncate">{row.folder.title}</span>
              {row.loading && (
                <span
                  aria-label="読み込み中"
                  className="ml-auto size-3 shrink-0 animate-spin rounded-full border-2 border-line-strong border-t-transparent"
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
              style={{ paddingLeft }}
              className={`flex cursor-pointer items-center gap-1.5 py-1 pr-2 text-fg-muted outline-focus hover:bg-surface focus-visible:outline-2 focus-visible:-outline-offset-2 ${TOUCH_TARGET_CLASS}`}
            >
              {/* フォルダの行の矢印と同じ幅を空けて、アイコンの位置をそろえる。 */}
              <span className="w-4 shrink-0 max-sm:w-11 pointer-coarse:w-11" />
              <DocumentIcon className="size-4 shrink-0 text-fg-subtle" />
              <span className="truncate">{row.document.title}</span>
            </div>
          );
        }

        if (row.type === 'more') {
          return (
            <div
              key={row.key}
              style={{ paddingLeft: paddingLeft + 20 }}
              className="py-1 pr-2 max-sm:ml-8 pointer-coarse:ml-8"
            >
              {row.errorMessage && (
                <p role="alert" className="mb-1 text-danger">
                  {row.errorMessage}
                </p>
              )}
              <button
                type="button"
                disabled={row.loading}
                data-tree-load={row.folderId}
                onClick={() => startLoad(row.folderId, onLoadMore)}
                className={LOAD_BUTTON_CLASS}
              >
                {row.loading
                  ? '読み込み中...'
                  : row.errorMessage
                    ? '再試行'
                    : 'さらに読み込む'}
              </button>
            </div>
          );
        }

        return (
          <div
            key={row.key}
            style={{ paddingLeft: paddingLeft + 20 }}
            className="py-1 pr-2 text-fg-subtle max-sm:ml-8 pointer-coarse:ml-8"
          >
            {row.note === 'loading' && (
              <span role="status">読み込み中です。</span>
            )}
            {row.note === 'empty' && <span>空のフォルダです。</span>}
            {row.note === 'error' && (
              <span role="alert" className="text-danger">
                {row.message ?? '読み込みに失敗しました。'}{' '}
                <button
                  type="button"
                  data-tree-load={row.folderId}
                  onClick={() => startLoad(row.folderId, onRetry)}
                  className={LOAD_BUTTON_CLASS}
                >
                  再試行
                </button>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
};
