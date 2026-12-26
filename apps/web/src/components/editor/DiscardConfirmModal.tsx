/**
 * 編集画面の、戻せない操作の前の確認。
 *
 * @module
 */

import { ModalShell } from '../ui/ModalShell';
import { Button } from '../ui/Button';

/**
 * 確認が要る操作。
 *
 * - `leave`: 保存せずに閲覧画面へ戻る。
 * - `mine`: 更新の競合で、自分の本文を残す。
 * - `latest`: 更新の競合で、最新の本文を採用する。
 */
export type DiscardAction = 'leave' | 'mine' | 'latest';

/** 操作ごとの文言。 */
const DISCARD_TEXTS: Record<
  DiscardAction,
  { title: string; body: string; cancel: string; confirm: string }
> = {
  leave: {
    title: '編集を破棄しますか',
    body: '保存していない変更は失われ、元に戻せません。',
    cancel: '編集を続ける',
    confirm: '破棄して閲覧画面へ戻る',
  },
  mine: {
    title: '自分の本文で上書きしますか',
    body: '最新の本文に加えられた変更は、次に保存したときに失われます。',
    cancel: 'キャンセル',
    confirm: '上書きする',
  },
  latest: {
    title: '最新の本文を採用しますか',
    body: '自分の編集と追加した画像は破棄され、元に戻せません。',
    cancel: 'キャンセル',
    confirm: '破棄して採用する',
  },
};

/** `DiscardConfirmModal` の `props`。 */
export interface DiscardConfirmModalProps {
  /** 確認する操作。 */
  action: DiscardAction;
  /** 失う内容を確かめたうえで、続ける。 */
  onConfirm: () => void;
  /** 取り消す。 */
  onCancel: () => void;
}

/**
 * 編集を失う操作の前に、失う内容を示して確かめるモーダル。
 *
 * 最初のフォーカスは取り消しのボタンに置く。`Escape` と背景のクリックでも取り消す。
 * 取り消した後のフォーカスは、開いたボタンへ戻る (`ModalShell`)。
 *
 * @param props - 確認する操作と、選択の通知。
 */
export function DiscardConfirmModal({
  action,
  onConfirm,
  onCancel,
}: DiscardConfirmModalProps) {
  const { title, body, cancel, confirm } = DISCARD_TEXTS[action];

  return (
    <ModalShell
      labelledBy="edit-discard-title"
      describedBy="edit-discard-body"
      onClose={onCancel}
      initialFocusSelectors={['[data-cancel]']}
    >
      <div className="max-h-full w-full max-w-md overflow-y-auto rounded-surface border border-line bg-surface p-6 shadow-2xl">
        <h2 id="edit-discard-title" className="text-lg font-bold text-heading">
          {title}
        </h2>
        <p
          id="edit-discard-body"
          className="mt-2 text-sm leading-relaxed text-fg-muted"
        >
          {body}
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button data-cancel variant="secondary" onClick={onCancel}>
            {cancel}
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            {confirm}
          </Button>
        </div>
      </div>
    </ModalShell>
  );
}
