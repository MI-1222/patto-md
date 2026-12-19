import { useEffect, useRef, type RefObject } from 'react';

/** ダイアログの中で、`Tab` で移れる要素。 */
const FOCUSABLE_SELECTOR =
  'button:not([disabled]), input:not([disabled]), a[href]';

/**
 * モーダルのダイアログに、キーボード操作の振る舞いを与える。
 *
 * - 開いた時点で、指定した要素へフォーカスを移し、閉じたときに元の要素へ戻す。
 * - `Escape` で閉じる。日本語の変換中の `Escape` では閉じない。
 * - `Tab` と `Shift+Tab` は、ダイアログの中だけで循環させる。
 *
 * @param dialogRef - ダイアログの要素。
 * @param initialFocusRef - 開いた時点でフォーカスを移す要素。
 * @param onClose - 閉じる操作。
 */
export function useDialogBehavior(
  dialogRef: RefObject<HTMLElement | null>,
  initialFocusRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    initialFocusRef.current?.focus();
    return () => previous?.focus();
  }, [initialFocusRef]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      const dialog = dialogRef.current;
      const focusable =
        dialog?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (!dialog || !focusable || focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const outside = !dialog.contains(active);
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [dialogRef]);
}
