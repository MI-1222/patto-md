/**
 * 同時編集から退出する (自分だけなら終える) 前の確認。
 *
 * @module
 */

import type { LeaveNotice } from '../../lib/collab/presentation';
import { Button } from '../ui/Button';
import { ModalShell, STATIC_MODAL_OVERLAY_CLASS } from '../ui/ModalShell';

/** `LeaveConfirmModal` の `props`。 */
export interface LeaveConfirmModalProps {
  /** 未保存の編集の扱い。続けるボタンの文言も、これに合わせる。 */
  notice: LeaveNotice;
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
 * 開いた時点で、取りやめるボタンへフォーカスを移す。`Escape` で取りやめる。保存の完了を待つ間は、取りやめない。
 *
 * @param props - 未保存の編集の扱い、ほかの参加者の有無、操作の通知。
 */
export function LeaveConfirmModal({
  notice,
  othersPresent,
  busy = false,
  saveFailed = false,
  onConfirm,
  onCancel,
}: LeaveConfirmModalProps) {
  const verb = othersPresent ? '退出する' : '終える';
  const confirmLabels: Record<LeaveNotice['outcome'], string> = {
    none: verb,
    saving: `保存して${verb}`,
    room: verb,
    unsaved: `保存せずに${verb}`,
  };

  return (
    <ModalShell
      labelledBy="collab-leave-title"
      describedBy="collab-leave-body"
      onClose={onCancel}
      isBusy={busy}
      initialFocusSelectors={['[data-cancel]']}
      className={STATIC_MODAL_OVERLAY_CLASS}
    >
      <div className="max-h-full w-full max-w-md overflow-y-auto rounded-surface border border-line bg-surface p-6 shadow-2xl">
        <h2 id="collab-leave-title" className="text-lg font-bold text-heading">
          {othersPresent ? '退出しますか' : '同時編集を終えますか'}
        </h2>
        <div
          id="collab-leave-body"
          className="mt-2 space-y-2 text-sm text-fg-muted"
        >
          {saveFailed && (
            <p role="alert" className="text-danger">
              {notice.outcome === 'saving'
                ? '保存を完了できませんでした。もう一度押すか、キャンセルして本文をコピーしてください。'
                : '保存を完了できませんでした。'}
            </p>
          )}
          <p className={notice.outcome === 'unsaved' ? 'text-warning' : ''}>
            {notice.text}
          </p>
          {othersPresent && (
            <p>あなたが退出しても、ほかの参加者の同時編集は中断されません。</p>
          )}
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button
            data-cancel
            variant="secondary"
            onClick={busy ? undefined : onCancel}
            aria-disabled={busy}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          >
            キャンセル
          </Button>
          <Button
            variant="primary"
            onClick={busy ? undefined : onConfirm}
            aria-disabled={busy}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
          >
            {busy ? '保存しています' : confirmLabels[notice.outcome]}
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}
