import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FC,
} from 'react';
import type { FolderDetailResponse } from '@patto-md/shared';
import {
  ApiError,
  fetchDocuments,
  fetchFolder,
  ProtectedFolderError,
  type ProtectedFolderSummary,
} from '../../lib/api/client';
import {
  isTagFilterActive,
  parseTagFilterQuery,
  removeTagFromFilter,
  tagFilterToQuery,
  type TagFilterState,
} from '../../lib/documents/tagFilter';
import {
  consumeFolderNotice,
  markFolderNotice,
  type FolderNotice,
} from '../../lib/folders/folderNotice';
import {
  buildFolderPath,
  findFolderPath,
  parseFolderView,
  withTagQuery,
  withViewQuery,
  type FolderPageView,
} from '../../lib/folders/folderView';
import { buildPublishHref } from '../../lib/publish/destination';
import { useBeforeUnloadGuard } from '../../lib/ui/useBeforeUnloadGuard';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { UNLOCK_NOT_KEPT_MESSAGE } from '../../lib/viewer/unlockAttempt';
import { TagFilterModal } from '../tags/TagFilterModal';
import {
  FolderContentsList,
  type FolderContentsListProps,
} from './list/FolderContentsList';
import { FolderCreateModal } from './manage/FolderCreateModal';
import { FOLDER_HEADING_ID, FolderHeader } from './list/FolderHeader';
import { FolderMoveModal } from './manage/FolderMoveModal';
import { FolderNotFound } from './FolderNotFound';
import { FolderPasscodeForm } from './FolderPasscodeForm';
import { FolderSettingsPanel } from './manage/FolderSettingsPanel';
import { FolderSubmissionNotice } from '../destination/FolderSubmissionNotice';
import { FolderToolbar } from './list/FolderToolbar';
import {
  FOLDER_VIEW_PANEL_ID,
  FolderViewTabs,
  folderViewTabId,
} from './list/FolderViewTabs';
import { FolderTree } from './tree/FolderTree';
import { FolderIcon } from '../svg/ActionIcons';
import { Button } from '../ui/Button';
import { NarrowDisclosure } from '../ui/NarrowDisclosure';
import {
  useFolderDocuments,
  type FolderDocumentsLoader,
} from './list/useFolderDocuments';
import { useFolderOwnership } from './manage/useFolderOwnership';
import { useFolderTree, type FolderTreeLoaders } from './tree/useFolderTree';

/** フォルダのページの `props` 定義。 */
export interface FolderPageContainerProps {
  /** URL で指定されたフォルダの slug(正規の slug)。 */
  slug: string;
  /** サーバーで取得できたフォルダの詳細。取得できなかったときは省く。 */
  initialDetail?: FolderDetailResponse;
  /** サーバーで、パスコードが必要と分かったフォルダの情報。 */
  protectedFolder?: ProtectedFolderSummary;
  /** URL の `tag` パラメータの値。絞り込みの初期値になる。 */
  initialTag?: string;
  /** URL の `view` パラメータの値。所有者のときだけ、設定の表示の初期値になる。 */
  initialView?: string;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
}

/** ページを移った後に出す、操作の完了の文言。 */
const NOTICE_MESSAGES: Record<FolderNotice, string> = {
  saved: 'フォルダの設定を保存しました。',
  deleted: 'フォルダを削除しました。',
};

/** 選んだフォルダの中身と、階層のツリーを並べる作業の画面。 */
const FolderWorkspace: FC<{
  detail: FolderDetailResponse;
  initialTag: string;
  initialView: string;
  apiBaseUrl: string;
}> = ({ detail, initialTag, initialView, apiBaseUrl }) => {
  /** 文書の取得。子孫を含めるかは、呼び出しごとに指定する。 */
  const loadDocuments = useCallback<FolderDocumentsLoader>(
    async (slug, page, limit, tag, descendants, query) =>
      (
        await fetchDocuments({
          folder: slug,
          descendants,
          page,
          limit,
          tag,
          q: query,
          baseUrl: apiBaseUrl,
        })
      ).data,
    [apiBaseUrl],
  );
  const loaders = useMemo<FolderTreeLoaders>(
    () => ({
      loadFolder: async (slug) =>
        (await fetchFolder({ slug, baseUrl: apiBaseUrl })).data,
      loadDocuments: (slug, page, limit, tag) =>
        loadDocuments(slug, page, limit, tag, false, ''),
    }),
    [apiBaseUrl, loadDocuments],
  );

  const [selectedId, setSelectedId] = useState(detail.id);
  const [tagFilter, setTagFilter] = useState<TagFilterState>(() =>
    parseTagFilterQuery(initialTag),
  );
  /** 絞り込みの最新の値。通信の後に呼ばれるハンドラーが、呼び出し元の描画の時点の値を使わないように持つ。 */
  const tagFilterRef = useRef(tagFilter);
  /** 絞り込みを差し替える。最新の値の控えも同時に更新するため、`setTagFilter` は直接呼ばない。 */
  const changeTagFilter = useCallback((next: TagFilterState) => {
    tagFilterRef.current = next;
    setTagFilter(next);
  }, []);
  /** 開いているモーダル。タグの絞り込み、子フォルダの作成、フォルダの移動のうち、同時に開くのは 1 つ。 */
  const [openModal, setOpenModal] = useState<
    'tagFilter' | 'create' | 'move' | null
  >(null);
  const isTagModalOpen = openModal === 'tagFilter';
  /** タグの絞り込みのモーダルを閉じる。作成と移動のモーダルは、開いたままにする。 */
  const closeTagModal = useCallback(
    () => setOpenModal((current) => (current === 'tagFilter' ? null : current)),
    [],
  );
  /** タグの絞り込みのモーダルか設定で、タグを削除したか。閉じたときに、一覧を合わせるため再読み込みする。 */
  const [hasRemovedTag, setHasRemovedTag] = useState(false);
  /** ログイン中のユーザーが所有者なら、管理の操作を出す。 */
  const isOwner = useFolderOwnership(detail, apiBaseUrl);
  const [requestedView, setRequestedView] = useState<FolderPageView>(() =>
    parseFolderView(initialView),
  );
  /** 設定の表示は所有者だけに出す。所有者でなければ、URL が設定を指していても文書を出す。 */
  const view: FolderPageView = isOwner ? requestedView : 'documents';
  /** 絞り込んでいないときと、絞り込み中の、子孫をまとめるかの選択。絞り込みを外すと、前の選択へ戻る。 */
  const [plainDescendants, setPlainDescendants] = useState(false);
  const [filteredDescendants, setFilteredDescendants] = useState(true);
  /** 実行中の題名の検索語。検索していないときは空文字。URL には載せない。 */
  const [searchQuery, setSearchQuery] = useState('');
  const tagQuery = tagFilterToQuery(tagFilter);
  const isFiltered = isTagFilterActive(tagFilter) || searchQuery !== '';
  const includeDescendants = isFiltered
    ? filteredDescendants
    : plainDescendants;
  /**
   * 中身の一覧に、フォルダ別のツリーの読み込みではなく、文書だけの 1 本の一覧を出すか。
   * 子孫をまとめるときと、題名で検索するとき(子フォルダの行は出さない)が当たる。
   */
  const isFlat = includeDescendants || searchQuery !== '';

  const tree = useFolderTree({
    detail,
    loaders,
    tag: tagQuery,
    alwaysLoadId: isFlat ? undefined : selectedId,
  });

  const entry = tree.state.entries[selectedId] ?? tree.state.entries[detail.id];
  const path = findFolderPath(tree.state, entry.folder.id) ?? [entry.folder];

  const requestFocus = useFocusRequest();
  /** 直前のページで済んだ操作。次の操作を始めたら消す。 */
  const [notice, setNotice] = useState<FolderNotice | null>(null);
  // 読み上げの領域を先に描画してから文言を入れるため、描画の後に読む。
  useEffect(() => {
    const consumed = consumeFolderNotice(detail.slug);
    if (consumed) setNotice(consumed);
  }, [detail.slug]);
  // 保存の後に開き直したときは、保存する前と同じ場所から続けられるよう、設定のタブへフォーカスを移す。
  const isReopenedSettings = notice === 'saved' && view === 'settings';
  useEffect(() => {
    if (isReopenedSettings) {
      requestFocus(() => document.getElementById(folderViewTabId('settings')));
    }
  }, [isReopenedSettings, requestFocus]);

  const { expand } = tree;
  /** 設定の画面に、保存していない変更があるか。離れる操作の前の確認と、ページを離れるときの確認に使う。 */
  const settingsDirtyRef = useRef(false);
  const handleSettingsDirtyChange = useCallback((isDirty: boolean) => {
    settingsDirtyRef.current = isDirty;
    if (isDirty) setNotice(null);
  }, []);
  /**
   * 設定の画面の保存していない変更を、捨ててよいかを確かめる。変更が無ければ、確認せずに真を返す。
   * 捨てると決めたときは、離れた後に確認が重ならないよう、変更なしとして扱う。
   */
  const confirmDiscardSettings = useCallback(() => {
    if (!settingsDirtyRef.current) return true;
    if (
      !window.confirm(
        '保存していない設定の変更があります。破棄して移動しますか?',
      )
    ) {
      return false;
    }
    settingsDirtyRef.current = false;
    return true;
  }, []);

  // 閉じる、再読み込みなどでページを離れるときも、保存していない設定の変更を確認させる。
  useBeforeUnloadGuard(() => settingsDirtyRef.current);

  /** フォルダを選ぶ。保存していない変更の確認を取り消したときは、選ばずに偽を返す。 */
  const selectFolder = (folderId: string): boolean => {
    // 設定の画面は、フォルダを切り替えると作り直されるため、保存していない変更が消える。
    if (folderId !== selectedId && !confirmDiscardSettings()) return false;
    setSelectedId(folderId);
    expand(folderId);
    setNotice(null);
    return true;
  };

  /** 一覧かパンくずからフォルダを選ぶ。押した要素は消えるため、選んだフォルダの名前へフォーカスを移す。 */
  const openFolder = (folderId: string) => {
    if (selectFolder(folderId)) {
      requestFocus(() => document.getElementById(FOLDER_HEADING_ID));
    }
  };

  /** URL の `tag` を、現在の絞り込みに合わせる。履歴に積む。 */
  const applyTagFilter = useCallback(
    (next: TagFilterState) => {
      closeTagModal();
      changeTagFilter(next);
      const search = withTagQuery(
        window.location.search,
        tagFilterToQuery(next),
      );
      window.history.pushState(
        null,
        '',
        `${window.location.pathname}${search}`,
      );
    },
    [changeTagFilter, closeTagModal],
  );

  /**
   * タグを削除できたときに、絞り込みから、削除したタグを外す。
   * 絞り込みの式にそのタグが含まれる場合は、式を使えなくなるため、絞り込みを解除する。
   * 中身の一覧は、モーダルを閉じたときに、再読み込みして合わせる。
   */
  const handleTagRemoved = useCallback(
    (tag: string) => {
      setHasRemovedTag(true);
      const current = tagFilterRef.current;
      const next = removeTagFromFilter(current, tag);
      if (next === current) return;
      changeTagFilter(next);
      const search = withTagQuery(
        window.location.search,
        tagFilterToQuery(next),
      );
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${search}`,
      );
    },
    [changeTagFilter],
  );

  // タグを削除していたら、モーダルや設定の表示がどの経路で閉じても、一覧のタグを合わせるため、再読み込みする。
  useEffect(() => {
    if (!isTagModalOpen && view !== 'settings' && hasRemovedTag) {
      setHasRemovedTag(false);
      window.location.reload();
    }
  }, [isTagModalOpen, view, hasRemovedTag]);

  /** 表示を切り替え、URL の `view` を合わせる。履歴に積む。 */
  const applyView = useCallback(
    (next: FolderPageView) => {
      // 設定の画面から離れると、保存していない変更が消える。
      if (next !== 'settings' && !confirmDiscardSettings()) return;
      setRequestedView(next);
      setNotice(null);
      const search = withViewQuery(window.location.search, next);
      window.history.pushState(
        null,
        '',
        `${window.location.pathname}${search}`,
      );
    },
    [confirmDiscardSettings],
  );

  /** 設定を保存できたら、見出しとツリーに反映するため、そのフォルダの設定のページを開き直す。 */
  const handleSettingsSaved = useCallback((updated: { slug: string }) => {
    // 保存できたため、開き直すときに、ページを離れる確認を出さない。
    settingsDirtyRef.current = false;
    markFolderNotice('saved', updated.slug);
    window.location.href = `${buildFolderPath(updated.slug)}${withViewQuery('', 'settings')}`;
  }, []);

  /** フォルダを削除できたら、親のフォルダのページへ移る。最上位のフォルダだったときは、トップへ移る。 */
  const handleFolderDeleted = useCallback((parentSlug: string | null) => {
    // 削除できたため、移るときに、ページを離れる確認を出さない。
    settingsDirtyRef.current = false;
    if (parentSlug) markFolderNotice('deleted', parentSlug);
    // 今のページを置き換えて移る。
    window.location.replace(parentSlug ? buildFolderPath(parentSlug) : '/');
  }, []);

  /** 戻る・進むで URL の `tag` と `view` が変わったら、絞り込みと表示を合わせる。 */
  useEffect(() => {
    const handlePopState = () => {
      const nextView = parseFolderView(
        new URLSearchParams(window.location.search).get('view'),
      );
      if (nextView !== 'settings' && !confirmDiscardSettings()) {
        // 移動は取り消せないため、設定の URL を積み直して、表示と合わせる。
        const search = withViewQuery(
          withTagQuery(
            window.location.search,
            tagFilterToQuery(tagFilterRef.current),
          ),
          'settings',
        );
        window.history.pushState(
          null,
          '',
          `${window.location.pathname}${search}`,
        );
        return;
      }
      setRequestedView(nextView);
      closeTagModal();
      changeTagFilter(
        parseTagFilterQuery(
          new URLSearchParams(window.location.search).get('tag') ?? '',
        ),
      );
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [changeTagFilter, closeTagModal, confirmDiscardSettings]);

  const flat = useFolderDocuments({
    enabled: isFlat,
    slug: entry.folder.slug,
    tag: tagQuery,
    query: searchQuery,
    descendants: includeDescendants,
    load: loadDocuments,
  });

  const openDocument = useCallback((documentId: string) => {
    window.location.href = `/p/${encodeURIComponent(documentId)}`;
  }, []);

  const folders = isFlat
    ? []
    : entry.childIds
        .map((id) => tree.state.entries[id]?.folder)
        .filter((folder) => folder !== undefined);

  const hasLoadError =
    entry.childrenStatus === 'error' || entry.documentsStatus === 'error';
  const isLoading =
    entry.childrenStatus === 'idle' ||
    entry.childrenStatus === 'loading' ||
    entry.documentsStatus === 'idle' ||
    entry.documentsStatus === 'loading';
  const status: FolderContentsListProps['status'] = hasLoadError
    ? 'error'
    : isLoading
      ? 'loading'
      : 'loaded';

  /** 中身の一覧に渡す文書と状態。子孫をまとめるときと検索中は、まとめて取得した一覧を使う。 */
  const contents = isFlat
    ? {
        documents: flat.items,
        status: flat.status,
        errorMessage: flat.errorMessage,
        hasMore: flat.hasMore,
        isLoadingMore: flat.isLoadingMore,
        moreErrorMessage: flat.moreErrorMessage,
        onRetry: flat.retry,
        onLoadMore: flat.loadMore,
      }
    : {
        documents: entry.documents,
        status,
        errorMessage: entry.childrenError ?? entry.documentsError,
        hasMore: entry.hasMoreDocuments,
        isLoadingMore: entry.isLoadingMore,
        moreErrorMessage: entry.moreError,
        onRetry: () => tree.retry(entry.folder.id),
        onLoadMore: () => tree.loadMore(entry.folder.id),
      };

  return (
    <div className="space-y-6">
      <p role="status" className={notice ? 'text-sm text-success' : 'sr-only'}>
        {notice && NOTICE_MESSAGES[notice]}
      </p>
      <FolderHeader
        ancestors={detail.ancestors}
        path={path}
        onSelectFolder={openFolder}
        ownedListHref={isOwner ? '/documents?mine=1' : undefined}
        manageActions={
          isOwner
            ? {
                onCreateChild: () => setOpenModal('create'),
                onMove: () => setOpenModal('move'),
              }
            : undefined
        }
      />
      <div className="grid gap-6 min-[900px]:grid-cols-[14rem_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          {/* 開閉のボタンと中身の間隔は、部品の中で決めるため、枠を 1 つ挟む。 */}
          <div>
            <NarrowDisclosure
              icon={<FolderIcon className="size-3.5 shrink-0 text-fg-muted" />}
              label={`フォルダ: ${entry.folder.title}`}
            >
              {(close) => (
                <FolderTree
                  rows={tree.rows}
                  selectedFolderId={entry.folder.id}
                  onToggleFolder={tree.toggle}
                  onSelectFolder={(folderId) => {
                    if (selectFolder(folderId)) close();
                  }}
                  onOpenDocument={(document) => openDocument(document.id)}
                  onLoadMore={tree.loadMore}
                  onRetry={tree.retry}
                />
              )}
            </NarrowDisclosure>
          </div>
          <FolderSubmissionNotice
            acceptSubmissions={entry.folder.acceptSubmissions}
            postHref={buildPublishHref(entry.folder.slug)}
          />
        </div>
        <div className="min-w-0 space-y-3">
          {isOwner && <FolderViewTabs view={view} onChange={applyView} />}
          <div
            id={FOLDER_VIEW_PANEL_ID}
            role={isOwner ? 'tabpanel' : undefined}
            aria-labelledby={isOwner ? folderViewTabId(view) : undefined}
            className="space-y-3"
          >
            {view === 'settings' ? (
              <FolderSettingsPanel
                key={entry.folder.slug}
                slug={entry.folder.slug}
                apiBaseUrl={apiBaseUrl}
                onSaved={handleSettingsSaved}
                onDeleted={handleFolderDeleted}
                onTagRemoved={handleTagRemoved}
                onMove={() => setOpenModal('move')}
                onDirtyChange={handleSettingsDirtyChange}
              />
            ) : (
              <>
                <FolderToolbar
                  tagFilter={tagFilter}
                  onOpenTagFilter={() => setOpenModal('tagFilter')}
                  onChangeTagFilter={applyTagFilter}
                  searchQuery={searchQuery}
                  onSubmitSearch={setSearchQuery}
                  includeDescendants={includeDescendants}
                  onChangeIncludeDescendants={
                    isFiltered ? setFilteredDescendants : setPlainDescendants
                  }
                />
                <FolderContentsList
                  currentFolderSlug={entry.folder.slug}
                  folders={folders}
                  isFiltered={isFiltered}
                  onSelectFolder={openFolder}
                  {...contents}
                />
              </>
            )}
          </div>
        </div>
      </div>
      {openModal === 'create' && (
        <FolderCreateModal
          initialParentId={entry.folder.id}
          apiBaseUrl={apiBaseUrl}
          onClose={() => setOpenModal(null)}
          onCreated={(created) => {
            setOpenModal(null);
            window.location.href = buildFolderPath(created.slug);
          }}
        />
      )}
      {openModal === 'move' && (
        <FolderMoveModal
          folder={entry.folder}
          apiBaseUrl={apiBaseUrl}
          onClose={() => setOpenModal(null)}
          onMoved={() => {
            setOpenModal(null);
            // 移せたため、開き直すときに、ページを離れる確認を出さない。
            settingsDirtyRef.current = false;
            window.location.href = buildFolderPath(entry.folder.slug);
          }}
        />
      )}
      {isTagModalOpen && (
        <TagFilterModal
          initial={tagFilter}
          scope={{
            folder: entry.folder.slug,
            descendants: filteredDescendants,
          }}
          apiBaseUrl={apiBaseUrl}
          onApply={applyTagFilter}
          onClose={closeTagModal}
          removal={
            isOwner
              ? {
                  folderSlug: entry.folder.slug,
                  folderTitle: entry.folder.title,
                  onRemoved: handleTagRemoved,
                }
              : undefined
          }
        />
      )}
    </div>
  );
};

/**
 * 別名で開かれたときに、アドレスを正規の slug へ合わせる。履歴は増やさず、クエリとフラグメントは保つ。
 *
 * @param openedSlug - 開いたアドレスの slug。
 * @param canonicalSlug - API が返した正規の slug。
 */
function alignAddressToSlug(openedSlug: string, canonicalSlug: string): void {
  if (canonicalSlug === openedSlug) {
    return;
  }
  window.history.replaceState(
    null,
    '',
    `${buildFolderPath(canonicalSlug)}${window.location.search}${window.location.hash}`,
  );
}

/** フォルダの取得の状態。 */
type FolderLoadState =
  | { phase: 'ready'; detail: FolderDetailResponse }
  | { phase: 'checking' }
  | {
      phase: 'locked';
      folder: ProtectedFolderSummary;
      /** 照合に成功した後も、保護が解けなかったか。 */
      afterUnlock: boolean;
    }
  | { phase: 'notFound' }
  | { phase: 'error'; message: string };

/**
 * フォルダのページの本体。
 *
 * サーバーでフォルダを取得できたときは、そのまま作業の画面を描画する。
 * 取得できなかったとき(パスコードの認証の Cookie が、サーバーに届かない構成を含む)は、
 * ブラウザから取り直し、それでもパスコードが必要なら、鍵のかかった表示にする。
 */
export const FolderPageContainer: FC<FolderPageContainerProps> = ({
  slug,
  initialDetail,
  protectedFolder,
  initialTag = '',
  initialView = '',
  apiBaseUrl,
}) => {
  const [loadState, setLoadState] = useState<FolderLoadState>(() =>
    initialDetail
      ? { phase: 'ready', detail: initialDetail }
      : { phase: 'checking' },
  );

  const requestFocus = useFocusRequest();
  const retryButtonRef = useRef<HTMLButtonElement>(null);

  /**
   * フォルダを、ブラウザから取得する。
   *
   * 利用者の操作で取り直したときは、押した要素が消えるため、フォルダの名前か「再試行」へフォーカスを移す。
   *
   * @param trigger - 取得のきっかけ。ページを開いた、パスコードの照合に成功した、「再試行」を押した、のいずれか。
   *   照合の直後も保護のままなら、認証が保たれなかったことを知らせる。
   */
  const load = useCallback(
    async (trigger: 'open' | 'unlock' | 'retry' = 'open') => {
      setLoadState({ phase: 'checking' });
      try {
        const { data } = await fetchFolder({ slug, baseUrl: apiBaseUrl });
        alignAddressToSlug(slug, data.slug);
        setLoadState({ phase: 'ready', detail: data });
        if (trigger !== 'open') {
          requestFocus(() => document.getElementById(FOLDER_HEADING_ID));
        }
      } catch (error) {
        if (error instanceof ProtectedFolderError) {
          alignAddressToSlug(slug, error.folder.slug);
          setLoadState({
            phase: 'locked',
            folder: error.folder,
            afterUnlock: trigger === 'unlock',
          });
        } else if (error instanceof ApiError && error.status === 404) {
          setLoadState({ phase: 'notFound' });
        } else {
          setLoadState({
            phase: 'error',
            message:
              error instanceof Error && error.message
                ? error.message
                : 'フォルダの読み込みに失敗しました。',
          });
          if (trigger !== 'open') {
            requestFocus(() => retryButtonRef.current);
          }
        }
      }
    },
    [slug, apiBaseUrl, requestFocus],
  );

  useEffect(() => {
    if (!initialDetail) void load();
  }, [initialDetail, load]);

  // ブラウザだけで描画した場合に、タブの題名を、取得したフォルダの名前へ合わせる。
  const resolvedTitle =
    loadState.phase === 'ready'
      ? loadState.detail.title
      : loadState.phase === 'locked'
        ? loadState.folder.title
        : null;
  useEffect(() => {
    if (resolvedTitle) {
      document.title = `${resolvedTitle} - patto-md`;
    }
  }, [resolvedTitle]);

  switch (loadState.phase) {
    case 'ready':
      return (
        <FolderWorkspace
          key={loadState.detail.id}
          detail={loadState.detail}
          initialTag={initialTag}
          initialView={initialView}
          apiBaseUrl={apiBaseUrl}
        />
      );
    case 'checking':
      return (
        <p role="status" className="text-sm text-fg-muted">
          {protectedFolder
            ? `${protectedFolder.title} を確認しています。`
            : 'フォルダを読み込んでいます。'}
        </p>
      );
    case 'locked':
      return (
        <FolderPasscodeForm
          key={loadState.folder.id}
          title={loadState.folder.title}
          slug={slug}
          apiBaseUrl={apiBaseUrl}
          onUnlocked={() => void load('unlock')}
          notice={loadState.afterUnlock ? UNLOCK_NOT_KEPT_MESSAGE : null}
        />
      );
    case 'notFound':
      return <FolderNotFound />;
    default:
      return (
        <div className="space-y-2 text-sm">
          <p role="alert" className="text-danger">
            {loadState.message}
          </p>
          <Button
            ref={retryButtonRef}
            variant="secondary"
            onClick={() => void load('retry')}
          >
            再試行
          </Button>
        </div>
      );
  }
};
