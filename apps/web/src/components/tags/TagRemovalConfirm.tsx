import type { FC, Ref } from 'react';

/** `TagRemovalConfirm` の `props` 定義。 */
interface TagRemovalConfirmProps {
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
  /** 「取り消す」を押したときに呼ぶ。 */
  onCancel: () => void;
  /** 「削除する」を押したときに呼ぶ。 */
  onConfirm: () => void;
}

/**
 * タグの削除の確認。
 *
 * @param props - コンポーネントのプロパティ。
 * @returns 確認の表示。
 */
export const TagRemovalConfirm: FC<TagRemovalConfirmProps> = ({
  tag,
  folderTitle,
  error,
  isRemoving,
  cancelRef,
  onCancel,
  onConfirm,
}) => {
  return (
    <div
      role="alertdialog"
      aria-label="タグの削除の確認"
      className="space-y-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200"
    >
      <p>
        タグ「{tag}」を、フォルダ「
        {folderTitle}
        」と、その子フォルダのすべての文書から外します。元に戻せません。
      </p>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          onClick={onCancel}
          disabled={isRemoving}
          className="rounded border border-neutral-700 px-2.5 py-1 text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
        >
          取り消す
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={isRemoving}
          className="rounded bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-500 disabled:opacity-50"
        >
          {isRemoving ? '削除しています...' : '削除する'}
        </button>
      </div>
    </div>
  );
};
