import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  EXPIRATION_APPROACHING_DAYS,
  EXPIRATION_GRACE_PERIOD_DAYS,
  type AuthUser,
  type DocumentListItem,
  type DocumentListResponse,
} from '@patto-md/shared';
import { getApiBaseUrl } from '../../lib/api';
import { removeMyDocumentId } from '../../lib/storage/myDocuments';
import {
  getDocumentTokens,
  removeDocumentTokens,
} from '../../lib/storage/tokens';
import { clearTagCandidates } from '../../lib/documents/tagCandidateCache';
import {
  EMPTY_TAG_FILTER,
  isTagFilterActive,
  type TagFilterState,
} from '../../lib/documents/tagFilter';
import {
  pageAfterRemoval,
  type DocumentListExpiry,
} from '../../lib/documents/listUrl';
import {
  buildOwnedFolderRows,
  findAncestorIds,
} from '../../lib/folders/ownedFolders';
import { FilterIcon, SearchIcon } from '../svg/ActionIcons';
import { FolderCreateModal } from '../folders/manage/FolderCreateModal';
import { buildFolderPath } from '../../lib/folders/folderView';
import { BulkActionBar } from './bulk/BulkActionBar';
import { BulkDeleteModal } from './bulk/BulkDeleteModal';
import {
  BulkOrganizeModal,
  type BulkOrganizeTargetDocument,
} from './bulk/BulkOrganizeModal';
import { BulkRenewModal } from './bulk/BulkRenewModal';
import { DocumentList, DocumentListSkeleton } from './DocumentList';
import { DocumentRow } from './DocumentRow';
import { useActionFeedback } from '../viewer/useActionFeedback';
import {
  DocumentDeleteModal,
  type DeleteTargetDocument,
} from '../documentActions/DocumentDeleteModal';
import { DocumentOrganizeModal } from '../documentActions/DocumentOrganizeModal';
import {
  DocumentRenewModal,
  type RenewTargetDocument,
} from '../documentActions/DocumentRenewModal';
import { OwnedFolderTree } from './OwnedFolderTree';
import { useOwnedFolders } from '../folders/useOwnedFolders';
import { TagFilterChips } from '../tags/TagFilterChips';
import { TagFilterModal } from '../tags/TagFilterModal';
import { FolderScopeBar } from './FolderScopeBar';
import { useBatchClaim } from './useBatchClaim';
import { useBulkDownload } from './useBulkDownload';
import { useDocumentSelection } from './useDocumentSelection';
import { useDocumentList } from './useDocumentList';
import { SignedOutNotice } from './SignedOutNotice';
import { UnclaimedBanner } from './UnclaimedBanner';
import { DocumentListPagination } from './DocumentListPagination';
import {
  DocumentListEmptyState,
  NoSearchMatch,
} from './DocumentListEmptyState';
import { CloseSvg } from '../svg';

/** 一括の操作のモーダルの種類と、対象の文書。 */
type BulkAction =
  | { kind: 'bulkOrganize'; documents: BulkOrganizeTargetDocument[] }
  | { kind: 'bulkRenew'; documents: RenewTargetDocument[] }
  | { kind: 'bulkDelete'; documents: DeleteTargetDocument[] };

/** 一覧の画面で開いているモーダル。同時に開くのは 1 つ。 */
type ActiveModal =
  | { kind: 'tagFilter' }
  | { kind: 'createFolder' }
  | { kind: 'organize' | 'renew' | 'delete'; document: DocumentListItem }
  | BulkAction;

/** ドキュメント一覧コンテナの `props` 定義。 */
export interface DocumentListContainerProps {
  /**
   * サーバーサイドレンダリング時に取得した全体一覧の初期データ。
   * 省略した場合 (静的な画面) は、URL のクエリを解釈して、マウント後に API から取得する。
   */
  initialData?: DocumentListResponse;
  /** APIベースURL。 */
  apiBaseUrl?: string;
  /**
   * 自分の文書のみの絞り込みで開くか(URL の `mine=1`)。
   * サーバー側の描画と最初の描画をそろえ、全体の一覧が一瞬だけ見えるのを防ぐ。
   * `initialData` を省略した場合に限り、これも省略すると URL のクエリから決める (ブラウザだけで描画する前提)。
   */
  initialMine?: boolean;
  /**
   * SSR側で解決された初期ログインユーザー情報(任意)。
   * `null` は未ログインの確定として扱い、`undefined` の場合はクライアント側で取得する。
   */
  initialUser?: AuthUser | null;
}

/** 自分の文書のフォルダでの絞り込み。 */
interface FolderTarget {
  /** 絞り込むフォルダの slug。絞り込まないなら空。 */
  folder: string;
  /** 子孫のフォルダの文書も含めるか。 */
  descendants: boolean;
}

/** 有効期限の状態の絞り込みの選択肢。 */
const EXPIRY_OPTIONS: ReadonlyArray<{
  value: Exclude<DocumentListExpiry, ''>;
  label: string;
  hint: string;
}> = [
  {
    value: 'approaching',
    label: '期限が近い',
    hint: `有効期限まで ${EXPIRATION_APPROACHING_DAYS} 日以内の文書`,
  },
  {
    value: 'grace',
    label: '猶予中',
    hint: `有効期限を過ぎて ${EXPIRATION_GRACE_PERIOD_DAYS} 日以内の文書。延長すると回収できます。`,
  },
];

/**
 * ドキュメント一覧画面のメインインタラクティブコンポーネント。
 *
 * 全体公開ドキュメントか、自分の文書だけの一覧 (URL の `mine=1`、切り替えはヘッダーで行う) を表示し、
 * タグの絞り込み(モーダルで設定し、URL の `tag` と同期する)、
 * URLクエリパラメータ同期、クライアント側クイックフィルター、
 * ページネーションおよびデータフェッチ状態を管理する。
 */
export const DocumentListContainer: React.FC<DocumentListContainerProps> = ({
  initialData,
  apiBaseUrl,
  initialMine: initialMineProp,
  initialUser,
}) => {
  const list = useDocumentList({
    initialData,
    apiBaseUrl,
    initialMine: initialMineProp,
    initialUser,
  });
  const {
    view: { tab: activeTab, page: currentPage, tagFilter, scope: folderScope },
    currentUser,
    myDocumentIds,
    data: currentData,
    isDataStale,
    isLoading,
    errorMessage,
    unclaimedDocs,
    changePage: handlePageChange,
    applyScope,
  } = list;
  const [searchQuery, setSearchQuery] = useState<string>('');
  /** 左のツリーで開いているフォルダの ID。 */
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set(),
  );
  // ブラウザのタブに出る題名を、一覧の対象に合わせる。
  useEffect(() => {
    document.title =
      activeTab === 'mine' ? 'マイ文書 - patto-md' : '公開文書 - patto-md';
  }, [activeTab]);

  /** 開いているモーダル。開いていなければ `null`。 */
  const [activeModal, setActiveModal] = useState<ActiveModal | null>(null);
  // 覚えているタグの候補は、ログイン中のユーザーが変わったときに捨てる。
  const currentUserKey = currentUser
    ? `${currentUser.provider}:${currentUser.providerUserId}`
    : '';
  useEffect(() => {
    clearTagCandidates();
  }, [currentUserKey]);
  const {
    isClaiming: isClaimingAll,
    notice: claimNotice,
    claimAll: handleBatchClaim,
    dismissNotice: dismissClaimNotice,
  } = useBatchClaim({
    isSignedIn: currentUser !== null,
    documents: unclaimedDocs,
    apiBaseUrl,
    // 統合の処理中に絞り込みが変わっていることがあるため、取り直しは、完了した時点の状態を使う。
    onClaimed: () => list.reload(currentUser),
  });

  /**
   * タグの絞り込みを確定する。
   *
   * @param next - 新しい絞り込みの状態。
   */
  const handleTagFilterApply = (next: TagFilterState) => {
    // 閉じるのは、タグの絞り込みのモーダルだけ。
    setActiveModal((current) =>
      current?.kind === 'tagFilter' ? null : current,
    );
    list.applyTagFilter(next);
  };

  /**
   * フォルダでの絞り込みを変える。1 ページ目へ戻り、URL の `folder`、`descendants` を更新して、一覧を取り直す。
   *
   * 有効期限の状態での絞り込みは、そのまま引き継ぐ。
   *
   * @param next - 新しい絞り込み。`folder` が空なら、フォルダで絞り込まない。
   */
  const handleFolderScopeChange = (next: FolderTarget) => {
    applyScope({
      folder: next.folder,
      descendants: next.folder ? next.descendants : false,
      expiry: folderScope.expiry,
    });
  };

  /**
   * 有効期限の状態での絞り込みを変える。同じ値を選ぶと解除する。フォルダでの絞り込みは引き継ぐ。
   *
   * @param next - 選んだ状態。
   */
  const handleExpiryChange = (next: Exclude<DocumentListExpiry, ''>) => {
    applyScope({
      ...folderScope,
      expiry: folderScope.expiry === next ? '' : next,
    });
  };

  /** 自分のフォルダの一覧を、ログイン中の自分の文書のときだけ 1 回取得する。 */
  const {
    folders: ownedFolders,
    status: ownedFoldersStatus,
    retry: retryOwnedFolders,
  } = useOwnedFolders(
    apiBaseUrl,
    activeTab === 'mine' && !!currentUser,
    currentUserKey,
  );

  /** 祖先を最後に開いた時点の、選択中のフォルダとフォルダの一覧。 */
  const [revealed, setRevealed] = useState({
    folder: '',
    folders: ownedFolders,
  });

  // URL などで選ばれたフォルダの祖先は、描画の途中で開いて見えるようにする。
  // 開くのは選択か一覧が変わったときだけで、その後に手で閉じた状態は保つ。
  if (
    revealed.folder !== folderScope.folder ||
    revealed.folders !== ownedFolders
  ) {
    setRevealed({ folder: folderScope.folder, folders: ownedFolders });
    const ancestors = findAncestorIds(ownedFolders, folderScope.folder);
    if (ancestors.length > 0) {
      setExpandedFolderIds((current) => {
        if (ancestors.every((id) => current.has(id))) return current;
        return new Set([...current, ...ancestors]);
      });
    }
  }

  /** 左のツリーの行。開閉は取得済みの一覧から組み立てる。 */
  const ownedFolderRows = useMemo(
    () => buildOwnedFolderRows(ownedFolders, expandedFolderIds),
    [ownedFolders, expandedFolderIds],
  );

  /** 左のツリーの矢印を押したときに、フォルダを開閉する。 */
  const handleToggleOwnedFolder = useCallback((folderId: string) => {
    setExpandedFolderIds((current) => {
      const next = new Set(current);
      if (!next.delete(folderId)) next.add(folderId);
      return next;
    });
  }, []);

  /** 絞り込み中のフォルダの名前。一覧に無ければ slug を使う。 */
  const selectedFolderTitle =
    ownedFolders.find((folder) => folder.slug === folderScope.folder)?.title ??
    folderScope.folder;
  /** 左にフォルダのツリーを出すか。ログイン中の自分の文書のときだけ。 */
  const showFolderTree = activeTab === 'mine' && !!currentUser;
  /** フォルダで絞り込んでいるか。未ログインでは、フォルダを使わず取得するため絞り込みにならない。 */
  const isFolderActive = showFolderTree && folderScope.folder !== '';
  const isExpiryActive = showFolderTree && folderScope.expiry !== '';

  /** 一覧に表示するドキュメント配列。 */
  const items: DocumentListItem[] = currentData?.items ?? [];

  /**
   * 一覧の文書を、このブラウザから管理 (整理、再公開、削除) できるか。
   * 編集用トークンを持つ文書と、ログイン中の自分の文書の一覧の文書が当たる。
   *
   * @param documentId - 文書の ID。
   */
  const canManageDocument = (documentId: string): boolean =>
    Boolean(getDocumentTokens(documentId)?.editToken) ||
    (activeTab === 'mine' && currentUser !== null);
  /** 次のページがあるか。総件数は数えないため、ページ数は分からない。 */
  const hasNext = currentData?.hasNext ?? false;

  /** クライアント側クイックフィルター適用後のドキュメント一覧。 */
  const filteredItems = useMemo(() => {
    const trimmed = searchQuery.trim().toLowerCase();
    if (!trimmed) return items;
    return items.filter(
      (doc) =>
        doc.title.toLowerCase().includes(trimmed) ||
        (doc.description && doc.description.toLowerCase().includes(trimmed)) ||
        doc.id.toLowerCase().includes(trimmed),
    );
  }, [items, searchQuery]);

  const {
    selectedIds,
    selectedDocs,
    toggle: handleToggleSelect,
    toggleAll: handleToggleSelectAll,
    clear: clearSelection,
  } = useDocumentSelection(currentData, filteredItems);
  const {
    progress: downloadProgress,
    notice: bulkNotice,
    download: downloadSelected,
    dismissNotice: dismissBulkNotice,
  } = useBulkDownload();
  /** 選択した文書をすべて、このブラウザから管理 (整理、再公開、削除) できるか。 */
  const canManageSelected = selectedDocs.every((doc) =>
    canManageDocument(doc.id),
  );

  /** 一括の整理のモーダルを開く。 */
  const openBulkOrganize = () =>
    setActiveModal({
      kind: 'bulkOrganize',
      documents: selectedDocs.map((doc) => ({
        id: doc.id,
        title: doc.title,
        folder: doc.folder,
        tags: doc.tags,
      })),
    });
  /** 一括の再公開のモーダルを開く。 */
  const openBulkRenew = () =>
    setActiveModal({
      kind: 'bulkRenew',
      documents: selectedDocs.map((doc) => ({
        id: doc.id,
        title: doc.title,
        expiresAt: doc.expiresAt,
      })),
    });
  /** 一括の削除のモーダルを開く。 */
  const openBulkDelete = () =>
    setActiveModal({
      kind: 'bulkDelete',
      documents: selectedDocs.map((doc) => ({ id: doc.id, title: doc.title })),
    });
  /** 行と整理、延長、削除の完了の文言。一覧に 1 つだけの状態の領域で読み上げる。 */
  const { message: rowActionMessage, notify: notifyRowAction } =
    useActionFeedback();
  const announceRowAction = useCallback(
    (message: string) => notifyRowAction('action', message),
    [notifyRowAction],
  );

  /** 整理、延長、削除の完了の表示。無ければ `null`。 */
  const [completionNotice, setCompletionNotice] = useState<string | null>(null);

  /**
   * 整理、延長、削除の後に、モーダルを閉じて一覧を取り直す。
   *
   * ページは読み直さず、検索語、選択、絞り込みを保つ。一覧から外れた文書は、選択からも外れる。
   *
   * @param message - 完了の表示の文言。一部だけが済んだ場合は、省略して表示しない。
   * @param move - ページを移る場合の指定。
   */
  const refreshAfterChange = (
    message?: string,
    move?: Parameters<typeof list.reload>[1],
  ) => {
    setActiveModal(null);
    setCompletionNotice(message ?? null);
    if (message) announceRowAction(message);
    // タグとフォルダの件数は、変更で古くなる。
    clearTagCandidates();
    retryOwnedFolders();
    list.invalidate();
    list.reload(currentUser, move);
  };

  /**
   * 文書を削除した後に、一覧を取り直す。
   *
   * 2 ページ目以降で、いまのページの文書をすべて削除したときは、空のページに着かないよう、1 ページ前へ戻る。
   * 完了を待つ間に利用者が別のページや一覧へ移った場合は、移った先を保つ。
   *
   * @param removedCount - 削除した文書の数。
   * @param message - 完了の表示の文言。
   */
  const refreshAfterRemoval = (removedCount: number, message: string) => {
    const nextPage = pageAfterRemoval(
      currentPage,
      items.length,
      removedCount,
      hasNext,
    );
    refreshAfterChange(
      message,
      nextPage === currentPage
        ? undefined
        : { from: list.view, page: nextPage },
    );
  };

  /** 一括の操作のモーダルを閉じる。1 件以上の操作が済んでいる場合は、一覧を取り直す。 */
  const closeBulkAction = (hasChanges: boolean) => {
    if (hasChanges) {
      refreshAfterChange();
    } else {
      setActiveModal(null);
    }
  };

  /** タグで絞り込んでいるか。 */
  const isTagActive = isTagFilterActive(tagFilter);
  /** 絞り込みのボタンに添える、選んだ数。式のときは 1 とする。 */
  const tagFilterCount = tagFilter.expression.trim()
    ? 1
    : tagFilter.chips.length;
  /** タグの絞り込みを使えるか。ログインしていない「自分の投稿」は、候補を数えられないため使えない。 */
  const canFilterByTag = !(activeTab === 'mine' && !currentUser);

  return (
    <div className="space-y-6">
      <p role="status" data-testid="row-action-status" className="sr-only">
        {rowActionMessage}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-neutral-100 sm:text-3xl">
            {activeTab === 'mine' ? 'マイ文書' : '公開文書'}
          </h1>
        </div>

        <a
          href="/"
          className="inline-flex items-center justify-center self-start rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-primary-hover focus:ring-2 focus:ring-blue-400 focus:outline-none"
        >
          ＋ 文書を公開
        </a>
      </div>

      <div
        className={
          showFolderTree
            ? 'grid gap-6 min-[900px]:grid-cols-[14rem_minmax(0,1fr)]'
            : undefined
        }
      >
        {showFolderTree && (
          <aside className="min-w-0">
            <OwnedFolderTree
              rows={ownedFolderRows}
              status={ownedFoldersStatus}
              selectedSlug={folderScope.folder}
              selectedTitle={selectedFolderTitle}
              onSelect={(slug) =>
                handleFolderScopeChange({
                  folder: slug,
                  descendants: slug ? folderScope.descendants : false,
                })
              }
              onToggle={handleToggleOwnedFolder}
              onRetry={retryOwnedFolders}
              onCreateFolder={() => setActiveModal({ kind: 'createFolder' })}
            />
          </aside>
        )}
        <div className="min-w-0 space-y-6">
          <div className="flex flex-col gap-3 border-b border-neutral-800 pb-3 sm:flex-row sm:items-center sm:justify-between">
            {showFolderTree && (
              <div className="flex items-center gap-2">
                {EXPIRY_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => handleExpiryChange(option.value)}
                    disabled={isLoading}
                    aria-pressed={folderScope.expiry === option.value}
                    title={option.hint}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-wait ${
                      folderScope.expiry === option.value
                        ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                        : 'border-neutral-800 bg-neutral-900/60 text-neutral-400 hover:text-neutral-200'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-1 items-center gap-2 sm:ml-auto sm:max-w-sm">
              <div className="relative min-w-0 flex-1">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                  <SearchIcon className="size-3.5 text-neutral-500" />
                </div>
                <input
                  type="search"
                  placeholder="このページ内を絞り込み..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded-lg border border-neutral-800 bg-neutral-900/60 py-1.5 pr-3 pl-8 text-xs text-neutral-200 placeholder:text-fg-subtle focus:border-blue-500 focus:outline-none"
                />
              </div>
              {canFilterByTag && (
                <button
                  type="button"
                  onClick={() => setActiveModal({ kind: 'tagFilter' })}
                  aria-label={
                    isTagActive
                      ? `タグで絞り込む(${tagFilterCount} 件選択中)`
                      : 'タグで絞り込む'
                  }
                  title="タグで絞り込む"
                  className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-xs transition-colors ${
                    isTagActive
                      ? 'border-blue-500/50 bg-blue-500/10 text-blue-300'
                      : 'border-neutral-800 bg-neutral-900/60 text-neutral-400 hover:text-neutral-200'
                  }`}
                >
                  <FilterIcon className="size-4" />
                  {isTagActive && <span>{tagFilterCount}</span>}
                </button>
              )}
            </div>
          </div>

          <TagFilterChips filter={tagFilter} onChange={handleTagFilterApply} />

          {isFolderActive && (
            <FolderScopeBar
              title={selectedFolderTitle}
              scope={folderScope}
              disabled={isLoading}
              onChange={handleFolderScopeChange}
            />
          )}

          {activeModal?.kind === 'tagFilter' && (
            <TagFilterModal
              initial={tagFilter}
              scope={
                activeTab === 'mine'
                  ? folderScope.folder
                    ? {
                        mine: true,
                        folder: folderScope.folder,
                        descendants: folderScope.descendants,
                      }
                    : { mine: true }
                  : {}
              }
              apiBaseUrl={apiBaseUrl}
              onApply={handleTagFilterApply}
              onClose={() => setActiveModal(null)}
            />
          )}

          {errorMessage && (
            <div className="flex items-center justify-between rounded-xl border border-danger/40 bg-danger/10 p-4 text-sm text-red-300">
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() => list.reload()}
                className="rounded bg-red-500/20 px-2.5 py-1 text-xs transition-colors hover:bg-red-500/30"
              >
                再試行
              </button>
            </div>
          )}

          {claimNotice && (
            <div
              className={`flex items-center justify-between rounded-xl border p-4 text-xs ${
                claimNotice.type === 'success'
                  ? 'border-success/40 bg-success/10 text-emerald-300'
                  : 'border-danger/40 bg-danger/10 text-red-300'
              }`}
            >
              <span>{claimNotice.message}</span>
              <button
                type="button"
                onClick={dismissClaimNotice}
                aria-label="アカウント保存の結果を閉じる"
                className="-my-1 p-1 text-neutral-400 transition-colors hover:text-neutral-200"
              >
                <CloseSvg />
              </button>
            </div>
          )}

          {completionNotice && (
            <div
              data-testid="completion-notice"
              className="flex items-center justify-between gap-3 rounded-surface border border-success/40 bg-success/10 p-4 text-xs text-success"
            >
              <span className="min-w-0 wrap-anywhere">{completionNotice}</span>
              <button
                type="button"
                onClick={() => setCompletionNotice(null)}
                aria-label="操作の結果を閉じる"
                className="-my-1 inline-flex shrink-0 items-center justify-center p-1 text-fg-muted transition-colors hover:text-fg max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              >
                <CloseSvg />
              </button>
            </div>
          )}

          {activeTab === 'mine' && currentUser && unclaimedDocs.length > 0 && (
            <UnclaimedBanner
              documents={unclaimedDocs}
              isClaiming={isClaimingAll}
              onClaimAll={handleBatchClaim}
            />
          )}

          {activeTab === 'mine' &&
            !currentUser &&
            !isDataStale &&
            items.length > 0 && <SignedOutNotice />}

          {isLoading ? (
            <DocumentListSkeleton />
          ) : isDataStale ? null : items.length === 0 ? (
            <DocumentListEmptyState
              isMine={activeTab === 'mine'}
              isSignedIn={currentUser !== null}
              isTagActive={isTagActive}
              activeExpiry={isExpiryActive ? folderScope.expiry : ''}
              isFolderActive={isFolderActive}
              includesDescendants={folderScope.descendants}
              onClearTagFilter={() => handleTagFilterApply(EMPTY_TAG_FILTER)}
              onToggleExpiry={handleExpiryChange}
            />
          ) : filteredItems.length === 0 ? (
            <NoSearchMatch
              query={searchQuery}
              onClear={() => setSearchQuery('')}
            />
          ) : (
            <>
              <BulkActionBar
                selectedCount={selectedDocs.length}
                visibleCount={filteredItems.length}
                canManage={canManageSelected}
                manageDisabledReason="管理できない文書が含まれているため、整理、延長、削除はできません。"
                downloadProgress={downloadProgress}
                notice={bulkNotice}
                onToggleAll={handleToggleSelectAll}
                onClear={clearSelection}
                onDownload={() => void downloadSelected(selectedDocs)}
                onOrganize={openBulkOrganize}
                onRenew={openBulkRenew}
                onDelete={openBulkDelete}
                onDismissNotice={dismissBulkNotice}
              />
              <DocumentList>
                {filteredItems.map((doc) => (
                  <DocumentRow
                    key={doc.id}
                    document={doc}
                    // 「あなたの投稿」は、公開文書の一覧だけに添える (マイ文書は、全て自分の文書)。
                    isMine={
                      activeTab === 'all' && myDocumentIds.includes(doc.id)
                    }
                    isSelected={selectedIds.has(doc.id)}
                    onToggleSelect={() => handleToggleSelect(doc.id)}
                    // 編集用トークンを持つ文書と、ログイン中の自分の文書の一覧の文書だけを、整理できる。
                    // タグが分からない文書は整理させない (タグは全体を置き換えて保存するため)。
                    onOrganize={
                      doc.tags !== undefined && canManageDocument(doc.id)
                        ? () =>
                            setActiveModal({ kind: 'organize', document: doc })
                        : undefined
                    }
                    // 再公開と削除も、整理と同じく、編集用トークンを持つ文書と、ログイン中の自分の文書に出す。
                    onRenew={
                      canManageDocument(doc.id)
                        ? () => setActiveModal({ kind: 'renew', document: doc })
                        : undefined
                    }
                    onDelete={
                      canManageDocument(doc.id)
                        ? () =>
                            setActiveModal({ kind: 'delete', document: doc })
                        : undefined
                    }
                    onComplete={announceRowAction}
                  />
                ))}
              </DocumentList>
            </>
          )}

          {(currentPage > 1 || hasNext) && !isLoading && !isDataStale && (
            <DocumentListPagination
              page={currentPage}
              hasNext={hasNext}
              onChange={handlePageChange}
            />
          )}
        </div>
      </div>

      {activeModal?.kind === 'createFolder' && (
        <FolderCreateModal
          // 選んでいるフォルダによらず、最上位を初めの親にする。子フォルダはモーダルの中で親を選んで作れる。
          initialParentId={null}
          apiBaseUrl={apiBaseUrl ?? getApiBaseUrl()}
          onClose={() => setActiveModal(null)}
          onCreated={(created) => {
            setActiveModal(null);
            window.location.href = buildFolderPath(created.slug);
          }}
        />
      )}
      {activeModal?.kind === 'renew' && (
        <DocumentRenewModal
          key={activeModal.document.id}
          document={{
            id: activeModal.document.id,
            title: activeModal.document.title,
            expiresAt: activeModal.document.expiresAt,
          }}
          token={getDocumentTokens(activeModal.document.id)?.editToken ?? null}
          // ログイン中の自分の文書の一覧の文書だけ、所有者がいると分かる。
          allowNever={activeTab === 'mine' && currentUser !== null}
          apiBaseUrl={apiBaseUrl}
          onClose={() => setActiveModal(null)}
          onRenewed={() =>
            refreshAfterChange(
              `「${activeModal.document.title}」を延長しました。`,
            )
          }
        />
      )}
      {activeModal?.kind === 'delete' && (
        <DocumentDeleteModal
          key={activeModal.document.id}
          document={{
            id: activeModal.document.id,
            title: activeModal.document.title,
          }}
          token={getDocumentTokens(activeModal.document.id)?.editToken ?? null}
          apiBaseUrl={apiBaseUrl}
          onClose={() => setActiveModal(null)}
          onDeleted={() => {
            // 削除した文書の、このブラウザの記録を消す。
            removeDocumentTokens(activeModal.document.id);
            removeMyDocumentId(activeModal.document.id);
            refreshAfterRemoval(
              1,
              `「${activeModal.document.title}」を削除しました。`,
            );
          }}
        />
      )}
      {activeModal?.kind === 'bulkOrganize' && (
        <BulkOrganizeModal
          documents={activeModal.documents}
          isSignedIn={currentUser !== null}
          apiBaseUrl={apiBaseUrl}
          onClose={closeBulkAction}
          onCompleted={() =>
            refreshAfterChange(
              `${activeModal.documents.length} 件の文書を整理しました。`,
            )
          }
        />
      )}
      {activeModal?.kind === 'bulkRenew' && (
        <BulkRenewModal
          documents={activeModal.documents}
          // ログイン中の自分の文書の一覧の文書だけ、所有者がいると分かる。
          allowNever={activeTab === 'mine' && currentUser !== null}
          apiBaseUrl={apiBaseUrl}
          onClose={closeBulkAction}
          onCompleted={() =>
            refreshAfterChange(
              `${activeModal.documents.length} 件の文書を延長しました。`,
            )
          }
        />
      )}
      {activeModal?.kind === 'bulkDelete' && (
        <BulkDeleteModal
          documents={activeModal.documents}
          apiBaseUrl={apiBaseUrl}
          onClose={closeBulkAction}
          onCompleted={() =>
            refreshAfterRemoval(
              activeModal.documents.length,
              `${activeModal.documents.length} 件の文書を削除しました。`,
            )
          }
        />
      )}
      {activeModal?.kind === 'organize' &&
        activeModal.document.tags !== undefined && (
          <DocumentOrganizeModal
            key={activeModal.document.id}
            document={{
              id: activeModal.document.id,
              title: activeModal.document.title,
              folder: activeModal.document.folder,
              tags: activeModal.document.tags,
            }}
            token={
              getDocumentTokens(activeModal.document.id)?.editToken ?? null
            }
            isSignedIn={currentUser !== null}
            onClose={() => setActiveModal(null)}
            onOrganized={() =>
              refreshAfterChange(
                `「${activeModal.document.title}」を整理しました。`,
              )
            }
          />
        )}
    </div>
  );
};
