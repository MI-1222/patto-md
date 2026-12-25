import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  DocumentListResponse,
  FolderDetailResponse,
} from '@patto-md/shared';
import { ProtectedFolderError } from '../../../lib/api/client';
import { getErrorMessage } from '../../../lib/api/errors';
import {
  applyChildren,
  applyDocuments,
  createFolderTree,
  expandFolder,
  flattenTree,
  listPendingLoads,
  markError,
  markLoading,
  resetDocuments,
  toggleExpanded,
  TREE_DOCUMENTS_PAGE_SIZE,
  type FolderTreeState,
  type TreeRow,
} from '../../../lib/folders/folderTree';

/** ツリーが使う通信。画面から渡すことで、テストでは差し替えられる。 */
export interface FolderTreeLoaders {
  /** フォルダの詳細(子フォルダを含む)を取得する。 */
  loadFolder: (slug: string) => Promise<FolderDetailResponse>;
  /** フォルダ直下の文書を取得する。 */
  loadDocuments: (
    slug: string,
    page: number,
    limit: number,
    tag: string,
  ) => Promise<DocumentListResponse>;
}

/** `useFolderTree` のオプション。 */
export interface UseFolderTreeOptions {
  /** ツリーの根にするフォルダの取得結果。 */
  detail: FolderDetailResponse;
  /** 通信。 */
  loaders: FolderTreeLoaders;
  /** 文書を絞り込むタグの式。絞り込まないときは空文字。 */
  tag: string;
  /**
   * ツリーで閉じていても、中身を読み込むフォルダの ID。
   * 一覧に出している、選択中のフォルダを指定する。
   */
  alwaysLoadId?: string;
}

/** `useFolderTree` の戻り値。 */
export interface UseFolderTreeResult {
  /** ツリーの状態。 */
  state: FolderTreeState;
  /** 表示する行。 */
  rows: TreeRow[];
  /** フォルダの開閉を切り替える。 */
  toggle: (folderId: string) => void;
  /** フォルダを開く。開いていれば何もしない。 */
  expand: (folderId: string) => void;
  /** 文書の続きを読み込む(続きの読み込みに失敗したときの再試行も兼ねる)。 */
  loadMore: (folderId: string) => void;
  /** 失敗した読み込みを、もう一度行う。フォルダが閉じていても行う。 */
  retry: (folderId: string) => void;
}

/**
 * 読み込みの失敗を、画面に出す理由の文字列にする。
 *
 * @param error - 捕まえた例外。
 * @param fallback - 例外から理由を取れないときの文言。
 * @returns 画面に出す文字列。
 */
export function describeLoadError(error: unknown, fallback: string): string {
  if (error instanceof ProtectedFolderError) {
    return 'パスコードで保護されたフォルダです。フォルダのページで開いてください。';
  }
  return getErrorMessage(error, fallback);
}

/**
 * フォルダのツリーの状態と、開いたフォルダの読み込みを管理する。
 *
 * 開いているフォルダのうち、未読み込みの子フォルダと文書の最初のページを、状態が変わるたびに読み込む。
 * 失敗したものは、`retry` が呼ばれるまで読み込み直さない。
 * 絞り込みのタグが変わったら、文書の読み込み結果を捨てて読み込み直し、古い絞り込みの応答は捨てる。
 * `detail` は最初の状態を作るときだけ使う。別のフォルダのツリーに替えるときは、呼び出し側が `key` を変えて作り直す。
 *
 * @param options - ツリーの根と通信、絞り込みのタグ。
 * @returns ツリーの状態と、操作。
 */
export function useFolderTree(
  options: UseFolderTreeOptions,
): UseFolderTreeResult {
  const { detail, loaders, tag, alwaysLoadId } = options;
  const [state, setState] = useState<FolderTreeState>(() =>
    createFolderTree(detail),
  );

  const stateRef = useRef(state);
  stateRef.current = state;
  const loadersRef = useRef(loaders);
  loadersRef.current = loaders;
  const tagRef = useRef(tag);
  /** 絞り込みが変わるたびに進める。古い絞り込みの応答を捨てる目印。 */
  const generationRef = useRef(0);
  /** 読み込み中の取得の識別子。同じ取得を重ねて始めないために持つ。 */
  const inflightRef = useRef(new Set<string>());

  const startChildren = useCallback((folderId: string) => {
    const entry = stateRef.current.entries[folderId];
    if (!entry) return;
    const key = `c:${folderId}`;
    if (inflightRef.current.has(key)) return;
    inflightRef.current.add(key);
    setState((current) => markLoading(current, folderId, 'children'));
    loadersRef.current
      .loadFolder(entry.folder.slug)
      .then((result) => {
        setState((current) =>
          applyChildren(current, folderId, result.children),
        );
      })
      .catch((error: unknown) => {
        const message = describeLoadError(
          error,
          '子フォルダの読み込みに失敗しました。',
        );
        setState((current) =>
          markError(current, folderId, 'children', message),
        );
      })
      .finally(() => {
        inflightRef.current.delete(key);
      });
  }, []);

  const startDocuments = useCallback(
    (folderId: string, page: number, append: boolean) => {
      const entry = stateRef.current.entries[folderId];
      if (!entry) return;
      const generation = generationRef.current;
      const key = `d:${generation}:${folderId}:${page}`;
      if (inflightRef.current.has(key)) return;
      inflightRef.current.add(key);
      const target = append ? 'more' : 'documents';
      setState((current) => markLoading(current, folderId, target));
      loadersRef.current
        .loadDocuments(
          entry.folder.slug,
          page,
          TREE_DOCUMENTS_PAGE_SIZE,
          tagRef.current,
        )
        .then((result) => {
          if (generation !== generationRef.current) return;
          setState((current) =>
            applyDocuments(
              current,
              folderId,
              result.items,
              result.hasNext,
              append,
            ),
          );
        })
        .catch((error: unknown) => {
          if (generation !== generationRef.current) return;
          const message = describeLoadError(
            error,
            '文書の読み込みに失敗しました。',
          );
          setState((current) => markError(current, folderId, target, message));
        })
        .finally(() => {
          inflightRef.current.delete(key);
        });
    },
    [],
  );

  /** 絞り込みが変わったら、文書だけを捨てて読み込み直す。 */
  const previousTagRef = useRef(tag);
  useEffect(() => {
    if (previousTagRef.current === tag) return;
    previousTagRef.current = tag;
    tagRef.current = tag;
    generationRef.current += 1;
    setState((current) => resetDocuments(current));
  }, [tag]);

  /** 開いているフォルダの、未読み込みの中身を読み込む。 */
  useEffect(() => {
    const loads = listPendingLoads(state);
    const pinned = alwaysLoadId ? state.entries[alwaysLoadId] : undefined;
    if (
      alwaysLoadId &&
      pinned &&
      !loads.some((load) => load.folderId === alwaysLoadId)
    ) {
      loads.push({
        folderId: alwaysLoadId,
        children: pinned.childrenStatus === 'idle',
        documents: pinned.documentsStatus === 'idle',
      });
    }
    for (const load of loads) {
      if (load.children) startChildren(load.folderId);
      if (load.documents) startDocuments(load.folderId, 1, false);
    }
  }, [state, alwaysLoadId, startChildren, startDocuments]);

  const toggle = useCallback((folderId: string) => {
    setState((current) => toggleExpanded(current, folderId));
  }, []);

  const expand = useCallback((folderId: string) => {
    setState((current) => expandFolder(current, folderId));
  }, []);

  const loadMore = useCallback(
    (folderId: string) => {
      const entry = stateRef.current.entries[folderId];
      if (!entry || !entry.hasMoreDocuments) return;
      startDocuments(folderId, entry.documentPage + 1, true);
    },
    [startDocuments],
  );

  const retry = useCallback(
    (folderId: string) => {
      const entry = stateRef.current.entries[folderId];
      if (!entry) return;
      if (entry.childrenStatus === 'error') startChildren(folderId);
      if (entry.documentsStatus === 'error') startDocuments(folderId, 1, false);
    },
    [startChildren, startDocuments],
  );

  const rows = useMemo(() => flattenTree(state), [state]);

  return { state, rows, toggle, expand, loadMore, retry };
}
