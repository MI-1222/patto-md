import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocumentListItem, DocumentListResponse } from '@patto-md/shared';
import { describeLoadError } from '../tree/useFolderTree';

/** 文書をまとめて表示するときの、1 回の取得件数。 */
export const FLAT_DOCUMENTS_PAGE_SIZE = 20;

/** 文書の取得。`descendants` が `true` なら、子孫のフォルダの文書も含める。`query` は題名の検索語で、空文字なら絞らない。 */
export type FolderDocumentsLoader = (
  slug: string,
  page: number,
  limit: number,
  tag: string,
  descendants: boolean,
  query: string,
) => Promise<DocumentListResponse>;

/** `useFolderDocuments` のオプション。 */
export interface UseFolderDocumentsOptions {
  /** 取得するか。`false` の間は何も取得せず、状態も初期のまま保つ(操作も何もしない)。 */
  enabled: boolean;
  /** 文書を取得するフォルダの slug。 */
  slug: string;
  /** 絞り込むタグの式。絞り込まないときは空文字。 */
  tag: string;
  /** 題名の検索語。絞り込まないときは空文字。 */
  query: string;
  /** 子孫のフォルダの文書も含めるか。 */
  descendants: boolean;
  /** 文書の取得。 */
  load: FolderDocumentsLoader;
}

/** 取得した文書の状態。 */
export interface FolderDocumentsState {
  /** 最初のページの読み込みの状態。 */
  status: 'loading' | 'error' | 'loaded';
  /** 最初のページの読み込みに失敗した理由。 */
  errorMessage: string | null;
  /** 読み込んだ文書。 */
  items: DocumentListItem[];
  /** 続きの文書があるか。 */
  hasMore: boolean;
  /** 続きを読み込み中か。 */
  isLoadingMore: boolean;
  /** 続きの読み込みに失敗した理由。 */
  moreErrorMessage: string | null;
}

/** 内部の状態。続きのページ番号と、取得した対象を持つ。 */
interface InternalState extends FolderDocumentsState {
  /** 読み込み済みのページ数。 */
  page: number;
  /** この状態を取得した対象の識別子。現在の対象と違えば、前の対象の状態として扱う。 */
  targetKey: string;
}

/** 取得前の状態。 */
const INITIAL_STATE: InternalState = {
  status: 'loading',
  errorMessage: null,
  items: [],
  hasMore: false,
  isLoadingMore: false,
  moreErrorMessage: null,
  page: 0,
  targetKey: '',
};

/** `useFolderDocuments` の戻り値。 */
export interface UseFolderDocumentsResult extends FolderDocumentsState {
  /** 続きの文書を読み込む。続きの読み込みに失敗したときの再試行も兼ねる。 */
  loadMore: () => void;
  /** 最初のページの読み込みを、もう一度行う。 */
  retry: () => void;
}

/**
 * フォルダの文書を、1 本の一覧として取得する。子孫のフォルダの文書を含めることも選べる。
 *
 * 取得の対象(フォルダ、絞り込み、子孫を含めるか)が変わったら、読み込み済みの結果を捨てて取り直し、
 * 変わる前の対象の応答は、あとから届いても捨てる。
 *
 * @param options - 取得の対象と、取得の関数。
 * @returns 読み込みの状態と、操作。
 */
export function useFolderDocuments(
  options: UseFolderDocumentsOptions,
): UseFolderDocumentsResult {
  const { enabled, slug, tag, query, descendants, load } = options;
  const targetKey = `${slug}\n${tag}\n${query}\n${descendants}`;
  const [state, setState] = useState<InternalState>(INITIAL_STATE);
  const loadRef = useRef(load);
  loadRef.current = load;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const stateRef = useRef(state);
  stateRef.current = state;
  /** 取得の対象が変わるたびに進める。古い応答を捨てる目印。 */
  const generationRef = useRef(0);
  /** 続きの取得を重ねて始めないための印。 */
  const loadingMoreRef = useRef(false);

  const fetchFirst = useCallback(() => {
    const generation = (generationRef.current += 1);
    loadingMoreRef.current = false;
    setState({ ...INITIAL_STATE, targetKey });
    loadRef
      .current(slug, 1, FLAT_DOCUMENTS_PAGE_SIZE, tag, descendants, query)
      .then((result) => {
        if (generation !== generationRef.current) return;
        setState({
          status: 'loaded',
          errorMessage: null,
          items: result.items,
          hasMore: result.hasNext,
          isLoadingMore: false,
          moreErrorMessage: null,
          page: 1,
          targetKey,
        });
      })
      .catch((error: unknown) => {
        if (generation !== generationRef.current) return;
        setState({
          ...INITIAL_STATE,
          targetKey,
          status: 'error',
          errorMessage: describeLoadError(
            error,
            '文書の読み込みに失敗しました。',
          ),
        });
      });
  }, [slug, tag, query, descendants, targetKey]);

  useEffect(() => {
    if (!enabled) {
      generationRef.current += 1;
      loadingMoreRef.current = false;
      setState(INITIAL_STATE);
      return;
    }
    fetchFirst();
  }, [enabled, fetchFirst]);

  const loadMore = useCallback(() => {
    const current = stateRef.current;
    if (
      current.targetKey !== targetKey ||
      current.status !== 'loaded' ||
      !current.hasMore ||
      loadingMoreRef.current
    ) {
      return;
    }
    loadingMoreRef.current = true;
    const generation = generationRef.current;
    setState((previous) => ({
      ...previous,
      isLoadingMore: true,
      moreErrorMessage: null,
    }));
    loadRef
      .current(
        slug,
        current.page + 1,
        FLAT_DOCUMENTS_PAGE_SIZE,
        tag,
        descendants,
        query,
      )
      .then((result) => {
        if (generation !== generationRef.current) return;
        setState((previous) => ({
          ...previous,
          items: [
            ...previous.items,
            ...result.items.filter(
              (item) => !previous.items.some((loaded) => loaded.id === item.id),
            ),
          ],
          hasMore: result.hasNext,
          isLoadingMore: false,
          page: previous.page + 1,
        }));
      })
      .catch((error: unknown) => {
        if (generation !== generationRef.current) return;
        setState((previous) => ({
          ...previous,
          isLoadingMore: false,
          moreErrorMessage: describeLoadError(
            error,
            '続きの読み込みに失敗しました。',
          ),
        }));
      })
      .finally(() => {
        if (generation === generationRef.current) {
          loadingMoreRef.current = false;
        }
      });
  }, [slug, tag, query, descendants, targetKey]);

  const retry = useCallback(() => {
    if (enabledRef.current) fetchFirst();
  }, [fetchFirst]);

  /** 前の対象の状態は、取り直しが始まるまでの 1 回の描画でも見せない。 */
  const visible: InternalState =
    enabled && state.targetKey === targetKey ? state : INITIAL_STATE;

  return {
    status: visible.status,
    errorMessage: visible.errorMessage,
    items: visible.items,
    hasMore: visible.hasMore,
    isLoadingMore: visible.isLoadingMore,
    moreErrorMessage: visible.moreErrorMessage,
    loadMore,
    retry,
  };
}
