import { useMemo, type FC } from 'react';
import { getApiBaseUrl } from '../../lib/api/client';
import { parseFolderSlugFromPath } from '../../lib/folders/folderView';
import { FolderPageContainer } from './FolderPageContainer';

/**
 * フォルダのページの殻の中身。
 *
 * 静的な殻の HTML には、フォルダの情報が無い。ブラウザが、開いたパスから slug を、クエリから絞り込みと表示を読み、
 * API からフォルダを取得して描画する (`FolderPageContainer`)。ブラウザだけで描画する前提である。
 * slug の形式が正しくないパスは、存在しないフォルダとして扱う。
 */
export const FolderPageShell: FC = () => {
  const { slug, initialTag, initialView } = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return {
      slug: parseFolderSlugFromPath(window.location.pathname),
      initialTag: params.get('tag') ?? '',
      initialView: params.get('view') ?? '',
    };
  }, []);
  const apiBaseUrl = useMemo(() => getApiBaseUrl(), []);

  if (!slug) {
    return (
      <p role="alert" className="text-sm text-neutral-300">
        フォルダが見つかりません。
      </p>
    );
  }

  return (
    <FolderPageContainer
      slug={slug}
      initialTag={initialTag}
      initialView={initialView}
      apiBaseUrl={apiBaseUrl}
    />
  );
};
