/**
 * 文書一覧の、フォルダでの絞り込みの帯。
 *
 * @module
 */

import { buildFolderPath } from '../../lib/folders/folderView';
import { FolderIcon, CloseSvg } from '../svg';
import { compactButtonClass } from './classes';

/** `FolderScopeBar` の `props`。 */
export interface FolderScopeBarProps {
  /** 絞り込み中のフォルダの名前。 */
  title: string;
  /** 絞り込み中のフォルダの slug と、子孫を含めるか。 */
  scope: { folder: string; descendants: boolean };
  /** 子孫を含めるかの切り替えを受け付けないか。 */
  disabled: boolean;
  /** 絞り込みを変える。`folder` が空なら解除する。 */
  onChange: (next: { folder: string; descendants: boolean }) => void;
}

/**
 * 絞り込み中のフォルダと、解除、子孫を含める切り替え、フォルダのページへのリンクを示す。
 *
 * @param props - フォルダと、変更の通知。
 */
export function FolderScopeBar({
  title,
  scope,
  disabled,
  onChange,
}: FolderScopeBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="inline-flex min-w-0 items-center gap-1 rounded-control border border-accent/40 bg-accent/10 py-1 pr-1 pl-2.5 text-accent max-sm:py-0 pointer-coarse:py-0">
        <span className="min-w-0 wrap-anywhere">フォルダ: {title}</span>
        <button
          type="button"
          onClick={() => onChange({ folder: '', descendants: false })}
          aria-label="フォルダの絞り込みを解除"
          className="-my-0.5 inline-flex shrink-0 items-center justify-center rounded-sm p-1 outline-focus hover:text-fg focus-visible:outline-2 max-sm:my-0 max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:my-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
        >
          <CloseSvg className="size-3" />
        </button>
      </span>
      <button
        type="button"
        onClick={() =>
          onChange({
            folder: scope.folder,
            descendants: !scope.descendants,
          })
        }
        disabled={disabled}
        aria-pressed={scope.descendants}
        className={compactButtonClass(scope.descendants ? 'accent' : 'muted')}
      >
        下の階層も含める
      </button>
      <a
        href={buildFolderPath(scope.folder)}
        className={`ml-auto ${compactButtonClass('muted')}`}
      >
        <FolderIcon className="size-3.5" />
        フォルダのページを開く
      </a>
    </div>
  );
}
