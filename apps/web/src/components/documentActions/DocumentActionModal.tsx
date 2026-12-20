import {
  useEffect,
  useRef,
  type FC,
  type FormEvent,
  type ReactNode,
} from 'react';
import { useModalFocus } from '../../lib/ui/modalFocus';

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
 * 文書の延長と削除のモーダルが共有する外枠。
 *
 * 背景のぼかしの祖先に閉じ込められないよう、呼び出し側は `createPortal` で `document.body` へ描画すること。
 * 開いたらフォーカスをモーダルの中へ移し、閉じたら元の要素へ戻す。開いている間は、Tab キーの移動をモーダルの中に閉じ込め、背景を不活性 (`inert`) にする (`useModalFocus`)。
 * Esc と背景のクリックで閉じる (送信中を除く)。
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
  /** モーダルの外枠 (背景を含む)。背景の不活性化と Tab キーの巡回の基準にする。 */
  const rootRef = useRef<HTMLDivElement>(null);
  /** モーダルのカード。開いたときの、フォーカスの移動先を探す範囲。 */
  const dialogRef = useRef<HTMLDivElement>(null);
  /** 本文の入れ物の `id`。ダイアログの説明 (`aria-describedby`) に使う。 */
  const bodyId = `${titleId}-body`;
  /** 背景の上で押し始めたか。中から外へドラッグして離したときに、閉じないようにする。 */
  const isBackdropPressedRef = useRef(false);

  useModalFocus(rootRef);

  useEffect(() => {
    const target =
      (initialFocusSelector
        ? dialogRef.current?.querySelector<HTMLElement>(initialFocusSelector)
        : null) ??
      dialogRef.current?.querySelector<HTMLElement>('input, select') ??
      dialogRef.current?.querySelector<HTMLElement>('[data-cancel]');
    target?.focus();
    // 開いたときだけ、フォーカスを移す。
  }, []);

  useEffect(() => {
    /** Escape キーで閉じる。日本語の変換中の Escape と、送信中は閉じない。 */
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isBusy, onClose]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canSubmit && !isBusy) onSubmit();
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      tabIndex={-1}
      className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-black/60 p-4 backdrop-blur-sm focus:outline-none"
      onMouseDown={(event) => {
        isBackdropPressedRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (
          event.target === event.currentTarget &&
          isBackdropPressedRef.current &&
          !isBusy
        ) {
          onClose();
        }
        isBackdropPressedRef.current = false;
      }}
    >
      <div
        ref={dialogRef}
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
            className="text-neutral-400 hover:text-neutral-200 disabled:opacity-50"
          >
            ✕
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
                  : 'bg-blue-600 hover:bg-blue-500'
              }`}
            >
              {isBusy ? busyLabel : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
