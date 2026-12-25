import type { FC, ReactNode } from 'react';
import {
  CheckIcon,
  DownloadIcon,
  FolderIcon,
  RenewIcon,
  TrashIcon,
} from '../../svg/ActionIcons';
import { CloseSvg } from '../../svg';

/** 一括の操作のバーの `props` 定義。 */
export interface BulkActionBarProps {
  /** 選択している文書の数。 */
  selectedCount: number;
  /** 一覧に出ている文書の数。 */
  visibleCount: number;
  /**
   * 選択した文書を、整理、再公開、削除できるか。
   * 1 件でも管理できない文書を含むと `false` で、その理由を `manageDisabledReason` に添える。
   */
  canManage: boolean;
  /** 整理、再公開、削除を押せない理由。 */
  manageDisabledReason: string;
  /** ダウンロードの処理中の進捗。処理中でなければ `null`。 */
  downloadProgress: { completed: number; total: number } | null;
  /** ダウンロードなどの結果の案内。無ければ `null`。 */
  notice: string | null;
  /** 一覧の文書をすべて選ぶ、またはすべて解除する。 */
  onToggleAll: () => void;
  /** 選択を解除する。 */
  onClear: () => void;
  /** 選択した文書を、zip でダウンロードする。 */
  onDownload: () => void;
  /** 整理のモーダルを開く。 */
  onOrganize: () => void;
  /** 再公開のモーダルを開く。 */
  onRenew: () => void;
  /** 削除のモーダルを開く。 */
  onDelete: () => void;
  /** 案内を閉じる。 */
  onDismissNotice: () => void;
}

/** バーのボタンに共通のクラス。 */
const BAR_BUTTON_CLASS =
  'inline-flex items-center gap-1.5 max-sm:min-h-11 pointer-coarse:min-h-11 rounded-lg border border-neutral-800 bg-neutral-900/60 px-2.5 py-1.5 text-xs text-neutral-200 transition-colors hover:border-neutral-700 hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-neutral-800 disabled:hover:bg-neutral-900/60';

/**
 * 文書の一覧の上に置く、一括の操作のバー。
 *
 * 何も選んでいない間は、全件の選択だけを出す。選ぶと、選択の件数と、
 * ダウンロード、整理、再公開、削除のボタンを出す。件数は `role="status"` で伝える。
 */
export const BulkActionBar: FC<BulkActionBarProps> = ({
  selectedCount,
  visibleCount,
  canManage,
  manageDisabledReason,
  downloadProgress,
  notice,
  onToggleAll,
  onClear,
  onDownload,
  onOrganize,
  onRenew,
  onDelete,
  onDismissNotice,
}) => {
  const isAllSelected = visibleCount > 0 && selectedCount === visibleCount;
  const isDownloading = downloadProgress !== null;
  const manageTitle = canManage ? undefined : manageDisabledReason;

  /** 管理の操作のボタン。 */
  const manageButton = (
    label: string,
    icon: ReactNode,
    onClick: () => void,
    extraClass = '',
  ) => (
    <button
      type="button"
      onClick={onClick}
      disabled={!canManage || isDownloading}
      title={manageTitle}
      className={`${BAR_BUTTON_CLASS} ${extraClass}`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div className="space-y-2 pb-3">
      <div
        role="toolbar"
        aria-label="一括の操作"
        className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs"
      >
        <button
          type="button"
          onClick={onToggleAll}
          aria-pressed={isAllSelected}
          className={BAR_BUTTON_CLASS}
        >
          <CheckIcon
            className={`size-3.5 ${isAllSelected ? 'text-emerald-400' : 'text-neutral-500'}`}
          />
          {isAllSelected ? 'すべての選択を解除' : 'このページをすべて選択'}
        </button>

        {selectedCount > 0 && (
          <>
            <span role="status" className="font-medium text-emerald-300">
              {selectedCount} 件を選択中
            </span>
            <button
              type="button"
              onClick={onClear}
              className="inline-flex items-center text-neutral-400 underline-offset-2 hover:text-neutral-200 hover:underline max-sm:min-h-11 pointer-coarse:min-h-11"
            >
              選択を解除
            </button>
            <span className="mx-1 hidden h-4 w-px bg-neutral-800 sm:block" />
            <button
              type="button"
              onClick={onDownload}
              disabled={isDownloading}
              title="Markdownを、zipにまとめてダウンロード"
              className={BAR_BUTTON_CLASS}
            >
              <DownloadIcon className="size-3.5 text-neutral-400" />
              {isDownloading
                ? `取得しています... (${downloadProgress.completed} / ${downloadProgress.total})`
                : 'ダウンロード (zip)'}
            </button>
            {manageButton(
              '整理',
              <FolderIcon className="size-3.5 text-neutral-400" />,
              onOrganize,
            )}
            {manageButton(
              '延長',
              <RenewIcon className="size-3.5 text-neutral-400" />,
              onRenew,
            )}
            {manageButton(
              '削除',
              <TrashIcon className="size-3.5 text-red-300/80" />,
              onDelete,
              'text-red-300 hover:border-red-500/40 hover:bg-red-500/10',
            )}
          </>
        )}
      </div>

      {selectedCount > 0 && !canManage && (
        <p className="text-[11px] text-fg-subtle">{manageDisabledReason}</p>
      )}

      {notice !== null && (
        <p
          role="alert"
          className="flex items-center justify-between gap-3 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] leading-relaxed text-amber-300"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={onDismissNotice}
            aria-label="案内を閉じる"
            className="-my-1 inline-flex shrink-0 items-center justify-center p-1 text-amber-300/70 hover:text-amber-200 max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <CloseSvg />
          </button>
        </p>
      )}
    </div>
  );
};
