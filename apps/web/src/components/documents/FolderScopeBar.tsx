/**
 * 文書一覧の、フォルダでの絞り込みの帯。
 *
 * @module
 */

import { buildFolderPath } from '../../lib/folders/folderView';
import { FolderIcon, CloseSvg } from '../svg';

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
      <span className="inline-flex items-center gap-1 rounded-lg border border-blue-500/50 bg-blue-500/10 py-1 pr-1 pl-2.5 text-blue-300">
        <span>フォルダ: {title}</span>
        <button
          type="button"
          onClick={() => onChange({ folder: '', descendants: false })}
          aria-label="フォルダの絞り込みを解除"
          className="-my-0.5 rounded p-1 text-blue-300/80 hover:text-blue-100"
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
        className={`inline-flex items-center rounded-lg border px-2.5 py-1 transition-colors disabled:cursor-wait ${
          scope.descendants
            ? 'border-blue-500/50 bg-blue-500/10 text-blue-300'
            : 'border-neutral-800 bg-neutral-900/60 text-neutral-400 hover:text-neutral-200'
        }`}
      >
        下の階層も含める
      </button>
      <a
        href={buildFolderPath(scope.folder)}
        className="ml-auto inline-flex items-center gap-1 rounded-lg border border-neutral-800 bg-neutral-900/60 px-2.5 py-1 text-neutral-300 transition-colors hover:text-neutral-100 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none"
      >
        <FolderIcon className="size-3.5 text-neutral-500" />
        フォルダのページを開く
      </a>
    </div>
  );
}
