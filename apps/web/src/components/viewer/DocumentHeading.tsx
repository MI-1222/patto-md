/**
 * 閲覧画面の見出し。所属フォルダへの入口と題名を並べる。
 *
 * @module
 */
import type { DocumentResponse } from '@patto-md/shared';
import { buildFolderPath } from '../../lib/folders/folderView';
import { FolderIcon } from '../svg/ActionIcons';

/** `DocumentHeading` の `props`。 */
export interface DocumentHeadingProps {
  /** 文書の題名。 */
  title: string;
  /**
   * 所属するフォルダ。
   * 限定公開とパスコード保護のフォルダは、API が応答から省くため、入口を出さない。
   */
  folder?: DocumentResponse['folder'];
}

/** 閲覧画面の見出し。 */
export function DocumentHeading({ title, folder }: DocumentHeadingProps) {
  return (
    <header className="border-b border-neutral-800 p-6 sm:p-8 print:border-0 print:px-0 print:pt-0 print:pb-4">
      {folder && (
        <a
          href={buildFolderPath(folder.slug)}
          title="このフォルダのページを開く"
          className="mb-3 inline-flex max-w-full items-center gap-1.5 rounded text-xs text-neutral-400 transition-colors hover:text-blue-400 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none print:hidden"
        >
          <FolderIcon className="size-3.5 shrink-0 text-neutral-500" />
          <span className="truncate">{folder.title}</span>
        </a>
      )}
      <h1 className="text-2xl font-bold tracking-tight wrap-anywhere text-neutral-100 sm:text-3xl">
        {title}
      </h1>
    </header>
  );
}
