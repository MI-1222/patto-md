import { useEffect, useRef, type FC, type ReactNode } from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import type { TreeFolder } from '../../../lib/folders/folderTree';
import {
  buildFolderPath,
  describeFolderCounts,
} from '../../../lib/folders/folderView';
import { formatDateTime } from '../../../lib/format/dateTime';
import { formatRelativeTime } from '../../../lib/format/relativeTime';
import { isFocusLost } from '../../../lib/ui/useFocusRequest';
import { DocumentMeta } from '../../documentActions/DocumentMeta';
import { DocumentIcon, FolderIcon } from '../../svg/ActionIcons';

/** フォルダの中身の一覧の `props` 定義。 */
export interface FolderContentsListProps {
  /** 一覧の先頭に出す子フォルダ。 */
  folders: TreeFolder[];
  /** 文書。 */
  documents: DocumentListItem[];
  /** 表示しているフォルダの slug。別のフォルダの文書には、所属フォルダを添える。 */
  currentFolderSlug: string;
  /** 文書の最初のページの読み込みの状態。 */
  status: 'loading' | 'error' | 'loaded';
  /** 文書の最初のページの読み込みに失敗した理由。 */
  errorMessage: string | null;
  /** 続きの文書があるか。 */
  hasMore: boolean;
  /** 続きの文書を読み込み中か。 */
  isLoadingMore: boolean;
  /** 続きの文書の読み込みに失敗した理由。 */
  moreErrorMessage: string | null;
  /** タグで絞り込んでいるか。空の表示の文言を変えるために使う。 */
  isFiltered: boolean;
  /** 子フォルダの行を選んだときに呼ぶ。 */
  onSelectFolder: (folderId: string) => void;
  /** 最初のページの読み込みを、もう一度行う。 */
  onRetry: () => void;
  /** 続きの文書を読み込む。 */
  onLoadMore: () => void;
}

/** 行の全面を押せるようにする、遷移先の要素のクラス。 */
const STRETCHED_CLASS =
  'text-left after:absolute after:inset-0 after:z-0 focus:underline focus:outline-none';

/**
 * 中身の 1 行。文書の一覧の行と同じ、2 段の形にする。
 *
 * @param props - アイコン、名前の要素、抜粋、2 段目の中身。
 */
const Row: FC<{
  icon: ReactNode;
  title: ReactNode;
  excerpt: string | null | undefined;
  children: ReactNode;
}> = ({ icon, title, excerpt, children }) => (
  <li>
    <article className="group relative grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-x-2 border-b border-line px-1 py-2.5 transition-colors hover:bg-surface/60 sm:px-3">
      <div className="flex h-5 items-center justify-center">{icon}</div>
      <div className="min-w-0">
        <h2 className="min-w-0 text-sm font-semibold wrap-anywhere text-heading transition-colors group-hover:text-accent">
          {title}
        </h2>
        {excerpt && <p className="truncate text-xs text-fg-muted">{excerpt}</p>}
      </div>
      <div className="col-start-2 mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted">
        {children}
      </div>
    </article>
  </li>
);

/**
 * 選んだフォルダの中身 (子フォルダと文書) を出す一覧。
 *
 * 子フォルダの行は選ぶとそのフォルダへ移り、文書の行はリンクで、すぐ文書のページを開く。
 * 文書の行には、抜粋、期限、公開範囲、タグ、作成を出し、別のフォルダの文書には所属フォルダも添える。
 */
export const FolderContentsList: FC<FolderContentsListProps> = ({
  folders,
  documents,
  currentFolderSlug,
  status,
  errorMessage,
  hasMore,
  isLoadingMore,
  moreErrorMessage,
  isFiltered,
  onSelectFolder,
  onRetry,
  onLoadMore,
}) => {
  /** 空の表示を出すか。絞り込み中は、子フォルダがあっても、一致する文書が無ければ出す。 */
  const isEmpty =
    status === 'loaded' &&
    documents.length === 0 &&
    (isFiltered || folders.length === 0);

  const listRef = useRef<HTMLUListElement>(null);
  const emptyRef = useRef<HTMLParagraphElement>(null);
  /** 「再試行」か「さらに読み込む」。同時に出るのは 1 つ。 */
  const loadButtonRef = useRef<HTMLButtonElement>(null);
  /** 読み込みのボタンを押した時点の行。読み込みの完了を待っていなければ `null`。 */
  const knownRowsRef = useRef<ReadonlySet<Element> | null>(null);
  const isBusy = status === 'loading' || isLoadingMore;

  // 押したボタンは読み込みの間に消えるか無効になるため、終わったら、足した最初の行か、失敗のボタンへフォーカスを移す。
  useEffect(() => {
    const knownRows = knownRowsRef.current;
    if (knownRows === null || isBusy) return;
    knownRowsRef.current = null;
    // 無効になったボタンにフォーカスを残すブラウザでは、有効に戻ったボタンに残っている。
    const isOnLoadButton = document.activeElement === loadButtonRef.current;
    if (!isFocusLost() && !isOnLoadButton) return;
    const added = Array.from(listRef.current?.children ?? []).find(
      (row) => !knownRows.has(row),
    );
    const target =
      added?.querySelector<HTMLElement>('h2 a, h2 button') ??
      loadButtonRef.current ??
      emptyRef.current;
    target?.focus();
  }, [isBusy]);

  /**
   * 今の行を覚えてから、読み込みを始める。
   *
   * @param load - 読み込みを始める処理。
   */
  const startLoad = (load: () => void) => {
    knownRowsRef.current = new Set(listRef.current?.children);
    load();
  };

  return (
    <div className="min-w-0">
      <ul ref={listRef} aria-label="フォルダの中身">
        {folders.map((folder) => (
          <Row
            key={`folder:${folder.id}`}
            icon={<FolderIcon className="size-4 shrink-0 text-fg-muted" />}
            title={
              <button
                type="button"
                onClick={() => onSelectFolder(folder.id)}
                className={STRETCHED_CLASS}
              >
                {folder.title}
              </button>
            }
            excerpt={folder.description}
          >
            <span>{describeFolderCounts(folder)}</span>
            {folder.acceptSubmissions && (
              <span className="text-success">投稿受付中</span>
            )}
          </Row>
        ))}
        {documents.map((document) => (
          <Row
            key={`document:${document.id}`}
            icon={<DocumentIcon className="size-4 shrink-0 text-fg-subtle" />}
            title={
              <a
                href={`/p/${encodeURIComponent(document.id)}`}
                className={STRETCHED_CLASS}
              >
                {document.title}
              </a>
            }
            excerpt={document.description}
          >
            <DocumentMeta document={document} />
            {document.folder && document.folder.slug !== currentFolderSlug && (
              <a
                href={buildFolderPath(document.folder.slug)}
                title={`フォルダ「${document.folder.title}」のページを開く`}
                className="relative z-10 inline-flex max-w-48 items-center gap-1 rounded hover:text-accent focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none"
              >
                <FolderIcon className="size-3 shrink-0" />
                <span className="truncate">{document.folder.title}</span>
              </a>
            )}
            <time
              dateTime={document.createdAt}
              title={`${formatDateTime(document.createdAt)} (#${document.id})`}
              className="whitespace-nowrap text-fg-subtle"
            >
              {formatRelativeTime(document.createdAt)}
            </time>
          </Row>
        ))}
      </ul>

      <div className="mt-3 space-y-2 text-sm">
        {status === 'loading' && (
          <p role="status" className="text-fg-muted">
            読み込み中です。
          </p>
        )}
        {status === 'error' && (
          <div role="alert" className="text-danger">
            <p>{errorMessage ?? '文書の読み込みに失敗しました。'}</p>
            <button
              ref={loadButtonRef}
              type="button"
              onClick={() => startLoad(onRetry)}
              className="mt-1 rounded-control border border-line-strong px-3 py-1 text-fg hover:bg-surface-strong max-sm:min-h-11 pointer-coarse:min-h-11"
            >
              再試行
            </button>
          </div>
        )}
        {isEmpty && (
          <p
            ref={emptyRef}
            tabIndex={-1}
            className="text-fg-subtle outline-none"
          >
            {isFiltered
              ? '絞り込みの条件に一致する文書はありません。'
              : 'このフォルダは空です。'}
          </p>
        )}
        {status === 'loaded' && hasMore && (
          <div>
            {moreErrorMessage && (
              <p role="alert" className="mb-1 text-danger">
                {moreErrorMessage}
              </p>
            )}
            <button
              ref={loadButtonRef}
              type="button"
              disabled={isLoadingMore}
              onClick={() => startLoad(onLoadMore)}
              className="rounded-control border border-line-strong px-3 py-1 text-fg hover:bg-surface-strong disabled:cursor-wait disabled:opacity-50 max-sm:min-h-11 pointer-coarse:min-h-11"
            >
              {isLoadingMore
                ? '読み込み中...'
                : moreErrorMessage
                  ? '再試行'
                  : 'さらに読み込む'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
