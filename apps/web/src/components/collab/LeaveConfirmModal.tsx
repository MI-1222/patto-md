/**
 * 同時編集を終える前の確認。
 */

import { useEffect, useRef } from 'react';

/** `LeaveConfirmModal` の `props`。 */
export interface LeaveConfirmModalProps {
  /** 未保存の編集があるか。ある場合は、終える前に保存を要求する。 */
  hasUnsavedEdits: boolean;
  /** 終える。 */
  onConfirm: () => void;
  /** 取りやめる。 */
  onCancel: () => void;
}

/**
 * 同時編集を終えるかの確認。
 *
 * 開いた時点で、取りやめるボタンへフォーカスを移す。`Escape` で取りやめる。
 *
 * @param props - 未保存の編集の有無と、操作の通知。
 */
export function LeaveConfirmModal({
  hasUnsavedEdits,
  onConfirm,
  onCancel,
}: LeaveConfirmModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const pressedOnBackdrop = useRef(false);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  // 開いた時点で、取りやめるボタンへフォーカスを移し、閉じたときに元の位置へ戻す。
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => previous?.focus();
  }, []);

  useEffect(() => {
    /**
     * `Escape` で閉じる。日本語の変換中の `Escape` では閉じない。
     * `Tab` は、ダイアログの中だけで循環させる。
     */
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) {
        onCancelRef.current();
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled])',
      );
      if (!focusable || focusable.length === 0) {
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (
        event.shiftKey &&
        (active === first || !dialogRef.current?.contains(active))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (active === last || !dialogRef.current?.contains(active))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="collab-leave-title"
      aria-describedby="collab-leave-body"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        // ダイアログの中で押して、背景の上で離した場合は、取りやめにしない。
        pressedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        if (pressedOnBackdrop.current && event.target === event.currentTarget) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="w-full max-w-md rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl"
      >
        <h2
          id="collab-leave-title"
          className="text-lg font-bold text-neutral-100"
        >
          同時編集を終えますか
        </h2>
        <p id="collab-leave-body" className="mt-2 text-sm text-neutral-400">
          {hasUnsavedEdits
            ? '未保存の編集は、いま保存します。'
            : '未保存の編集はありません。'}
          ほかの人が残っている間は、その人たちの同時編集は続きます。
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="min-h-9 rounded-lg border border-neutral-700 px-4 text-sm text-neutral-300 hover:bg-neutral-800"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="min-h-9 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-500"
          >
            {hasUnsavedEdits ? '保存して終える' : '終える'}
          </button>
        </div>
      </div>
    </div>
  );
}
