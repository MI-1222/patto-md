/**
 * 閲覧画面の見出し。所属フォルダへの入口と題名を並べる。
 *
 * @module
 */
import type { DocumentResponse } from '@patto-md/shared';
import { buildFolderPath } from '../../lib/folders/folderView';
import { FolderIcon } from '../svg/ActionIcons';
import { DOCUMENT_TITLE_ID } from '../../lib/ui/elementIds';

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
    <header className="print:pb-4">
      {folder && (
        <a
          href={buildFolderPath(folder.slug)}
          title="このフォルダのページを開く"
          className="mb-2 inline-flex max-w-full items-center gap-1.5 rounded-sm text-xs text-fg-muted outline-focus transition-colors hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 print:hidden"
        >
          <FolderIcon className="size-3.5 shrink-0" />
          <span className="truncate">{folder.title}</span>
        </a>
      )}
      {/* 公開直後の案内を閉じたときに、フォーカスの移し先にする。 */}
      <h1
        id={DOCUMENT_TITLE_ID}
        tabIndex={-1}
        className="text-[22px] leading-snug font-bold tracking-tight wrap-anywhere text-heading sm:text-[28px]"
      >
        {title}
      </h1>
    </header>
  );
}
