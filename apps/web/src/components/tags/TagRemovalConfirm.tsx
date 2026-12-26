import type { FC, Ref } from 'react';
import { TOUCH_TARGET_CLASS } from '../ui/classes';

/** `TagRemovalConfirm` の `props` 定義。 */
export interface TagRemovalConfirmProps {
  /** 削除するタグ。 */
  tag: string;
  /** タグを削除するフォルダの名前。 */
  folderTitle: string;
  /** 削除の失敗の理由。 */
  error: string | null;
  /** 削除の通信中か。 */
  isRemoving: boolean;
  /**
   * 「取り消す」の参照。フォーカスを移す時期は呼び出し側が決める。
   * この部品は表示の切り替えで作り直されるため、ここでは移さない。
   */
  cancelRef: Ref<HTMLButtonElement>;
  /** 「削除する」の参照。失敗した後に、フォーカスを戻すために使う。 */
  confirmRef: Ref<HTMLButtonElement>;
  /** 「取り消す」を押したときに呼ぶ。 */
  onCancel: () => void;
  /** 「削除する」を押したときに呼ぶ。 */
  onConfirm: () => void;
}

/**
 * タグの削除の確認。
 */
export const TagRemovalConfirm: FC<TagRemovalConfirmProps> = ({
  tag,
  folderTitle,
  error,
  isRemoving,
  cancelRef,
  confirmRef,
  onCancel,
  onConfirm,
}) => {
  return (
    <div
      role="alertdialog"
      aria-label="タグの削除の確認"
      className="space-y-2 rounded-surface border border-danger/40 bg-danger/10 p-3 text-xs text-fg"
    >
      <p>
        タグ「{tag}」を、フォルダ「
        {folderTitle}
        」と、その子フォルダのすべての文書から外します。元に戻せません。
      </p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          disabled={isRemoving}
          className={`rounded-control border border-line-strong px-2.5 py-1 text-fg hover:bg-surface-strong disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
        >
          取り消す
        </button>
        <button
          ref={confirmRef}
          type="button"
          onClick={onConfirm}
          disabled={isRemoving}
          className={`rounded-control bg-danger-solid px-2.5 py-1 font-medium text-white hover:bg-danger-solid-hover disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
        >
          {isRemoving ? '削除しています...' : '削除する'}
        </button>
      </div>
    </div>
  );
};
