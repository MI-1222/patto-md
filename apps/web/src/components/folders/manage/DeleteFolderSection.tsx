import { useState, type FC } from 'react';
import { FolderFieldError } from './FolderFieldError';

/** `DeleteFolderSection` のプロパティ。 */
interface DeleteFolderSectionProps {
  /** 削除するフォルダの名前。 */
  title: string;
  /** 削除の送信中か。 */
  isDeleting: boolean;
  /** 設定の保存中か。 */
  isSaving: boolean;
  /** 削除の失敗の理由。 */
  error: string | null;
  /** 削除をやめたときに、失敗の理由を消す。 */
  onDismissError: () => void;
  /** 確認の後に削除する。 */
  onDelete: () => void;
}

/**
 * フォルダの削除の節。削除の前に確認を出す。
 *
 * 送信の状態は、画面の他の操作も止めるため、呼び出し側が持つ。
 *
 * @param props - コンポーネントのプロパティ。
 * @returns 削除の節。
 */
export const DeleteFolderSection: FC<DeleteFolderSectionProps> = ({
  title,
  isDeleting,
  isSaving,
  error,
  onDismissError,
  onDelete,
}) => {
  /** 削除の確認を出しているか。 */
  const [isConfirming, setIsConfirming] = useState(false);

  return (
    <section
      aria-labelledby="folder-settings-danger"
      className="space-y-3 rounded-xl border border-red-900/60 bg-red-950/10 p-4"
    >
      <h2
        id="folder-settings-danger"
        className="text-sm font-semibold text-red-300"
      >
        危険な操作
      </h2>
      <p className="text-xs text-neutral-400">
        フォルダを削除すると、元に戻せません。文書や子フォルダが残っているフォルダは、削除できません。
      </p>
      {isConfirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="mr-auto text-sm text-red-200">
            「{title}」を削除します。よろしいですか。
          </p>
          <button
            type="button"
            onClick={() => {
              setIsConfirming(false);
              onDismissError();
            }}
            disabled={isDeleting}
            autoFocus
            className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm text-neutral-200 hover:bg-neutral-800 disabled:opacity-50"
          >
            削除しない
          </button>
          <button
            type="button"
            onClick={() => onDelete()}
            disabled={isDeleting || isSaving}
            className="rounded-lg bg-red-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-600 disabled:opacity-50"
          >
            {isDeleting ? '削除しています。' : '削除する'}
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setIsConfirming(true)}
          disabled={isSaving}
          className="rounded-lg border border-red-800 px-3 py-1.5 text-sm text-red-300 hover:bg-red-950/40 disabled:opacity-50"
        >
          このフォルダを削除
        </button>
      )}
      <FolderFieldError message={error ?? undefined} />
    </section>
  );
};
