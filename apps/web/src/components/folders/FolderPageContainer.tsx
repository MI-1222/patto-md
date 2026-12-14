import { useCallback, useEffect, useMemo, useState, type FC } from 'react';
import type { FolderDetailResponse } from '@patto-md/shared';
import {
  ApiError,
  fetchDocuments,
  fetchFolder,
  ProtectedFolderError,
  type ProtectedFolderSummary,
} from '../../lib/api/client';
import { findFolderPath } from '../../lib/folders/folderView';
import { FolderContentsTable } from './FolderContentsTable';
import { FolderHeader } from './FolderHeader';
import { FolderTree } from './FolderTree';
import { useFolderTree, type FolderTreeLoaders } from './useFolderTree';

/** フォルダのページの `props` 定義。 */
export interface FolderPageContainerProps {
  /** URL で指定されたフォルダの slug(正規の slug)。 */
  slug: string;
  /** サーバーで取得できたフォルダの詳細。取得できなかったときは省く。 */
  initialDetail?: FolderDetailResponse;
  /** サーバーで、パスコードが必要と分かったフォルダの情報。 */
  protectedFolder?: ProtectedFolderSummary;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
}

/** 選んだフォルダの中身と、階層のツリーを並べる作業の画面。 */
const FolderWorkspace: FC<{
  detail: FolderDetailResponse;
  apiBaseUrl: string;
}> = ({ detail, apiBaseUrl }) => {
  const loaders = useMemo<FolderTreeLoaders>(
    () => ({
      loadFolder: async (slug) =>
        (await fetchFolder({ slug, baseUrl: apiBaseUrl })).data,
      loadDocuments: async (slug, page, limit, tag) =>
        (
          await fetchDocuments({
            folder: slug,
            page,
            limit,
            tag,
            baseUrl: apiBaseUrl,
          })
        ).data,
    }),
    [apiBaseUrl],
  );
  const [selectedId, setSelectedId] = useState(detail.id);
  const tree = useFolderTree({
    detail,
    loaders,
    tag: '',
    alwaysLoadId: selectedId,
  });

  const entry = tree.state.entries[selectedId] ?? tree.state.entries[detail.id];
  const path = findFolderPath(tree.state, entry.folder.id) ?? [entry.folder];

  const { expand } = tree;
  const selectFolder = useCallback(
    (folderId: string) => {
      setSelectedId(folderId);
      expand(folderId);
    },
    [expand],
  );

  const openDocument = useCallback((documentId: string) => {
    window.location.href = `/p/${encodeURIComponent(documentId)}`;
  }, []);

  const folders = entry.childIds
    .map((id) => tree.state.entries[id]?.folder)
    .filter((folder) => folder !== undefined);

  const hasLoadError =
    entry.childrenStatus === 'error' || entry.documentsStatus === 'error';
  const isLoading =
    entry.childrenStatus === 'idle' ||
    entry.childrenStatus === 'loading' ||
    entry.documentsStatus === 'idle' ||
    entry.documentsStatus === 'loading';
  const status = hasLoadError ? 'error' : isLoading ? 'loading' : 'loaded';

  return (
    <div className="space-y-6">
      <FolderHeader
        ancestors={detail.ancestors}
        path={path}
        onSelectFolder={selectFolder}
      />
      <div className="grid gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <FolderTree
          rows={tree.rows}
          selectedFolderId={entry.folder.id}
          onToggleFolder={tree.toggle}
          onSelectFolder={selectFolder}
          onOpenDocument={(document) => openDocument(document.id)}
          onLoadMore={tree.loadMore}
          onRetry={tree.retry}
        />
        <FolderContentsTable
          folders={folders}
          documents={entry.documents}
          status={status}
          errorMessage={entry.childrenError ?? entry.documentsError}
          hasMore={entry.hasMoreDocuments}
          isLoadingMore={entry.isLoadingMore}
          moreErrorMessage={entry.moreError}
          isFiltered={false}
          onSelectFolder={selectFolder}
          onRetry={() => tree.retry(entry.folder.id)}
          onLoadMore={() => tree.loadMore(entry.folder.id)}
        />
      </div>
    </div>
  );
};

/** フォルダの取得の状態。 */
type FolderLoadState =
  | { phase: 'ready'; detail: FolderDetailResponse }
  | { phase: 'checking' }
  | { phase: 'locked'; folder: ProtectedFolderSummary }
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
  apiBaseUrl,
}) => {
  const [loadState, setLoadState] = useState<FolderLoadState>(() =>
    initialDetail
      ? { phase: 'ready', detail: initialDetail }
      : { phase: 'checking' },
  );

  const load = useCallback(async () => {
    setLoadState({ phase: 'checking' });
    try {
      const { data } = await fetchFolder({ slug, baseUrl: apiBaseUrl });
      setLoadState({ phase: 'ready', detail: data });
    } catch (error) {
      if (error instanceof ProtectedFolderError) {
        setLoadState({ phase: 'locked', folder: error.folder });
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
      }
    }
  }, [slug, apiBaseUrl]);

  useEffect(() => {
    if (!initialDetail) void load();
  }, [initialDetail, load]);

  switch (loadState.phase) {
    case 'ready':
      return (
        <FolderWorkspace
          key={loadState.detail.id}
          detail={loadState.detail}
          apiBaseUrl={apiBaseUrl}
        />
      );
    case 'checking':
      return (
        <p role="status" className="text-sm text-neutral-400">
          {protectedFolder
            ? `${protectedFolder.title} を確認しています。`
            : 'フォルダを読み込んでいます。'}
        </p>
      );
    case 'locked':
      return (
        <section className="space-y-2">
          <h1 className="text-lg font-semibold text-neutral-100">
            {loadState.folder.title}
          </h1>
          <p className="text-sm text-neutral-400">
            このフォルダはパスコードで保護されています。
          </p>
        </section>
      );
    case 'notFound':
      return (
        <p role="alert" className="text-sm text-neutral-300">
          フォルダが見つかりません。
        </p>
      );
    default:
      return (
        <div role="alert" className="space-y-2 text-sm text-red-300">
          <p>{loadState.message}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded border border-neutral-700 px-3 py-1 text-neutral-200 hover:bg-neutral-800"
          >
            もう一度読み込む
          </button>
        </div>
      );
  }
};
