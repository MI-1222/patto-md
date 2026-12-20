import type { FC } from 'react';
import type { DocumentListItem } from '@patto-md/shared';
import {
  formatRemainingTime,
  isExpiringSoon,
} from '../../../lib/documents/expiry';
import { foldTags } from '../../../lib/documents/tagFold';
import type { TreeFolder } from '../../../lib/folders/folderTree';
import { DocumentIcon, FolderIcon } from '../../svg/ActionIcons';
import { describeFolderHover } from '../tree/FolderTree';

/** フォルダの中身の表の `props` 定義。 */
export interface FolderContentsTableProps {
  /** 表の先頭に出す子フォルダ。 */
  folders: TreeFolder[];
  /** 文書。 */
  documents: DocumentListItem[];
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

/**
 * 文書の行にカーソルを重ねたときの説明を作る。
 *
 * @param document - 文書。
 * @returns ブラウザの `title` に出す文字列。
 */
export function describeDocumentHover(document: DocumentListItem): string {
  const lines = [document.title];
  if (document.description) {
    lines.push(document.description);
  }
  if (document.folder) {
    lines.push(`フォルダ: ${document.folder.title}`);
  }
  lines.push(`作成: ${document.createdAt.slice(0, 10)}`);
  return lines.join('\n');
}

/**
 * 選んだフォルダの中身(子フォルダと文書)を出す表。
 *
 * 列はタイトル、タグ、期限の 3 つ。フォルダと作成日などは、行にカーソルを重ねたときに出す。
 * 子フォルダの行は選ぶとそのフォルダへ移り、文書の行はリンクで、すぐ文書のページを開く。
 */
export const FolderContentsTable: FC<FolderContentsTableProps> = ({
  folders,
  documents,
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
  const now = Date.now();
  /** 空の表示を出すか。絞り込み中は、子フォルダがあっても、一致する文書が無ければ出す。 */
  const isEmpty =
    status === 'loaded' &&
    documents.length === 0 &&
    (isFiltered || folders.length === 0);

  return (
    <div className="min-w-0">
      <table className="w-full table-fixed border-collapse text-sm">
        <caption className="sr-only">フォルダの中身</caption>
        <thead>
          <tr className="border-b border-neutral-800 text-left text-xs text-neutral-500">
            <th scope="col" className="py-2 pr-3 font-medium">
              タイトル
            </th>
            <th
              scope="col"
              className="hidden w-2/5 py-2 pr-3 font-medium sm:table-cell"
            >
              タグ
            </th>
            <th scope="col" className="w-24 py-2 font-medium">
              期限
            </th>
          </tr>
        </thead>
        <tbody>
          {folders.map((folder) => (
            <tr
              key={`folder:${folder.id}`}
              title={describeFolderHover(folder)}
              className="border-b border-neutral-900 hover:bg-neutral-800/40"
            >
              <td className="py-2 pr-3">
                <button
                  type="button"
                  onClick={() => onSelectFolder(folder.id)}
                  className="flex w-full min-w-0 items-center gap-2 text-left text-neutral-100 hover:text-blue-300"
                >
                  <FolderIcon className="size-4 shrink-0 text-neutral-400" />
                  <span className="truncate">{folder.title}</span>
                </button>
              </td>
              <td className="hidden py-2 pr-3 text-neutral-600 sm:table-cell">
                -
              </td>
              <td className="py-2 text-neutral-600">-</td>
            </tr>
          ))}
          {documents.map((document) => {
            const { visible, hiddenCount } = foldTags(document.tags);
            const soon = isExpiringSoon(document.expiresAt, now);
            return (
              <tr
                key={`document:${document.id}`}
                title={describeDocumentHover(document)}
                className="border-b border-neutral-900 hover:bg-neutral-800/40"
              >
                <td className="py-2 pr-3">
                  <a
                    href={`/p/${encodeURIComponent(document.id)}`}
                    className="flex min-w-0 items-center gap-2 text-neutral-200 hover:text-blue-300"
                  >
                    <DocumentIcon className="size-4 shrink-0 text-neutral-500" />
                    <span className="truncate">{document.title}</span>
                  </a>
                </td>
                <td className="hidden py-2 pr-3 sm:table-cell">
                  <div className="flex flex-wrap gap-1">
                    {visible.map((tag) => (
                      <span
                        key={tag}
                        className="max-w-full truncate rounded border border-neutral-700 px-1.5 py-0.5 text-xs text-neutral-300"
                      >
                        {tag}
                      </span>
                    ))}
                    {hiddenCount > 0 && (
                      <span className="px-1 py-0.5 text-xs text-neutral-500">
                        ほか {hiddenCount} 件
                      </span>
                    )}
                  </div>
                </td>
                <td
                  className={`py-2 text-xs ${soon ? 'text-amber-300' : 'text-neutral-400'}`}
                >
                  {formatRemainingTime(document.expiresAt, now)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <div className="mt-3 space-y-2 text-sm">
        {status === 'loading' && (
          <p role="status" className="text-neutral-400">
            読み込み中です。
          </p>
        )}
        {status === 'error' && (
          <div role="alert" className="text-red-300">
            <p>{errorMessage ?? '文書の読み込みに失敗しました。'}</p>
            <button
              type="button"
              onClick={onRetry}
              className="mt-1 rounded border border-neutral-700 px-3 py-1 text-neutral-200 hover:bg-neutral-800"
            >
              もう一度読み込む
            </button>
          </div>
        )}
        {isEmpty && (
          <p className="text-neutral-500">
            {isFiltered
              ? '絞り込みの条件に一致する文書はありません。'
              : 'このフォルダは空です。'}
          </p>
        )}
        {status === 'loaded' && hasMore && (
          <div>
            {moreErrorMessage && (
              <p role="alert" className="mb-1 text-red-300">
                {moreErrorMessage}
              </p>
            )}
            <button
              type="button"
              disabled={isLoadingMore}
              onClick={onLoadMore}
              className="rounded border border-neutral-700 px-3 py-1 text-neutral-200 hover:bg-neutral-800 disabled:cursor-wait disabled:opacity-50"
            >
              {isLoadingMore
                ? '読み込み中...'
                : moreErrorMessage
                  ? 'もう一度読み込む'
                  : 'さらに読み込む'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
