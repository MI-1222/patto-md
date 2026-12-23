/**
 * モーダルの外枠。背景、フォーカスの管理、閉じる操作を扱う。
 */

import { useEffect, useRef, type FC, type ReactNode } from 'react';
import { useModalFocus } from '../../lib/ui/modalFocus';

/** 背景の既定の見た目。 */
export const MODAL_OVERLAY_CLASS =
  'fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-black/60 p-4 backdrop-blur-sm focus:outline-none';

/** フェードインしない背景の見た目。 */
export const STATIC_MODAL_OVERLAY_CLASS =
  'fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm focus:outline-none';

/** `ModalShell` の `props`。 */
export interface ModalShellProps {
  /** 見出しの要素の `id`。 */
  labelledBy: string;
  /** 説明の要素の `id`。 */
  describedBy?: string;
  /** Esc キーか背景のクリックで閉じるときに呼ぶ。省くと、どちらでも閉じない。 */
  onClose?: () => void;
  /** 背景のクリックでも閉じるか。`false` にすると、Esc キーだけで閉じる。 */
  closeOnBackdrop?: boolean;
  /** 送信中か。送信中は、Esc キーと背景のクリックで閉じない。 */
  isBusy?: boolean;
  /**
   * 開いたときにフォーカスを移す要素の CSS セレクタ。先頭から順に探し、最初に見つかった要素へ移す。
   * 省くか、どれも見つからなければ移さない。
   */
  initialFocusSelectors?: readonly string[];
  /** 背景のクラス。指定する場合は、`focus:outline-none` を含める。 */
  className?: string;
  /** モーダルのカード。 */
  children: ReactNode;
}

/**
 * モーダルの外枠。
 *
 * 開いている間は、Tab キーの移動をモーダルの中に閉じ込め、背景を不活性 (`inert`) にする。
 * 閉じたら、開く前の要素へフォーカスを戻す (`useModalFocus`)。
 * Esc キーと背景のクリックで閉じる。日本語の変換中の Esc キーと、中で押して背景の上で離した操作では閉じない。
 * どちらで閉じるかは、`onClose` と `closeOnBackdrop` で絞れる。
 *
 * この部品を描画する側の `useEffect` は、この部品の後に実行されるため、そこで最初のフォーカスを移してもよい。
 * 中身の部品の `useEffect` と `autoFocus` は、この部品より先に動く。そこでフォーカスを移すと、戻し先を覚えられない。
 *
 * @param props - 見出しと説明の `id`、閉じる操作、中身。
 */
export const ModalShell: FC<ModalShellProps> = ({
  labelledBy,
  describedBy,
  onClose,
  closeOnBackdrop = true,
  isBusy = false,
  initialFocusSelectors,
  className = MODAL_OVERLAY_CLASS,
  children,
}) => {
  /** モーダルの外枠 (背景を含む)。背景の不活性化と Tab キーの巡回の基準にする。 */
  const rootRef = useRef<HTMLDivElement>(null);
  /** 背景の上で押し始めたか。中から外へドラッグして離したときに、閉じないようにする。 */
  const isBackdropPressedRef = useRef(false);

  useModalFocus(rootRef);

  useEffect(() => {
    for (const selector of initialFocusSelectors ?? []) {
      const target = rootRef.current?.querySelector<HTMLElement>(selector);
      if (target) {
        target.focus();
        return;
      }
    }
    // 開いたときだけ、フォーカスを移す。
  }, []);

  useEffect(() => {
    /** Escape キーで閉じる。日本語の変換中の Escape と、送信中は閉じない。 */
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && !isBusy) {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isBusy, onClose]);

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      tabIndex={-1}
      className={className}
      onMouseDown={(event) => {
        isBackdropPressedRef.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (
          closeOnBackdrop &&
          event.target === event.currentTarget &&
          isBackdropPressedRef.current &&
          !isBusy
        ) {
          onClose?.();
        }
        isBackdropPressedRef.current = false;
      }}
    >
      {children}
    </div>
  );
};
