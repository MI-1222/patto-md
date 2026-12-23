import React, {
  useRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useTransition,
} from 'react';
import {
  EXPIRATION_APPROACHING_DAYS,
  EXPIRATION_GRACE_PERIOD_DAYS,
  type AuthUser,
  type DocumentListItem,
  type DocumentListResponse,
} from '@patto-md/shared';
import { claimDocument, fetchDocuments, getApiBaseUrl } from '../../lib/api';
import { fetchCurrentUserShared } from '../../lib/api/sharedSessionRequests';
import {
  getMyDocumentIds,
  removeMyDocumentId,
} from '../../lib/storage/myDocuments';
import {
  getDocumentTokens,
  removeDocumentTokens,
} from '../../lib/storage/tokens';
import { DOCUMENT_LIST_URL_CHANGED_EVENT } from '../../lib/documents/headerNav';
import { getPreferredScrollBehavior } from '../../lib/ui/scrollBehavior';
import { clearTagCandidates } from '../../lib/documents/tagCandidateCache';
import {
  EMPTY_TAG_FILTER,
  isTagFilterActive,
  parseTagFilterQuery,
  tagFilterToQuery,
  type TagFilterState,
} from '../../lib/documents/tagFilter';
import {
  applyDocumentListState,
  pageAfterRemoval,
  parseDocumentListUrl,
  type DocumentListExpiry,
} from '../../lib/documents/listUrl';
import {
  buildOwnedFolderRows,
  findAncestorIds,
} from '../../lib/folders/ownedFolders';
import {
  describeBulkDownload,
  downloadDocumentsArchive,
} from '../../lib/documents/bulkDownload';
import { saveBlob } from '../../lib/download/saveBlob';
import {
  FilterIcon,
  FolderIcon,
  SearchIcon,
  UserCheckIcon,
} from '../svg/ActionIcons';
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
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';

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

/** 一覧の対象の種別。`mine` は自分の文書だけに絞った一覧で、URL の `mine=1` に対応する。 */
export type DocumentTab = 'all' | 'mine';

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

/** 自分の文書の絞り込み(フォルダと有効期限の状態)。 */
interface FolderScope extends FolderTarget {
  /** 有効期限の状態での絞り込み。絞り込まないなら空。 */
  expiry: DocumentListExpiry;
}

/** 初期データを持たない場合の、全体一覧の仮の内容。 */
const EMPTY_LIST: DocumentListResponse = {
  items: [],
  page: 1,
  limit: 12,
  hasNext: false,
};

/** フォルダにも有効期限の状態にも絞り込まない状態。 */
const NO_FOLDER_SCOPE: FolderScope = {
  folder: '',
  descendants: false,
  expiry: '',
};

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
    hint: `有効期限を過ぎて ${EXPIRATION_GRACE_PERIOD_DAYS} 日以内の文書。再公開すると回収できます。`,
  },
];

/**
 * 一覧を取得したときの絞り込みを表す鍵を作る。いまの絞り込みと違えば、取り直す。
 *
 * @param tag - タグの絞り込みの式。
 * @param scope - フォルダでの絞り込み。
 * @returns 絞り込みを区別する文字列。
 */
function makeListKey(tag: string, scope: FolderScope): string {
  return `${tag}\u0000${scope.folder}\u0000${scope.folder && scope.descendants ? 'tree' : 'self'}\u0000${scope.expiry}`;
}

/**
 * URLクエリパラメータと、自分の文書のみの絞り込み・ページ番号・タグとフォルダの絞り込みの状態を同期する。
 *
 * @param tab - 一覧の対象の種別。`mine` なら `mine=1` を付ける。
 * @param page - 現在のページ番号。
 * @param tagQuery - タグの絞り込みの式(`tag` パラメータの値)。空なら `tag` パラメータを消す。
 * @param scope - フォルダでの絞り込み。`mine` のときだけ URL へ載せる。
 * @param mode - 履歴の扱い。既定は新しい項目を積む。`replace` なら今の項目を置き換える。
 */
function syncUrlState(
  tab: DocumentTab,
  page: number,
  tagQuery = '',
  scope: FolderScope = NO_FOLDER_SCOPE,
  mode: 'push' | 'replace' = 'push',
): void {
  if (typeof window === 'undefined') return;

  const params = applyDocumentListState(
    new URLSearchParams(window.location.search),
    {
      mine: tab === 'mine',
      page,
      tag: tagQuery,
      folder: scope.folder,
      descendants: scope.descendants,
      expiry: scope.expiry,
    },
  );
  const queryString = params.toString();
  const newUrl = `${window.location.pathname}${queryString ? `?${queryString}` : ''}`;
  if (mode === 'replace') {
    window.history.replaceState(null, '', newUrl);
  } else {
    window.history.pushState(null, '', newUrl);
  }
  // ヘッダーの強調を、書き換えた URL に合わせさせる。
  window.dispatchEvent(new Event(DOCUMENT_LIST_URL_CHANGED_EVENT));
}

/**
 * ドキュメント一覧画面のメインインタラクティブコンポーネント。
 *
 * 全体公開ドキュメントと、自分の文書だけへの絞り込み(URL の `mine=1` と同期する)の切り替え、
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
  /** 初期データが無く、マウント後に API から取得するか。 */
  const needsInitialLoad = initialData === undefined;
  const initialMine =
    initialMineProp ??
    (needsInitialLoad && typeof window !== 'undefined'
      ? parseDocumentListUrl(window.location.search).mine
      : false);
  const [activeTab, setActiveTab] = useState<DocumentTab>(
    initialMine ? 'mine' : 'all',
  );
  const [currentPage, setCurrentPage] = useState<number>(
    initialData?.page ?? 1,
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [myDocumentIds, setMyDocumentIds] = useState<string[]>([]);
  // 自分の文書で開くときは、マウント直後に読み込むため、最初から読み込み中として描画する。
  const [isLoading, setIsLoading] = useState<boolean>(
    initialMine || needsInitialLoad,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** タグの絞り込みの状態。URL の `tag` と同期する。 */
  const [tagFilter, setTagFilter] = useState<TagFilterState>(EMPTY_TAG_FILTER);
  /**
   * 全体の一覧を取得したときのタグの式。いまの絞り込みと違えば、取り直す。
   * 自分の文書で開いた直後は、全体の一覧を取得していないため `null` とする。
   */
  const [allDataTag, setAllDataTag] = useState<string | null>(
    initialMine || needsInitialLoad ? null : '',
  );
  /** 最後に始めた一覧の取得の番号。古い取得の結果を捨てるために使う。 */
  const latestRequestRef = useRef(0);
  /** 自分の文書の一覧を取得したときの、タグとフォルダの絞り込みを表す鍵。 */
  const [mineDataKey, setMineDataKey] = useState<string>('');
  /** 自分の文書のフォルダでの絞り込み。URL の `folder`、`descendants` と同期する。 */
  const [folderScope, setFolderScope] = useState<FolderScope>(NO_FOLDER_SCOPE);
  /** 左のツリーで開いているフォルダの ID。 */
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(
    () => new Set(),
  );
  /** いまの絞り込みの、API へ渡す式。絞り込んでいなければ空。 */
  const tagQuery = tagFilterToQuery(tagFilter);

  // ブラウザのタブに出る題名を、一覧の対象に合わせる。
  useEffect(() => {
    document.title =
      activeTab === 'mine'
        ? 'マイ文書 - patto-md'
        : '公開ドキュメント一覧 - patto-md';
  }, [activeTab]);

  /** 非同期の処理の完了後に参照する、いまの一覧の対象と絞り込み。 */
  const currentListRef = useRef({
    activeTab,
    currentPage,
    tagQuery,
    folderScope,
  });
  useEffect(() => {
    currentListRef.current = { activeTab, currentPage, tagQuery, folderScope };
  }, [activeTab, currentPage, tagQuery, folderScope]);

  const [currentUser, setCurrentUser] = useState<AuthUser | null>(
    initialUser ?? null,
  );

  /** 一括の操作のために選択している文書の ID。 */
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  /** 開いているモーダル。開いていなければ `null`。 */
  const [activeModal, setActiveModal] = useState<ActiveModal | null>(null);
  /** 一括のダウンロードの進捗。処理中でなければ `null`。 */
  const [downloadProgress, setDownloadProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  /** 一括の操作の結果の案内。無ければ `null`。 */
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);

  // 覚えているタグの候補は、ログイン中のユーザーが変わったときに捨てる。
  const currentUserKey = currentUser
    ? `${currentUser.provider}:${currentUser.providerUserId}`
    : '';
  useEffect(() => {
    clearTagCandidates();
  }, [currentUserKey]);
  const [allData, setAllData] = useState<DocumentListResponse>(
    initialData ?? EMPTY_LIST,
  );
  const [mineData, setMineData] = useState<DocumentListResponse | null>(null);
  const [unclaimedDocs, setUnclaimedDocs] = useState<DocumentListItem[]>([]);
  const [isClaimingAll, setIsClaimingAll] = useState<boolean>(false);
  const [claimNotice, setClaimNotice] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [, startTransition] = useTransition();

  /**
   * ドキュメント一覧データを API から取得する。
   *
   * 選択中のタブ種別に応じて以下の通りデータを取得・反映する。
   * - `all`: 全体公開ドキュメントをページ単位で取得する。
   * - `mine` (ログイン時): アカウント所有ドキュメントをページ単位で取得し、同時にローカルストレージ内の未統合ドキュメントを検出する。
   * - `mine` (未ログイン時): ローカルストレージに保持されたドキュメント ID 群から一覧を取得する。
   *
   * @param tab - 表示対象のタブ種別。
   * @param page - 取得対象のページ番号。
   * @param targetIds - 絞り込み対象のドキュメント ID 群。
   * @param user - ログイン中ユーザー情報(任意)。
   * @param tag - タグの絞り込みの式(空なら絞り込まない)。
   * @param scope - フォルダでの絞り込み。ログイン中の自分の文書でだけ使う。
   */
  const loadDocuments = useCallback(
    async (
      tab: DocumentTab,
      page: number,
      targetIds: string[],
      user?: AuthUser | null,
      tag = '',
      scope: FolderScope = NO_FOLDER_SCOPE,
    ) => {
      const listKey = makeListKey(tag, scope);
      // 後から始めた取得があれば、この取得の結果は捨てる (応答が追い越されても、新しい絞り込みの結果を残す)。
      latestRequestRef.current += 1;
      const requestId = latestRequestRef.current;
      const isLatest = () => requestId === latestRequestRef.current;
      setIsLoading(true);
      setErrorMessage(null);

      try {
        if (tab === 'mine') {
          const activeUser =
            user !== undefined ? user : await fetchCurrentUserShared();
          if (user === undefined) {
            setCurrentUser(activeUser);
          }
          if (!isLatest()) return;

          if (activeUser) {
            const mineResult = await fetchDocuments({
              page,
              limit: 12,
              mine: true,
              tag,
              folder: scope.folder || undefined,
              descendants: scope.descendants,
              expiry: scope.expiry || undefined,
              baseUrl: apiBaseUrl,
            });
            if (!isLatest()) return;
            setMineData(mineResult.data);
            setMineDataKey(listKey);

            if (targetIds.length > 0) {
              try {
                const allMineResult = await fetchDocuments({
                  page: 1,
                  limit: 100,
                  mine: true,
                  baseUrl: apiBaseUrl,
                });
                const ownedIdSet = new Set(
                  allMineResult.data.items.map((item) => item.id),
                );
                const unclaimedIds = targetIds.filter(
                  (id) => !ownedIdSet.has(id),
                );

                if (unclaimedIds.length > 0) {
                  const localResult = await fetchDocuments({
                    page: 1,
                    limit: 50,
                    ids: unclaimedIds,
                    baseUrl: apiBaseUrl,
                  });
                  if (!isLatest()) return;
                  setUnclaimedDocs(localResult.data.items);
                } else {
                  setUnclaimedDocs([]);
                }
              } catch {
                setUnclaimedDocs([]);
              }
            } else {
              setUnclaimedDocs([]);
            }
          } else {
            setUnclaimedDocs([]);
            if (targetIds.length === 0) {
              setMineData({
                items: [],
                page: 1,
                limit: 12,
                hasNext: false,
              });
              setMineDataKey(listKey);
              setIsLoading(false);
              return;
            }

            const result = await fetchDocuments({
              page,
              limit: 12,
              ids: targetIds,
              tag,
              baseUrl: apiBaseUrl,
            });
            if (!isLatest()) return;
            setMineData(result.data);
            setMineDataKey(listKey);
          }
        } else {
          setUnclaimedDocs([]);
          const result = await fetchDocuments({
            page,
            limit: 12,
            tag,
            baseUrl: apiBaseUrl,
          });
          if (!isLatest()) return;
          setAllData(result.data);
          setAllDataTag(tag);
        }
      } catch (error) {
        if (!isLatest()) return;
        console.error('ドキュメント一覧読み込みエラー:', error);
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'ドキュメント一覧の取得に失敗しました。',
        );
      } finally {
        if (isLatest()) setIsLoading(false);
      }
    },
    [apiBaseUrl],
  );

  /** ローカルストレージ内の未保存ドキュメントをログイン中のアカウントに一括統合する。 */
  const handleBatchClaim = async () => {
    if (!currentUser || unclaimedDocs.length === 0 || isClaimingAll) {
      return;
    }

    setIsClaimingAll(true);
    setClaimNotice(null);

    let successCount = 0;
    let failCount = 0;

    for (const doc of unclaimedDocs) {
      const tokens = getDocumentTokens(doc.id);
      const editToken = tokens?.editToken;
      if (!editToken) {
        failCount += 1;
        continue;
      }

      try {
        await claimDocument(doc.id, editToken, apiBaseUrl);
        successCount += 1;
      } catch (err) {
        console.error(`ドキュメント ${doc.id} の統合に失敗。`, err);
        failCount += 1;
      }
    }

    setIsClaimingAll(false);

    if (successCount > 0) {
      setClaimNotice({
        type: 'success',
        message: `${successCount}件のドキュメントをアカウントに保存しました。${
          failCount > 0 ? `(${failCount}件は保存に失敗)` : ''
        }`,
      });
      // 統合の処理中に絞り込みが変わっていることがあるため、押した時点ではなく、いまの状態で取り直す。
      const latest = currentListRef.current;
      loadDocuments(
        latest.activeTab,
        latest.currentPage,
        myDocumentIds,
        currentUser,
        latest.tagQuery,
        latest.folderScope,
      );
    } else {
      setClaimNotice({
        type: 'error',
        message: 'ドキュメントのアカウント保存に失敗しました。',
      });
    }
  };

  useEffect(() => {
    const ids = getMyDocumentIds();
    setMyDocumentIds(ids);

    const params = new URLSearchParams(window.location.search);
    const parsed = parseDocumentListUrl(window.location.search);
    const targetTag = parseTagFilterQuery(parsed.tag);
    const targetTagQuery = parsed.tag;
    const targetTab: DocumentTab = parsed.mine ? 'mine' : 'all';
    const targetPage = parsed.page;
    const targetScope: FolderScope = {
      folder: parsed.folder,
      descendants: parsed.descendants,
      expiry: parsed.expiry,
    };

    // 旧形式の `tab` は、履歴を増やさず `mine` の形へ書き換える。
    if (params.has('tab')) {
      syncUrlState(
        targetTab,
        targetPage,
        targetTagQuery,
        targetScope,
        'replace',
      );
    }

    // 自分の文書の読み込みは、初期ユーザーが無ければ自らユーザーを取得して反映するため、ここでは取得しない。
    if (initialUser !== undefined) {
      setCurrentUser(initialUser);
    } else if (targetTab !== 'mine') {
      fetchCurrentUserShared()
        .then((user) => {
          setCurrentUser(user);
        })
        .catch((error) => {
          console.warn(
            'ログイン状態の取得に失敗。未ログインとして扱う。',
            error,
          );
          setCurrentUser(null);
        });
    }

    setTagFilter(targetTag);
    setFolderScope(targetScope);
    if (
      needsInitialLoad ||
      targetTab !== 'all' ||
      targetPage !== initialData.page ||
      targetTagQuery
    ) {
      setActiveTab(targetTab);
      setCurrentPage(targetPage);
      loadDocuments(
        targetTab,
        targetPage,
        ids,
        initialUser,
        targetTagQuery,
        targetScope,
      );
    }
  }, [initialData?.page, needsInitialLoad, initialUser, loadDocuments]);

  useEffect(() => {
    const handlePopState = () => {
      const parsed = parseDocumentListUrl(window.location.search);
      const targetTag = parseTagFilterQuery(parsed.tag);
      const targetTab: DocumentTab = parsed.mine ? 'mine' : 'all';
      const targetPage = parsed.page;
      const targetScope: FolderScope = {
        folder: parsed.folder,
        descendants: parsed.descendants,
        expiry: parsed.expiry,
      };

      setActiveTab(targetTab);
      setCurrentPage(targetPage);
      setTagFilter(targetTag);
      setFolderScope(targetScope);
      const ids = getMyDocumentIds();
      loadDocuments(
        targetTab,
        targetPage,
        ids,
        undefined,
        tagFilterToQuery(targetTag),
        targetScope,
      );
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [loadDocuments]);

  /**
   * 「自分の文書のみ」の切り替え時のハンドラー関数。
   *
   * 一覧の読み込み中は、取り直しの要否を古いデータで判断してしまうため、切り替えのボタンを無効にして呼ばせない。
   *
   * @param tab - 切り替え先の種別。
   */
  const handleTabChange = useCallback(
    (tab: DocumentTab) => {
      if (tab === activeTab) return;
      setActiveTab(tab);
      setCurrentPage(1);
      // 切り替えでは、フォルダの絞り込みを外す (フォルダは自分の文書のみの中の絞り込み)。
      setFolderScope(NO_FOLDER_SCOPE);
      syncUrlState(tab, 1, tagQuery, NO_FOLDER_SCOPE);

      if (tab === 'mine') {
        // 表示するデータが 1 ページ目でない、または別の絞り込みで取得したものなら取り直す (「すべて」と同じ扱い)。
        if (
          mineData === null ||
          mineData.page !== 1 ||
          mineDataKey !== makeListKey(tagQuery, NO_FOLDER_SCOPE)
        ) {
          startTransition(() => {
            loadDocuments(
              'mine',
              1,
              myDocumentIds,
              undefined,
              tagQuery,
              NO_FOLDER_SCOPE,
            );
          });
        }
      } else {
        if (allData.page !== 1 || allDataTag !== tagQuery) {
          startTransition(() => {
            loadDocuments('all', 1, myDocumentIds, undefined, tagQuery);
          });
        }
      }
    },
    [
      activeTab,
      allData.page,
      allDataTag,
      mineData,
      mineDataKey,
      myDocumentIds,
      tagQuery,
      loadDocuments,
    ],
  );

  /**
   * ページネーション変更時のハンドラー関数。
   *
   * @param newPage - 移動先のページ番号。
   */
  const handlePageChange = useCallback(
    (newPage: number) => {
      if (newPage === currentPage || newPage < 1) return;
      setCurrentPage(newPage);
      syncUrlState(activeTab, newPage, tagQuery, folderScope);
      window.scrollTo({ top: 0, behavior: getPreferredScrollBehavior() });

      startTransition(() => {
        loadDocuments(
          activeTab,
          newPage,
          myDocumentIds,
          undefined,
          tagQuery,
          folderScope,
        );
      });
    },
    [
      activeTab,
      currentPage,
      folderScope,
      myDocumentIds,
      tagQuery,
      loadDocuments,
    ],
  );

  /**
   * タグの絞り込みを確定する。1 ページ目へ戻り、URL の `tag` を更新して、一覧を取り直す。
   *
   * @param next - 新しい絞り込みの状態。
   */
  const handleTagFilterApply = useCallback(
    (next: TagFilterState) => {
      const nextQuery = tagFilterToQuery(next);
      // 閉じるのは、タグの絞り込みのモーダルだけ。
      setActiveModal((current) =>
        current?.kind === 'tagFilter' ? null : current,
      );
      setTagFilter(next);
      setCurrentPage(1);
      syncUrlState(activeTab, 1, nextQuery, folderScope);
      startTransition(() => {
        loadDocuments(
          activeTab,
          1,
          myDocumentIds,
          undefined,
          nextQuery,
          folderScope,
        );
      });
    },
    [activeTab, folderScope, myDocumentIds, loadDocuments],
  );

  /**
   * 自分の文書の絞り込みを入れ替える。1 ページ目へ戻り、URL を更新して、一覧を取り直す。
   *
   * @param scope - 新しい絞り込み。今と同じなら何もしない。
   */
  const applyScope = useCallback(
    (scope: FolderScope) => {
      if (
        scope.folder === folderScope.folder &&
        scope.descendants === folderScope.descendants &&
        scope.expiry === folderScope.expiry
      ) {
        return;
      }
      setFolderScope(scope);
      setCurrentPage(1);
      syncUrlState(activeTab, 1, tagQuery, scope);
      startTransition(() => {
        loadDocuments(activeTab, 1, myDocumentIds, undefined, tagQuery, scope);
      });
    },
    [activeTab, folderScope, myDocumentIds, tagQuery, loadDocuments],
  );

  /**
   * フォルダでの絞り込みを変える。1 ページ目へ戻り、URL の `folder`、`descendants` を更新して、一覧を取り直す。
   *
   * 有効期限の状態での絞り込みは、そのまま引き継ぐ。
   *
   * @param next - 新しい絞り込み。`folder` が空なら、フォルダで絞り込まない。
   */
  const handleFolderScopeChange = useCallback(
    (next: FolderTarget) => {
      applyScope({
        folder: next.folder,
        descendants: next.folder ? next.descendants : false,
        expiry: folderScope.expiry,
      });
    },
    [applyScope, folderScope.expiry],
  );

  /**
   * 有効期限の状態での絞り込みを変える。同じ値を選ぶと解除する。フォルダでの絞り込みは引き継ぐ。
   *
   * @param next - 選んだ状態。
   */
  const handleExpiryChange = useCallback(
    (next: Exclude<DocumentListExpiry, ''>) => {
      applyScope({
        ...folderScope,
        expiry: folderScope.expiry === next ? '' : next,
      });
    },
    [applyScope, folderScope],
  );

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

  /** 現在選択中のタブに応じたドキュメントレスポンスデータ。 */
  const currentData = activeTab === 'all' ? allData : mineData;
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

  /** 選択 (`selectedIds`) を最後に整理した時点の、一覧のレスポンス。 */
  const [selectionData, setSelectionData] = useState(currentData);

  // 一覧から外れた文書 (ページや絞り込みの切り替え) は、描画の途中で選択から外す。
  // 比較には `items` を使わない。レスポンスが無い間は描画ごとに別の空配列になり、更新が止まらないため。
  if (selectionData !== currentData) {
    setSelectionData(currentData);
    const listedIds = new Set(items.map((doc) => doc.id));
    setSelectedIds((previous) => {
      const next = new Set([...previous].filter((id) => listedIds.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }

  /** 一覧に出ていて、選択している文書。検索で隠れた文書は含めない。 */
  const selectedDocs = filteredItems.filter((doc) => selectedIds.has(doc.id));
  /** 選択した文書をすべて、このブラウザから管理 (整理、再公開、削除) できるか。 */
  const canManageSelected = selectedDocs.every((doc) =>
    canManageDocument(doc.id),
  );

  /** 文書の選択を切り替える。 */
  const handleToggleSelect = (documentId: string) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (!next.delete(documentId)) next.add(documentId);
      return next;
    });
  };

  /** 一覧の文書をすべて選ぶ。すべて選んでいる場合は、すべて解除する。 */
  const handleToggleSelectAll = () => {
    setSelectedIds(
      selectedDocs.length === filteredItems.length
        ? new Set()
        : new Set(filteredItems.map((doc) => doc.id)),
    );
  };

  /** 選択した文書を、zip にまとめてダウンロードする。 */
  const handleBulkDownload = async () => {
    if (downloadProgress !== null || selectedDocs.length === 0) return;
    setBulkNotice(null);
    setDownloadProgress({ completed: 0, total: selectedDocs.length });
    try {
      const result = await downloadDocumentsArchive(
        selectedDocs,
        getApiBaseUrl(),
        (completed, total) => setDownloadProgress({ completed, total }),
      );
      if (result.archive) {
        saveBlob(result.archive.blob, result.archive.fileName);
      }
      setBulkNotice(describeBulkDownload(result, selectedDocs.length));
    } catch (error) {
      console.error('一括のダウンロードに失敗。', error);
      setBulkNotice(
        'ダウンロードに失敗しました。時間をおいて、もう一度お試しください。',
      );
    } finally {
      setDownloadProgress(null);
    }
  };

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
  /**
   * 文書を削除した後に、一覧を開き直す。
   *
   * 2 ページ目以降で、いまのページの文書をすべて削除したときは、空のページに着かないよう、URL を 1 ページ前へ戻す。
   *
   * @param removedCount - 削除した文書の数。
   */
  const reloadAfterRemoval = (removedCount: number) => {
    const nextPage = pageAfterRemoval(
      currentPage,
      items.length,
      removedCount,
      hasNext,
    );
    if (nextPage !== currentPage) {
      syncUrlState(activeTab, nextPage, tagQuery, folderScope, 'replace');
    }
    window.location.reload();
  };

  /** 一括の操作のモーダルを閉じる。1 件以上の操作が済んでいる場合は、一覧を取り直す。 */
  const closeBulkAction = (hasChanges: boolean) => {
    setActiveModal(null);
    if (hasChanges) window.location.reload();
  };

  /**
   * 表示中のデータが、いまの絞り込みで取得したものではないか。
   * 絞り込みの取得に失敗したとき、絞り込み前の古い一覧を、絞り込み中の表示として残さないために使う。
   */
  const isDataStale =
    activeTab === 'all'
      ? allDataTag !== tagQuery
      : mineDataKey !== makeListKey(tagQuery, folderScope);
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
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-neutral-100 sm:text-3xl">
            {activeTab === 'mine' ? 'マイ文書' : '公開ドキュメント一覧'}
          </h1>
        </div>

        <a
          href="/"
          className="inline-flex items-center justify-center self-start rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-500 focus:ring-2 focus:ring-blue-400 focus:outline-none"
        >
          ＋ 新規ドキュメントを公開
        </a>
      </div>

      <div
        className={
          showFolderTree
            ? 'grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]'
            : undefined
        }
      >
        {showFolderTree && (
          <aside className="max-h-72 overflow-y-auto lg:max-h-none">
            <OwnedFolderTree
              rows={ownedFolderRows}
              status={ownedFoldersStatus}
              selectedSlug={folderScope.folder}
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
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  handleTabChange(activeTab === 'mine' ? 'all' : 'mine')
                }
                disabled={isLoading}
                aria-pressed={activeTab === 'mine'}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-wait ${
                  activeTab === 'mine'
                    ? 'border-blue-500/50 bg-blue-500/10 text-blue-300'
                    : 'border-neutral-800 bg-neutral-900/60 text-neutral-400 hover:text-neutral-200'
                }`}
              >
                自分の文書のみ
              </button>
              {showFolderTree &&
                EXPIRY_OPTIONS.map((option) => (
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

            <div className="flex flex-1 items-center gap-2 sm:max-w-sm">
              <div className="relative min-w-0 flex-1">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
                  <SearchIcon className="size-3.5 text-neutral-500" />
                </div>
                <input
                  type="search"
                  placeholder="タイトルで絞り込み..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded-lg border border-neutral-800 bg-neutral-900/60 py-1.5 pr-3 pl-8 text-xs text-neutral-200 placeholder:text-neutral-500 focus:border-blue-500 focus:outline-none"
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
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-lg border border-blue-500/50 bg-blue-500/10 py-1 pr-1 pl-2.5 text-blue-300">
                <span>フォルダ: {selectedFolderTitle}</span>
                <button
                  type="button"
                  onClick={() =>
                    handleFolderScopeChange({ folder: '', descendants: false })
                  }
                  aria-label="フォルダの絞り込みを解除"
                  className="rounded px-1 text-blue-300/80 hover:text-blue-100"
                >
                  ✕
                </button>
              </span>
              <button
                type="button"
                onClick={() =>
                  handleFolderScopeChange({
                    folder: folderScope.folder,
                    descendants: !folderScope.descendants,
                  })
                }
                disabled={isLoading}
                aria-pressed={folderScope.descendants}
                className={`inline-flex items-center rounded-lg border px-2.5 py-1 transition-colors disabled:cursor-wait ${
                  folderScope.descendants
                    ? 'border-blue-500/50 bg-blue-500/10 text-blue-300'
                    : 'border-neutral-800 bg-neutral-900/60 text-neutral-400 hover:text-neutral-200'
                }`}
              >
                子孫のフォルダも含める
              </button>
              <a
                href={buildFolderPath(folderScope.folder)}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-neutral-800 bg-neutral-900/60 px-2.5 py-1 text-neutral-300 transition-colors hover:text-neutral-100 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none"
              >
                <FolderIcon className="size-3.5 text-neutral-500" />
                フォルダのページを開く
              </a>
            </div>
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
            <div className="flex items-center justify-between rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-300">
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={() =>
                  loadDocuments(
                    activeTab,
                    currentPage,
                    myDocumentIds,
                    undefined,
                    tagQuery,
                    folderScope,
                  )
                }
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
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300'
              }`}
            >
              <span>{claimNotice.message}</span>
              <button
                type="button"
                onClick={() => setClaimNotice(null)}
                className="text-neutral-400 transition-colors hover:text-neutral-200"
              >
                ✕
              </button>
            </div>
          )}

          {activeTab === 'mine' && currentUser && unclaimedDocs.length > 0 && (
            <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-4 sm:p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 rounded-lg bg-blue-500/20 p-2 text-blue-400">
                    <UserCheckIcon className="size-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="text-sm font-semibold text-neutral-100">
                      この端末で作成された未保存のドキュメント（
                      {unclaimedDocs.length}件）
                    </h2>
                    <p className="text-xs text-neutral-400">
                      このブラウザに保存されている投稿履歴をログイン中のアカウントに統合すると、他端末からも管理できるようになります。
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {unclaimedDocs.slice(0, 5).map((doc) => (
                        <a
                          key={doc.id}
                          href={`/p/${doc.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded bg-neutral-900/60 px-2 py-0.5 text-[11px] text-neutral-300 transition-colors hover:bg-neutral-800 hover:text-white"
                          title={doc.title}
                        >
                          <span className="max-w-30 truncate">{doc.title}</span>
                        </a>
                      ))}
                      {unclaimedDocs.length > 5 && (
                        <span className="self-center text-[11px] text-neutral-500">
                          他 {unclaimedDocs.length - 5} 件
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleBatchClaim}
                  disabled={isClaimingAll}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-500 focus:ring-2 focus:ring-blue-400 focus:outline-none disabled:opacity-50"
                >
                  {isClaimingAll ? (
                    <>
                      <span className="size-3 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      <span>アカウントに統合中...</span>
                    </>
                  ) : (
                    <span>すべてアカウントに保存</span>
                  )}
                </button>
              </div>
            </div>
          )}

          {isLoading ? (
            <DocumentListSkeleton />
          ) : isDataStale ? null : items.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-800 bg-neutral-900/20 p-12 text-center">
              <p className="text-sm font-medium text-neutral-300">
                {isTagActive
                  ? 'タグの条件に一致するドキュメントはありません。'
                  : isExpiryActive && folderScope.expiry === 'approaching'
                    ? '期限が近いドキュメントはありません。'
                    : isExpiryActive && folderScope.expiry === 'grace'
                      ? '猶予期間中のドキュメントはありません。'
                      : isFolderActive
                        ? 'このフォルダには、表示できるドキュメントがありません。'
                        : activeTab === 'mine'
                          ? 'このブラウザから公開されたドキュメントはありません。'
                          : '現在公開されているドキュメントはありません。'}
              </p>
              {isTagActive ? (
                <button
                  type="button"
                  onClick={() => handleTagFilterApply(EMPTY_TAG_FILTER)}
                  className="mt-3 text-xs text-blue-400 hover:underline"
                >
                  絞り込みを解除
                </button>
              ) : isExpiryActive ? (
                <button
                  type="button"
                  onClick={() =>
                    handleExpiryChange(
                      folderScope.expiry as Exclude<DocumentListExpiry, ''>,
                    )
                  }
                  className="mt-3 text-xs text-blue-400 hover:underline"
                >
                  絞り込みを解除
                </button>
              ) : isFolderActive ? (
                <p className="mt-1 text-xs text-neutral-500">
                  {folderScope.descendants
                    ? 'このフォルダと、子孫のフォルダのどちらにも文書がありません。'
                    : '子フォルダの文書は、「子孫のフォルダも含める」で表示できます。'}
                </p>
              ) : (
                <p className="mt-1 text-xs text-neutral-500">
                  {activeTab === 'mine'
                    ? 'トップページからMarkdownをドロップして公開すると、ここに履歴が表示されます。'
                    : 'Markdownファイルをドロップして最初のドキュメントを公開できます。'}
                </p>
              )}
              {activeTab === 'mine' && !isFolderActive && !isExpiryActive && (
                <>
                  <p className="mt-1 text-xs text-neutral-500">
                    {currentUser
                      ? 'アカウントに保存されたドキュメントおよびこのブラウザで作成されたドキュメントが表示されます。'
                      : '※ 投稿履歴はこのブラウザのローカルストレージに保存されます。端末やブラウザを変更すると表示されません。'}
                  </p>
                  {!currentUser && (
                    <div className="mt-4 flex items-center gap-3">
                      <a
                        href={buildOAuthLoginUrl(
                          getApiBaseUrl(),
                          'github',
                          typeof window !== 'undefined'
                            ? window.location.pathname + window.location.search
                            : '',
                        )}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-800/80 px-3.5 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-700"
                      >
                        <span>GitHubでログイン</span>
                      </a>
                      <a
                        href={buildOAuthLoginUrl(
                          getApiBaseUrl(),
                          'discord',
                          typeof window !== 'undefined'
                            ? window.location.pathname + window.location.search
                            : '',
                        )}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#5865F2]/20 px-3.5 py-2 text-xs font-medium text-[#5865F2] transition-colors hover:bg-[#5865F2]/30"
                      >
                        <span>Discordでログイン</span>
                      </a>
                    </div>
                  )}
                </>
              )}
              {!isTagActive && !isFolderActive && !isExpiryActive && (
                <a
                  href="/"
                  className="mt-4 rounded-lg border border-neutral-700 bg-neutral-800/60 px-4 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-800"
                >
                  ドキュメントを公開する
                </a>
              )}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-800 bg-neutral-900/20 p-12 text-center">
              <p className="text-sm font-medium text-neutral-300">
                一致するドキュメントが見つかりませんでした。
              </p>
              <p className="mt-1 text-xs text-neutral-500">
                検索キーワード「{searchQuery}
                」に合致するドキュメントはありません。
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="mt-3 text-xs text-blue-400 hover:underline"
              >
                フィルターをクリア
              </button>
            </div>
          ) : (
            <>
              <BulkActionBar
                selectedCount={selectedDocs.length}
                visibleCount={filteredItems.length}
                canManage={canManageSelected}
                manageDisabledReason="管理できない文書が含まれているため、整理、再公開、削除はできません。"
                downloadProgress={downloadProgress}
                notice={bulkNotice}
                onToggleAll={handleToggleSelectAll}
                onClear={() => setSelectedIds(new Set())}
                onDownload={() => void handleBulkDownload()}
                onOrganize={openBulkOrganize}
                onRenew={openBulkRenew}
                onDelete={openBulkDelete}
                onDismissNotice={() => setBulkNotice(null)}
              />
              <DocumentList>
                {filteredItems.map((doc) => (
                  <DocumentRow
                    key={doc.id}
                    document={doc}
                    isMine={myDocumentIds.includes(doc.id)}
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
                  />
                ))}
              </DocumentList>
            </>
          )}

          {(currentPage > 1 || hasNext) && !isLoading && !isDataStale && (
            <div className="flex items-center justify-between border-t border-neutral-800 pt-6">
              <div className="text-xs text-neutral-400">
                <span className="font-mono text-neutral-200">
                  {currentPage}
                </span>{' '}
                ページ目
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => handlePageChange(currentPage - 1)}
                  className="rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-1.5 text-xs text-neutral-300 transition-colors hover:bg-neutral-800 disabled:opacity-40 disabled:hover:bg-neutral-900/60"
                >
                  前へ
                </button>

                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={() => handlePageChange(currentPage + 1)}
                  className="rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-1.5 text-xs text-neutral-300 transition-colors hover:bg-neutral-800 disabled:opacity-40 disabled:hover:bg-neutral-900/60"
                >
                  次へ
                </button>
              </div>
            </div>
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
          onRenewed={() => window.location.reload()}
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
            reloadAfterRemoval(1);
          }}
        />
      )}
      {activeModal?.kind === 'bulkOrganize' && (
        <BulkOrganizeModal
          documents={activeModal.documents}
          isSignedIn={currentUser !== null}
          apiBaseUrl={apiBaseUrl}
          onClose={closeBulkAction}
          onCompleted={() => window.location.reload()}
        />
      )}
      {activeModal?.kind === 'bulkRenew' && (
        <BulkRenewModal
          documents={activeModal.documents}
          // ログイン中の自分の文書の一覧の文書だけ、所有者がいると分かる。
          allowNever={activeTab === 'mine' && currentUser !== null}
          apiBaseUrl={apiBaseUrl}
          onClose={closeBulkAction}
          onCompleted={() => window.location.reload()}
        />
      )}
      {activeModal?.kind === 'bulkDelete' && (
        <BulkDeleteModal
          documents={activeModal.documents}
          apiBaseUrl={apiBaseUrl}
          onClose={closeBulkAction}
          onCompleted={() => reloadAfterRemoval(activeModal.documents.length)}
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
            onOrganized={() => window.location.reload()}
          />
        )}
    </div>
  );
};
