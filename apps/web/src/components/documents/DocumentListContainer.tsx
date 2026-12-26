import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import {
  EXPIRATION_APPROACHING_DAYS,
  EXPIRATION_GRACE_PERIOD_DAYS,
  type AuthUser,
  type DocumentListItem,
  type DocumentListResponse,
} from '@patto-md/shared';
import { getApiBaseUrl } from '../../lib/api';
import { formatGraceNote } from '../../lib/documents/expiry';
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
import {
  useFocusRequest,
  type FocusTarget,
} from '../../lib/ui/useFocusRequest';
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
  NoPageItems,
  NoSearchMatch,
} from './DocumentListEmptyState';
import { compactButtonClass } from './classes';
import { CloseSvg } from '../svg';
import { buttonClass, TOUCH_TARGET_CLASS } from '../ui/classes';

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
    hint: `有効期限まで${EXPIRATION_APPROACHING_DAYS}日以内の文書です。`,
  },
  {
    value: 'grace',
    label: '猶予期間中',
    hint: `有効期限を過ぎて${EXPIRATION_GRACE_PERIOD_DAYS}日以内の文書です。延長すると回収できます。`,
  },
];

/** 一覧の案内を閉じるボタンのクラス。 */
const NOTICE_CLOSE_CLASS =
  '-my-1 inline-flex shrink-0 items-center justify-center p-1 text-fg-muted transition-colors hover:text-fg max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11';

/**
 * 画面をスクロールさせずに、フォーカスを移す。
 *
 * 押した場所から離れた要素へ移すときに、見ていた位置を保つために使う。
 *
 * @param target - 移す先の要素を返す関数。
 * @returns `useFocusRequest` の関数に渡す値。移動はこの中で済ませ、`null` を返す。
 */
function withoutScroll(target: FocusTarget): FocusTarget {
  return () => {
    target()?.focus({ preventScroll: true });
    return null;
  };
}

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
    changePage,
    applyScope,
  } = list;
  const [searchQuery, setSearchQuery] = useState<string>('');
  /** 左のツリーで開いているフォルダの ID。 */
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set(),
  );

  const headingRef = useRef<HTMLHeadingElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const tagFilterButtonRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const claimNoticeRef = useRef<HTMLSpanElement>(null);
  const claimButtonRef = useRef<HTMLButtonElement>(null);
  /** 一括の操作のバーと、一覧の行を持つ枠。 */
  const listRef = useRef<HTMLDivElement>(null);
  const toggleAllRef = useRef<HTMLButtonElement>(null);
  /** 一覧に行が無い理由の文。 */
  const reasonRef = useRef<HTMLParagraphElement>(null);

  const requestFocus = useFocusRequest();
  /** 一覧の取得が終わった後に、フォーカスを移す先。予約が無ければ `null`。 */
  const focusAfterLoadRef = useRef<FocusTarget | null>(null);
  /** いまの条件での一覧の取得が、成功か失敗で終わっているか。 */
  const isListSettled = !isLoading && (!isDataStale || errorMessage !== null);
  useEffect(() => {
    const target = focusAfterLoadRef.current;
    if (!isListSettled || !target) return;
    focusAfterLoadRef.current = null;
    requestFocus(target);
  }, [isListSettled, currentData, errorMessage, requestFocus]);

  /** 見出しへフォーカスを移す。 */
  const focusHeading = () => requestFocus(() => headingRef.current);
  /** 読み込み中に無効になる、いま押したボタンへ、一覧の取得が終わった後にフォーカスを戻す。 */
  const keepFocusAfterLoad = () => {
    const pressed = document.activeElement;
    focusAfterLoadRef.current = () =>
      pressed instanceof HTMLElement ? pressed : null;
  };
  /** 一覧に行が無い場合の移動先。無い理由か、取得に失敗したときの「再試行」。 */
  const findReason = () => reasonRef.current ?? retryRef.current;
  /**
   * 操作した文書の「⋯」を移動先にする。文書が一覧から消えていれば、同じ位置に来た行の「⋯」にする。
   *
   * @param documentId - 操作した文書の ID。
   */
  const rowMenuTarget = (documentId: string): FocusTarget => {
    const index = filteredItems.findIndex((doc) => doc.id === documentId);
    return () => {
      const triggers = Array.from(
        listRef.current?.querySelectorAll<HTMLElement>(
          '[data-document-id] [aria-haspopup="menu"]',
        ) ?? [],
      );
      return (
        triggers.find((trigger) =>
          trigger.closest(`[data-document-id="${documentId}"]`),
        ) ??
        triggers[Math.min(index, triggers.length - 1)] ??
        findReason()
      );
    };
  };
  /** 一括の操作がすべて済んだ後の移動先。 */
  const toggleAllTarget: FocusTarget = () =>
    toggleAllRef.current ?? findReason();
  /**
   * 一括の操作のボタンを移動先にする。選択が無くなって消えていれば、`toggleAllTarget` にする。
   *
   * @param action - ボタンの `data-bulk-action` の値。
   */
  const bulkActionTarget =
    (action: BulkAction['kind'] | 'bulkDownload'): FocusTarget =>
    () =>
      listRef.current?.querySelector<HTMLElement>(
        `[data-bulk-action="${action}"]`,
      ) ?? toggleAllTarget();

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
    onClaimed: () => {
      // 取り直しで、押したボタンのある案内が消えてから、結果へ移す。
      focusAfterLoadRef.current = () => claimNoticeRef.current;
      list.reload(currentUser);
    },
  });
  /** 未保存の文書を保存する。すべて失敗したら、押したボタンへフォーカスを戻す。 */
  const handleClaimAll = async () => {
    const outcome = await handleBatchClaim();
    if (outcome === 'error') requestFocus(() => claimButtonRef.current);
  };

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
  const selectedFolder = ownedFolders.find(
    (folder) => folder.slug === folderScope.folder,
  );
  const selectedFolderTitle = selectedFolder?.title ?? folderScope.folder;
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

  /** 「猶予期間中」などの意味の説明。絞り込み中か、猶予の期間中の行があるときに添える。 */
  const expiryHint = !showFolderTree
    ? undefined
    : EXPIRY_OPTIONS.find((option) =>
        folderScope.expiry
          ? option.value === folderScope.expiry
          : option.value === 'grace' &&
            filteredItems.some((doc) => formatGraceNote(doc.expiresAt)),
      );

  const {
    selectedIds,
    selectedDocs,
    toggle: handleToggleSelect,
    toggleAll: handleToggleSelectAll,
    clear: clearSelection,
  } = useDocumentSelection(currentData, filteredItems);

  /** ページを移る。選択は持ち越さず、画面の先頭の見出しへフォーカスを移す。 */
  const handlePageChange = (page: number) => {
    clearSelection();
    changePage(page);
    requestFocus(withoutScroll(() => headingRef.current));
  };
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
   * @param focusTarget - 取り直した後に、フォーカスを移す先。
   * @param message - 完了の表示の文言。一部だけが済んだ場合は、省略して表示しない。
   * @param move - ページを移る場合の指定。
   */
  const refreshAfterChange = (
    focusTarget: FocusTarget,
    message?: string,
    move?: Parameters<typeof list.reload>[1],
  ) => {
    focusAfterLoadRef.current = focusTarget;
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
   * @param focusTarget - 取り直した後に、フォーカスを移す先。
   * @param removedCount - 削除した文書の数。
   * @param message - 完了の表示の文言。
   */
  const refreshAfterRemoval = (
    focusTarget: FocusTarget,
    removedCount: number,
    message: string,
  ) => {
    const nextPage = pageAfterRemoval(
      currentPage,
      items.length,
      removedCount,
      hasNext,
    );
    refreshAfterChange(
      focusTarget,
      message,
      nextPage === currentPage
        ? undefined
        : { from: list.view, page: nextPage },
    );
  };

  /**
   * 一括の操作のモーダルを閉じる。1 件以上の操作が済んでいる場合は、一覧を取り直し、押したボタンへフォーカスを戻す。
   *
   * @param kind - 操作の種類。
   * @param hasChanges - 1 件以上の操作が済んでいるか。
   */
  const closeBulkAction = (kind: BulkAction['kind'], hasChanges: boolean) => {
    if (hasChanges) {
      refreshAfterChange(bulkActionTarget(kind));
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
    <div className="space-y-4 sm:space-y-6">
      <p role="status" data-testid="row-action-status" className="sr-only">
        {rowActionMessage}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="scroll-mt-20 text-2xl font-bold tracking-tight text-heading outline-none sm:text-3xl"
        >
          {activeTab === 'mine' ? 'マイ文書' : '公開文書'}
        </h1>

        <a href="/" className={buttonClass('secondary')}>
          ＋ 文書を公開
        </a>
      </div>

      <div
        className={
          showFolderTree
            ? 'grid gap-4 min-[900px]:grid-cols-[14rem_minmax(0,1fr)] min-[900px]:gap-6'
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
        <div className="min-w-0 space-y-4 sm:space-y-6">
          <div className="flex flex-col gap-3 border-b border-line pb-3 sm:flex-row sm:items-center sm:justify-between">
            {showFolderTree && (
              <div className="flex items-center gap-2">
                {EXPIRY_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => {
                      keepFocusAfterLoad();
                      handleExpiryChange(option.value);
                    }}
                    disabled={isLoading}
                    aria-pressed={folderScope.expiry === option.value}
                    title={option.hint}
                    className={compactButtonClass(
                      folderScope.expiry === option.value ? 'warning' : 'muted',
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex flex-1 items-center gap-2 sm:ml-auto sm:max-w-sm">
              <div className="relative min-w-0 flex-1">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                  <SearchIcon className="size-3.5 text-fg-subtle" />
                </div>
                <input
                  ref={searchRef}
                  type="search"
                  placeholder="このページ内を絞り込み..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className={`w-full rounded-control border border-line-strong bg-surface py-1.5 pr-3 pl-8 text-xs text-fg outline-focus placeholder:text-fg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 ${TOUCH_TARGET_CLASS}`}
                />
              </div>
              {canFilterByTag && (
                <button
                  ref={tagFilterButtonRef}
                  type="button"
                  onClick={() => setActiveModal({ kind: 'tagFilter' })}
                  aria-label={
                    isTagActive
                      ? `タグで絞り込む(${tagFilterCount} 件選択中)`
                      : 'タグで絞り込む'
                  }
                  title="タグで絞り込む"
                  className={compactButtonClass(
                    isTagActive ? 'accent' : 'muted',
                  )}
                >
                  <FilterIcon className="size-4" />
                  {isTagActive && <span>{tagFilterCount}</span>}
                </button>
              )}
            </div>
          </div>

          {expiryHint && (
            <p className="text-xs text-fg-muted">
              {expiryHint.label}: {expiryHint.hint}
            </p>
          )}

          <TagFilterChips
            filter={tagFilter}
            onChange={handleTagFilterApply}
            openerRef={tagFilterButtonRef}
          />

          {isFolderActive && (
            <FolderScopeBar
              title={selectedFolderTitle}
              scope={folderScope}
              disabled={isLoading}
              onChange={(next) => {
                if (next.folder) keepFocusAfterLoad();
                else focusHeading();
                handleFolderScopeChange(next);
              }}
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
            <div className="flex items-center justify-between gap-3 rounded-surface border border-danger/40 bg-danger/10 p-4 text-sm text-danger">
              <span role="alert" className="min-w-0 wrap-anywhere">
                {errorMessage}
              </span>
              <button
                ref={retryRef}
                type="button"
                onClick={() => {
                  // 失敗すれば「再試行」が残り、成功すれば無くなる。
                  focusAfterLoadRef.current = () =>
                    retryRef.current ?? headingRef.current;
                  list.reload();
                }}
                className={compactButtonClass('default')}
              >
                再試行
              </button>
            </div>
          )}

          {claimNotice && (
            <div
              className={`flex items-center justify-between gap-3 rounded-surface border p-4 text-xs ${
                claimNotice.type === 'success'
                  ? 'border-success/40 bg-success/10 text-success'
                  : 'border-danger/40 bg-danger/10 text-danger'
              }`}
            >
              <span
                ref={claimNoticeRef}
                role={claimNotice.type === 'success' ? 'status' : 'alert'}
                tabIndex={-1}
                className="outline-none"
              >
                {claimNotice.message}
              </span>
              <button
                type="button"
                onClick={() => {
                  dismissClaimNotice();
                  focusHeading();
                }}
                aria-label="アカウント保存の結果を閉じる"
                className={NOTICE_CLOSE_CLASS}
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
                onClick={() => {
                  setCompletionNotice(null);
                  focusHeading();
                }}
                aria-label="操作の結果を閉じる"
                className={NOTICE_CLOSE_CLASS}
              >
                <CloseSvg />
              </button>
            </div>
          )}

          {activeTab === 'mine' && currentUser && unclaimedDocs.length > 0 && (
            <UnclaimedBanner
              documents={unclaimedDocs}
              isClaiming={isClaimingAll}
              onClaimAll={() => void handleClaimAll()}
              buttonRef={claimButtonRef}
            />
          )}

          {activeTab === 'mine' &&
            !currentUser &&
            errorMessage === null &&
            items.length > 0 && <SignedOutNotice />}

          {!isListSettled ? (
            <DocumentListSkeleton />
          ) : isDataStale ? null : items.length === 0 && currentPage > 1 ? (
            <NoPageItems
              reasonRef={reasonRef}
              onFirstPage={() => handlePageChange(1)}
            />
          ) : items.length === 0 ? (
            <DocumentListEmptyState
              isMine={activeTab === 'mine'}
              isSignedIn={currentUser !== null}
              isTagActive={isTagActive}
              activeExpiry={isExpiryActive ? folderScope.expiry : ''}
              isFolderActive={isFolderActive}
              includesDescendants={folderScope.descendants}
              hasChildFolders={ownedFolders.some(
                (folder) => folder.parentId === selectedFolder?.id,
              )}
              reasonRef={reasonRef}
              onClearTagFilter={() => {
                handleTagFilterApply(EMPTY_TAG_FILTER);
                focusHeading();
              }}
              onToggleExpiry={(expiry) => {
                handleExpiryChange(expiry);
                focusHeading();
              }}
            />
          ) : filteredItems.length === 0 ? (
            <NoSearchMatch
              query={searchQuery}
              reasonRef={reasonRef}
              onClear={() => {
                setSearchQuery('');
                requestFocus(() => searchRef.current);
              }}
            />
          ) : (
            <div ref={listRef} className="flex flex-col">
              <BulkActionBar
                selectedCount={selectedDocs.length}
                visibleCount={filteredItems.length}
                canManage={canManageSelected}
                manageDisabledReason="管理できない文書が含まれているため、整理、延長、削除はできません。"
                downloadProgress={downloadProgress}
                notice={bulkNotice}
                onToggleAll={handleToggleSelectAll}
                onClear={() => {
                  clearSelection();
                  requestFocus(withoutScroll(() => toggleAllRef.current));
                }}
                onDownload={async () => {
                  await downloadSelected(selectedDocs);
                  requestFocus(bulkActionTarget('bulkDownload'));
                }}
                onOrganize={openBulkOrganize}
                onRenew={openBulkRenew}
                onDelete={openBulkDelete}
                onDismissNotice={() => {
                  dismissBulkNotice();
                  requestFocus(withoutScroll(() => toggleAllRef.current));
                }}
                toggleAllRef={toggleAllRef}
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
            </div>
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
              rowMenuTarget(activeModal.document.id),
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
              rowMenuTarget(activeModal.document.id),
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
          onClose={(hasChanges) =>
            closeBulkAction(activeModal.kind, hasChanges)
          }
          onCompleted={() =>
            refreshAfterChange(
              toggleAllTarget,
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
          onClose={(hasChanges) =>
            closeBulkAction(activeModal.kind, hasChanges)
          }
          onCompleted={() =>
            refreshAfterChange(
              toggleAllTarget,
              `${activeModal.documents.length} 件の文書を延長しました。`,
            )
          }
        />
      )}
      {activeModal?.kind === 'bulkDelete' && (
        <BulkDeleteModal
          documents={activeModal.documents}
          apiBaseUrl={apiBaseUrl}
          onClose={(hasChanges) =>
            closeBulkAction(activeModal.kind, hasChanges)
          }
          onCompleted={() =>
            refreshAfterRemoval(
              toggleAllTarget,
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
                rowMenuTarget(activeModal.document.id),
                `「${activeModal.document.title}」を整理しました。`,
              )
            }
          />
        )}
    </div>
  );
};
