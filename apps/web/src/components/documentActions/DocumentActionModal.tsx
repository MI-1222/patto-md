import type { FC, FormEvent, ReactNode } from 'react';
import { ModalShell } from '../ui/ModalShell';
import { CloseSvg } from '../svg';

/** 文書の操作のモーダルの外枠の `props` 定義。 */
export interface DocumentActionModalProps {
  /** 見出し。 */
  title: string;
  /** 見出しの `id` (`aria-labelledby` に使う)。 */
  titleId: string;
  /** 送信中か。送信中は、閉じる操作をすべて無効にする。 */
  isBusy: boolean;
  /** モーダルを閉じる。 */
  onClose: () => void;
  /** 確定の操作。`form` の送信として呼ぶ。 */
  onSubmit: () => void;
  /** 本文。 */
  children: ReactNode;
  /** 確定のボタンの文言。 */
  submitLabel: string;
  /** 送信中の、確定のボタンの文言。 */
  busyLabel: string;
  /** 確定のボタンを押せるか。 */
  canSubmit: boolean;
  /** 確定のボタンを、取り返しのつかない操作の配色にするか。 */
  isDestructive?: boolean;
  /** 開いたときに最初にフォーカスを移す要素の CSS セレクタ。省くと、最初の入力欄か、取り消すボタンへ移す。 */
  initialFocusSelector?: string;
  /** パネルの幅。入力欄が横に長い画面では `lg` にする。既定は `md`。 */
  size?: 'md' | 'lg';
}

/**
 * 文書の操作 (再公開、削除、一括の操作、履歴の設定) のモーダルが共有する外枠。
 *
 * 背景のぼかしを持つ祖先の中から開く場合は、祖先に閉じ込められないよう、
 * 呼び出し側が `createPortal` で `document.body` へ描画すること。
 * フォーカスの管理と閉じる操作は `ModalShell` が扱う。送信中は、閉じる操作を受け付けない。
 * 本文はダイアログの説明 (`aria-describedby`) に結び付け、確認の説明を支援技術が読み上げられるようにする。
 */
export const DocumentActionModal: FC<DocumentActionModalProps> = ({
  title,
  titleId,
  isBusy,
  onClose,
  onSubmit,
  children,
  submitLabel,
  busyLabel,
  canSubmit,
  isDestructive = false,
  initialFocusSelector,
  size = 'md',
}) => {
  /** 本文の入れ物の `id`。ダイアログの説明 (`aria-describedby`) に使う。 */
  const bodyId = `${titleId}-body`;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canSubmit && !isBusy) onSubmit();
  };

  return (
    <ModalShell
      labelledBy={titleId}
      describedBy={bodyId}
      onClose={onClose}
      isBusy={isBusy}
      initialFocusSelectors={[
        ...(initialFocusSelector ? [initialFocusSelector] : []),
        'input, select',
        '[data-cancel]',
      ]}
    >
      <div
        className={`max-h-full w-full ${size === 'lg' ? 'max-w-lg' : 'max-w-md'} overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl`}
      >
        <div className="flex items-center justify-between border-b border-neutral-800 pb-4">
          <h2 id={titleId} className="text-lg font-bold text-neutral-100">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="閉じる"
            className="p-1 text-neutral-400 hover:text-neutral-200 disabled:opacity-50"
          >
            <CloseSvg />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <div id={bodyId} className="space-y-4">
            {children}
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              data-cancel
              onClick={onClose}
              disabled={isBusy}
              className="rounded-lg border border-neutral-700 px-4 py-2 text-sm text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={!canSubmit || isBusy}
              className={`rounded-lg px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50 ${
                isDestructive
                  ? 'bg-red-600 hover:bg-red-500'
                  : 'bg-primary hover:bg-primary-hover'
              }`}
            >
              {isBusy ? busyLabel : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </ModalShell>
  );
};
