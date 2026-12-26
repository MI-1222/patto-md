/**
 * 閲覧画面の見出し。所属フォルダへの入口と題名を並べる。
 *
 * @module
 */
import type { DocumentResponse } from '@patto-md/shared';
import { buildFolderPath } from '../../lib/folders/folderView';
import { FolderIcon } from '../svg/ActionIcons';
import { DOCUMENT_TITLE_ID } from '../../lib/ui/elementIds';
import { TOUCH_TARGET_CLASS } from '../ui/classes';
import { OutlineMenu } from './OutlineMenu';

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

/**
 * 閲覧画面の見出し。幅の狭い画面では、フォルダの入口の行の右端に目次のボタンを置く。
 *
 * 目次のボタンは描画の後に現れるため、行の高さは `global.css` が先に確保する。
 */
export function DocumentHeading({ title, folder }: DocumentHeadingProps) {
  return (
    <header className="print:pb-4">
      {/* 余白は、フォルダの入口 (直下の a) と、表示中のボタンがある場合だけ取る。目次の一覧にも a がある。 */}
      <div
        data-heading-row=""
        className="flex items-center justify-between gap-2 has-[>a]:mb-2 max-xl:has-[button]:mb-2 print:hidden"
      >
        {folder && (
          <a
            href={buildFolderPath(folder.slug)}
            title="このフォルダのページを開く"
            className={`inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-sm text-xs text-fg-muted outline-focus transition-colors hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 ${TOUCH_TARGET_CLASS}`}
          >
            <FolderIcon className="size-3.5 shrink-0" />
            <span className="truncate">{folder.title}</span>
          </a>
        )}
        <OutlineMenu buttonClassName="min-h-8 max-sm:min-h-11 pointer-coarse:min-h-11" />
      </div>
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
