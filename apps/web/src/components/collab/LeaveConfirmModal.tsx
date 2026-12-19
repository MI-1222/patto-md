/**
 * 同時編集から退出する (自分だけなら終える) 前の確認。
 */

import { useRef } from 'react';
import { useDialogBehavior } from './useDialogBehavior';

/** `LeaveConfirmModal` の `props`。 */
export interface LeaveConfirmModalProps {
  /** 未保存の編集があるか。ある場合は、終える前に保存を要求する。 */
  hasUnsavedEdits: boolean;
  /** 自分のほかに、同時編集に残る参加者がいるか。いる場合は「退出」、いない場合は「終える」と表す。 */
  othersPresent: boolean;
  /** 退出の前の保存が済まなかったか。済まなかった場合は、その旨を示し、もう一度押せるようにする。 */
  saveFailed?: boolean;
  /** 保存の完了を待っている間か。待つ間は、操作を受け付けない (フォーカスを保つため、`aria-disabled` で示す)。 */
  busy?: boolean;
  /** 退出する、または終える。 */
  onConfirm: () => void;
  /** 取りやめる。 */
  onCancel: () => void;
}

/**
 * 同時編集から退出するか、終えるかの確認。
 *
 * ほかの参加者が残る場合は「退出」とし、退出しても相手の同時編集が続くことを添える。
 * 自分だけの場合は「終える」とし、この注記は出さない。
 * 開いた時点で、取りやめるボタンへフォーカスを移す。`Escape` で取りやめる。
 *
 * @param props - 未保存の編集の有無、ほかの参加者の有無、操作の通知。
 */
export function LeaveConfirmModal({
  hasUnsavedEdits,
  othersPresent,
  busy = false,
  saveFailed = false,
  onConfirm,
  onCancel,
}: LeaveConfirmModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const pressedOnBackdrop = useRef(false);
  useDialogBehavior(dialogRef, cancelRef, onCancel);
  const verb = othersPresent ? '退出する' : '終える';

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
          {othersPresent ? '退出しますか' : '同時編集を終えますか'}
        </h2>
        <div
          id="collab-leave-body"
          className="mt-2 space-y-2 text-sm text-neutral-400"
        >
          <p>
            {hasUnsavedEdits
              ? '未保存の編集は、いま保存します。'
              : '未保存の編集はありません。'}
          </p>
          {saveFailed && (
            <p role="alert" className="text-red-400">
              保存を完了できませんでした。もう一度押すか、キャンセルして本文をコピーしてください。
            </p>
          )}
          {othersPresent && (
            <p>あなたが退出しても、ほかの参加者の同時編集は中断されません。</p>
          )}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={busy ? undefined : onCancel}
            aria-disabled={busy}
            className="min-h-9 rounded-lg border border-neutral-700 px-4 text-sm text-neutral-300 hover:bg-neutral-800 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={busy ? undefined : onConfirm}
            aria-disabled={busy}
            className="min-h-9 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-500 aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            {busy
              ? '保存しています'
              : hasUnsavedEdits
                ? `保存して${verb}`
                : verb}
          </button>
        </div>
      </div>
    </div>
  );
}
