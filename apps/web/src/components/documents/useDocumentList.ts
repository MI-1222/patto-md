/**
 * 文書一覧の取得と、表示の対象、ページ、絞り込みの URL との同期。
 *
 * @module
 */

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  useTransition,
} from 'react';
import type { AuthUser, DocumentListResponse } from '@patto-md/shared';
import { fetchDocuments } from '../../lib/api';
import { fetchCurrentUserShared } from '../../lib/api/sharedSessionRequests';
import {
  createListDataState,
  listDataReducer,
  makeListKey,
  NO_FOLDER_SCOPE,
  type DocumentTab,
  type FolderScope,
} from '../../lib/documents/listState';
import {
  applyDocumentListState,
  parseDocumentListUrl,
} from '../../lib/documents/listUrl';
import {
  EMPTY_TAG_FILTER,
  parseTagFilterQuery,
  tagFilterToQuery,
  type TagFilterState,
} from '../../lib/documents/tagFilter';
import { getMyDocumentIds } from '../../lib/storage/myDocuments';
import { getPreferredScrollBehavior } from '../../lib/ui/scrollBehavior';

/** 一覧の対象、ページ、絞り込み。URL と同期する。 */
export interface ListView {
  /** 一覧の対象。 */
  tab: DocumentTab;
  /** ページ番号 (1 始まり)。 */
  page: number;
  /** タグの絞り込み。 */
  tagFilter: TagFilterState;
  /** 自分の文書の、フォルダと有効期限の状態での絞り込み。 */
  scope: FolderScope;
}

/** `useDocumentList` の引数。 */
export interface UseDocumentListOptions {
  /** サーバーが描画に使った一覧。無い場合は、マウント後に取得する。 */
  initialData?: DocumentListResponse;
  /** API のベース URL。 */
  apiBaseUrl?: string;
  /** 自分の文書で開くか。省略すると、初期データが無い場合は URL から決める。 */
  initialMine?: boolean;
  /** サーバーが確認したログイン中のユーザー。`undefined` なら、マウント後に取得する。 */
  initialUser?: AuthUser | null;
}

/**
 * URLクエリパラメータと、一覧の対象、ページ番号、タグとフォルダの絞り込みの状態を同期する。
 *
 * @param view - 一覧の状態。フォルダでの絞り込みは、`mine` のときだけ URL へ載せる。
 * @param mode - 履歴の扱い。既定は新しい項目を積む。`replace` なら今の項目を置き換える。
 */
function syncUrlState(
  { tab, page, tagFilter, scope }: ListView,
  mode: 'push' | 'replace' = 'push',
): void {
  if (typeof window === 'undefined') return;

  const params = applyDocumentListState(
    new URLSearchParams(window.location.search),
    {
      mine: tab === 'mine',
      page,
      tag: tagFilterToQuery(tagFilter),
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
}

/**
 * 現在の URL が表す、一覧の状態を読む。
 *
 * @returns 一覧の状態。
 */
function readViewFromUrl(): ListView {
  const parsed = parseDocumentListUrl(window.location.search);
  return {
    tab: parsed.mine ? 'mine' : 'all',
    page: parsed.page,
    tagFilter: parseTagFilterQuery(parsed.tag),
    scope: {
      folder: parsed.folder,
      descendants: parsed.descendants,
      expiry: parsed.expiry,
    },
  };
}

/**
 * 文書一覧の取得と、URL との同期を扱う。
 *
 * - `all`: 全体公開の文書を、ページ単位で取得する。
 * - `mine` (ログイン時): アカウントの文書をページ単位で取得し、このブラウザの記録にある未保存の文書も調べる。
 * - `mine` (未ログイン時): このブラウザの記録にある ID から取得する。
 *
 * 後から始めた取得があれば、先の取得の結果は捨てる。
 *
 * @param options - 初期データと、API の接続先。
 * @returns 一覧の状態と、取得した結果、操作。
 */
export function useDocumentList({
  initialData,
  apiBaseUrl,
  initialMine: initialMineProp,
  initialUser,
}: UseDocumentListOptions) {
  /** 初期データが無く、マウント後に API から取得するか。 */
  const needsInitialLoad = initialData === undefined;
  const initialMine =
    initialMineProp ??
    (needsInitialLoad && typeof window !== 'undefined'
      ? parseDocumentListUrl(window.location.search).mine
      : false);

  const [view, setView] = useState<ListView>({
    tab: initialMine ? 'mine' : 'all',
    page: initialData?.page ?? 1,
    tagFilter: EMPTY_TAG_FILTER,
    scope: NO_FOLDER_SCOPE,
  });
  // 自分の文書で開くときは、マウント直後に読み込むため、最初から読み込み中として描画する。
  const [{ results, isLoading, errorMessage, unclaimedDocs }, dispatch] =
    useReducer(listDataReducer, undefined, () =>
      createListDataState(initialData, initialMine),
    );
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(
    initialUser ?? null,
  );
  const [myDocumentIds, setMyDocumentIds] = useState<string[]>([]);
  const [, startTransition] = useTransition();
  /** 最後に始めた一覧の取得の番号。古い取得の結果を捨てるために使う。 */
  const latestRequestRef = useRef(0);

  /** 非同期の処理の完了後に参照する、いまの一覧の状態。 */
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  /**
   * 一覧を API から取得する。
   *
   * @param target - 取得する対象、ページ、絞り込み。
   * @param targetIds - このブラウザの記録にある文書の ID。
   * @param user - ログイン中のユーザー。省略すると取得する。
   * @param cache - ブラウザの HTTP キャッシュの扱い。
   */
  const loadDocuments = useCallback(
    async (
      target: ListView,
      targetIds: string[],
      user?: AuthUser | null,
      cache?: RequestCache,
    ) => {
      const { tab, page, scope } = target;
      const tag = tagFilterToQuery(target.tagFilter);
      // 後から始めた取得があれば、この取得の結果は捨てる (応答が追い越されても、新しい絞り込みの結果を残す)。
      latestRequestRef.current += 1;
      const requestId = latestRequestRef.current;
      const isLatest = () => requestId === latestRequestRef.current;
      dispatch({ type: 'started' });

      /** 取得した自分の文書の一覧を反映する。 */
      const storeMine = (data: DocumentListResponse) =>
        dispatch({
          type: 'loaded',
          tab: 'mine',
          key: makeListKey(tag, scope, page),
          data,
        });
      const clearUnclaimed = () =>
        dispatch({ type: 'unclaimedFound', documents: [] });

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
              cache,
            });
            if (!isLatest()) return;
            storeMine(mineResult.data);

            if (targetIds.length > 0) {
              try {
                const allMineResult = await fetchDocuments({
                  page: 1,
                  limit: 100,
                  mine: true,
                  baseUrl: apiBaseUrl,
                  cache,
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
                    cache,
                  });
                  if (!isLatest()) return;
                  dispatch({
                    type: 'unclaimedFound',
                    documents: localResult.data.items,
                  });
                } else {
                  clearUnclaimed();
                }
              } catch {
                clearUnclaimed();
              }
            } else {
              clearUnclaimed();
            }
          } else {
            clearUnclaimed();
            if (targetIds.length === 0) {
              storeMine({ items: [], page: 1, limit: 12, hasNext: false });
              return;
            }

            const result = await fetchDocuments({
              page,
              limit: 12,
              ids: targetIds,
              tag,
              baseUrl: apiBaseUrl,
              cache,
            });
            if (!isLatest()) return;
            storeMine(result.data);
          }
        } else {
          clearUnclaimed();
          const result = await fetchDocuments({
            page,
            limit: 12,
            tag,
            baseUrl: apiBaseUrl,
            cache,
          });
          if (!isLatest()) return;
          dispatch({
            type: 'loaded',
            tab: 'all',
            key: makeListKey(tag, NO_FOLDER_SCOPE, page),
            data: result.data,
          });
        }
      } catch (error) {
        if (!isLatest()) return;
        console.error('ドキュメント一覧読み込みエラー:', error);
        dispatch({
          type: 'failed',
          message:
            error instanceof Error
              ? error.message
              : '文書一覧の取得に失敗しました。',
        });
      } finally {
        if (isLatest()) dispatch({ type: 'finished' });
      }
    },
    [apiBaseUrl],
  );

  useEffect(() => {
    const ids = getMyDocumentIds();
    setMyDocumentIds(ids);

    const target = readViewFromUrl();
    // 旧形式の `tab` は、履歴を増やさず `mine` の形へ書き換える。
    if (new URLSearchParams(window.location.search).has('tab')) {
      syncUrlState(target, 'replace');
    }

    // 自分の文書の読み込みは、初期ユーザーが無ければ自らユーザーを取得して反映するため、ここでは取得しない。
    if (initialUser !== undefined) {
      setCurrentUser(initialUser);
    } else if (target.tab !== 'mine') {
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

    const needsLoad =
      needsInitialLoad ||
      target.tab !== 'all' ||
      target.page !== initialData.page ||
      tagFilterToQuery(target.tagFilter) !== '';
    if (needsLoad) {
      setView(target);
      loadDocuments(target, ids, initialUser);
    } else {
      // 取得しない場合は、対象とページを保ち、絞り込みだけを URL に合わせる。
      setView((current) => ({
        ...current,
        tagFilter: target.tagFilter,
        scope: target.scope,
      }));
    }
  }, [initialData?.page, needsInitialLoad, initialUser, loadDocuments]);

  useEffect(() => {
    const handlePopState = () => {
      const target = readViewFromUrl();
      setView(target);
      loadDocuments(target, getMyDocumentIds());
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [loadDocuments]);

  /**
   * 一覧の状態を変え、URL を更新する。
   *
   * @param next - 新しい状態。
   * @param reload - 一覧を取り直すか。
   */
  const navigate = (next: ListView, reload = true) => {
    setView(next);
    syncUrlState(next);
    if (reload) {
      startTransition(() => {
        loadDocuments(next, myDocumentIds);
      });
    }
  };

  /** 指定のページへ移る。 */
  const changePage = (page: number) => {
    if (page === view.page || page < 1) return;
    navigate({ ...view, page });
    // 履歴を積んだ後に動かす。先に動かすと、戻る操作で復元する位置が、先頭になりうる。
    window.scrollTo({ top: 0, behavior: getPreferredScrollBehavior() });
  };

  /** タグの絞り込みを変えて、1 ページ目へ戻る。 */
  const applyTagFilter = (tagFilter: TagFilterState) => {
    navigate({ ...view, tagFilter, page: 1 });
  };

  /** フォルダと有効期限の状態の絞り込みを変えて、1 ページ目へ戻る。今と同じなら何もしない。 */
  const applyScope = (scope: FolderScope) => {
    if (
      scope.folder === view.scope.folder &&
      scope.descendants === view.scope.descendants &&
      scope.expiry === view.scope.expiry
    ) {
      return;
    }
    navigate({ ...view, scope, page: 1 });
  };

  /**
   * いまの状態で、一覧を取り直す。非同期の処理の完了後に呼んでも、呼んだ時点の状態を使う。
   *
   * このブラウザの文書の記録は、読み直してから使う (削除した文書を含めないため)。
   * ブラウザが保存した応答は、使う前に API へ確かめる。公開の一覧の応答は短時間保存されるため、
   * そのまま使うと、直前の変更が反映されない。
   *
   * @param user - ログイン中のユーザー。省略すると取得する。
   * @param move - 移るページ `page` と、移る元の状態 `from`。一覧の状態が `from` のままの場合だけ移る。
   *   移る場合は、履歴を増やさずに URL を置き換える。
   */
  const reload = (
    user?: AuthUser | null,
    move?: { from: ListView; page: number },
  ) => {
    const ids = getMyDocumentIds();
    setMyDocumentIds(ids);
    let target = viewRef.current;
    if (move && target === move.from) {
      target = { ...target, page: move.page };
      setView(target);
      syncUrlState(target, 'replace');
    }
    loadDocuments(target, ids, user, 'no-cache');
  };

  /**
   * 取得済みの一覧を、古い結果にする。文書を変更した後に呼ぶ。
   *
   * 取り直しに失敗した場合に、変更前の行を表示して操作させないためである。
   * 続けて `reload` を呼ぶと、取り直した結果で表示が戻る。
   */
  const invalidate = () => {
    dispatch({ type: 'invalidated' });
  };

  const result = results[view.tab];
  const tagQuery = tagFilterToQuery(view.tagFilter);

  return {
    /** 一覧の対象、ページ、絞り込み。URL と同期する。 */
    view,
    /** ログイン中のユーザー。未ログインの場合と、確認が済むまでは `null`。 */
    currentUser,
    /** このブラウザの記録にある文書の ID。マウントするまでは空の配列。 */
    myDocumentIds,
    /** 表示中の対象の、最後に取得した応答。無ければ `null`。 */
    data: result?.data ?? null,
    /**
     * 表示中の結果が、いまの絞り込みとページで取得したものではないか。
     * 取得に失敗したとき、前の絞り込みやページの一覧を、いまの表示として残さないために使う。
     */
    isDataStale:
      result?.key !==
      makeListKey(
        tagQuery,
        view.tab === 'all' ? NO_FOLDER_SCOPE : view.scope,
        view.page,
      ),
    /** 一覧を取得中か。 */
    isLoading,
    /** 取得に失敗した場合のメッセージ。無ければ `null`。 */
    errorMessage,
    /** このブラウザの記録にあり、アカウントに保存していない文書。ログインして自分の文書を取得すると入る。 */
    unclaimedDocs,
    changePage,
    applyTagFilter,
    applyScope,
    reload,
    invalidate,
  };
}
