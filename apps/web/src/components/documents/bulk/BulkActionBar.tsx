import type { FC, ReactNode, Ref } from 'react';
import {
  CheckIcon,
  DownloadIcon,
  FolderIcon,
  RenewIcon,
  TrashIcon,
} from '../../svg/ActionIcons';
import { CloseSvg } from '../../svg';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';
import { compactButtonClass } from '../classes';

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
  /** 「このページをすべて選択」のボタンの参照。操作の後に、フォーカスを移すために使う。 */
  toggleAllRef?: Ref<HTMLButtonElement>;
}

/**
 * 文書の一覧に添える、一括の操作のバー。`flex flex-col` の親の中で、一覧の直前に置く。
 *
 * 何も選んでいない間は、全件の選択だけを一覧の上に出す。選ぶと、選択の件数と、
 * ダウンロード、整理、再公開、削除のボタンを、画面の下端に固定して出す。
 * 押した行を動かさず、下の行を選んでも件数と操作が見えるようにするためである。
 * 読む順と Tab の順は、一覧の前のままにする。件数は `role="status"` で伝える。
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
  toggleAllRef,
}) => {
  const isAllSelected = visibleCount > 0 && selectedCount === visibleCount;
  const isDownloading = downloadProgress !== null;
  const manageTitle = canManage ? undefined : manageDisabledReason;

  /** 管理の操作のボタン。`action` は、モーダルを閉じた後にフォーカスを戻すための目印にする。 */
  const manageButton = (
    action: 'bulkOrganize' | 'bulkRenew' | 'bulkDelete',
    label: string,
    icon: ReactNode,
    onClick: () => void,
  ) => (
    <button
      type="button"
      data-bulk-action={action}
      onClick={onClick}
      disabled={!canManage || isDownloading}
      title={manageTitle}
      className={compactButtonClass(
        action === 'bulkDelete' ? 'danger' : 'default',
      )}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <div role="toolbar" aria-label="一括の操作" className="contents">
      <div className="pb-3">
        <button
          ref={toggleAllRef}
          type="button"
          onClick={onToggleAll}
          aria-pressed={isAllSelected}
          className={compactButtonClass('default')}
        >
          <CheckIcon
            className={`size-3.5 ${isAllSelected ? 'text-success' : 'text-fg-subtle'}`}
          />
          {isAllSelected ? 'すべての選択を解除' : 'このページをすべて選択'}
        </button>
      </div>

      {(selectedCount > 0 || notice !== null) && (
        <div className="sticky bottom-0 z-20 order-last space-y-2 border-t border-line bg-canvas py-2 text-xs">
          {selectedCount > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span role="status" className="font-medium text-success">
                {selectedCount} 件を選択中
              </span>
              <button
                type="button"
                onClick={onClear}
                className={`inline-flex items-center px-1 text-fg-muted underline-offset-2 outline-focus hover:text-fg hover:underline focus-visible:outline-2 ${TOUCH_TARGET_CLASS}`}
              >
                選択を解除
              </button>
              <button
                type="button"
                data-bulk-action="bulkDownload"
                onClick={onDownload}
                disabled={isDownloading}
                title="Markdownを、zipにまとめてダウンロード"
                className={compactButtonClass('default')}
              >
                <DownloadIcon className="size-3.5 text-fg-muted" />
                {isDownloading
                  ? `取得しています... (${downloadProgress.completed} / ${downloadProgress.total})`
                  : 'ダウンロード (zip)'}
              </button>
              {manageButton(
                'bulkOrganize',
                '整理',
                <FolderIcon className="size-3.5 text-fg-muted" />,
                onOrganize,
              )}
              {manageButton(
                'bulkRenew',
                '延長',
                <RenewIcon className="size-3.5 text-fg-muted" />,
                onRenew,
              )}
              {manageButton(
                'bulkDelete',
                '削除',
                <TrashIcon className="size-3.5" />,
                onDelete,
              )}
            </div>
          )}

          {selectedCount > 0 && !canManage && (
            <p className="text-fg-muted">{manageDisabledReason}</p>
          )}

          {notice !== null && (
            <p
              role="alert"
              className="flex items-center justify-between gap-3 rounded-control border border-warning/40 bg-warning/10 px-2.5 py-1.5 leading-relaxed text-warning"
            >
              <span>{notice}</span>
              <button
                type="button"
                onClick={onDismissNotice}
                aria-label="案内を閉じる"
                className="-my-1 inline-flex shrink-0 items-center justify-center p-1 text-fg-muted hover:text-fg max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              >
                <CloseSvg />
              </button>
            </p>
          )}
        </div>
      )}
    </div>
  );
};
