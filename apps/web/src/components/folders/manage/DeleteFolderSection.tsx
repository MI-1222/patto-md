import { useRef, useState, type FC } from 'react';
import { useFocusRequest } from '../../../lib/ui/useFocusRequest';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';
import { FolderFieldError } from './FolderFieldError';

/** `DeleteFolderSection` のプロパティ。 */
export interface DeleteFolderSectionProps {
  /** 削除するフォルダの名前。 */
  title: string;
  /** 削除の送信中か。 */
  isDeleting: boolean;
  /** 設定の保存中か。 */
  isSaving: boolean;
  /** 削除の失敗の理由。 */
  error: string | null;
  /**
   * マイ文書で、このフォルダの自分の文書を見る URL。中身が残っていると断られたときに渡す。
   * 期限切れの文書はフォルダの一覧に出ないため、残っている場合があることと、確認する場所を添える。
   */
  ownedDocumentsHref?: string;
  /** 削除をやめたときに、失敗の理由を消す。 */
  onDismissError: () => void;
  /** 確認の後に削除する。成功か失敗が決まるまで待つ。 */
  onDelete: () => Promise<void>;
}

/**
 * フォルダの削除の節。削除の前に確認を出す。
 *
 * 送信の状態は、画面の他の操作も止めるため、呼び出し側が持つ。
 */
export const DeleteFolderSection: FC<DeleteFolderSectionProps> = ({
  title,
  isDeleting,
  isSaving,
  error,
  ownedDocumentsHref,
  onDismissError,
  onDelete,
}) => {
  /** 削除の確認を出しているか。 */
  const [isConfirming, setIsConfirming] = useState(false);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const requestFocus = useFocusRequest();

  /** 削除する。失敗したら、理由の隣のボタンへフォーカスを戻す。 */
  const handleConfirm = async () => {
    await onDelete();
    requestFocus(() => confirmButtonRef.current);
  };

  return (
    <section
      aria-labelledby="folder-settings-danger"
      className="space-y-3 rounded-surface border border-danger/40 bg-danger/10 p-4"
    >
      <h2
        id="folder-settings-danger"
        className="text-sm font-semibold text-danger"
      >
        危険な操作
      </h2>
      <p className="text-xs text-fg-muted">
        フォルダを削除すると、元に戻せません。文書や子フォルダが残っているフォルダは、削除できません。
      </p>
      {isConfirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="mr-auto text-sm text-fg">
            「{title}」を削除します。よろしいですか。
          </p>
          <button
            type="button"
            onClick={() => {
              setIsConfirming(false);
              onDismissError();
              requestFocus(() => openButtonRef.current);
            }}
            disabled={isDeleting}
            autoFocus
            className={`rounded-control border border-line-strong px-3 py-1.5 text-sm text-fg hover:bg-surface-strong disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
          >
            削除しない
          </button>
          <button
            ref={confirmButtonRef}
            type="button"
            onClick={() => void handleConfirm()}
            disabled={isDeleting || isSaving}
            className={`rounded-control bg-danger-solid px-3 py-1.5 text-sm font-semibold text-white hover:bg-danger-solid-hover disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
          >
            {isDeleting ? '削除しています。' : '削除する'}
          </button>
        </div>
      ) : (
        <button
          ref={openButtonRef}
          type="button"
          onClick={() => setIsConfirming(true)}
          disabled={isSaving}
          className={`rounded-control border border-danger/40 px-3 py-1.5 text-sm text-danger hover:bg-danger/10 disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
        >
          このフォルダを削除
        </button>
      )}
      <FolderFieldError message={error ?? undefined} />
      {error && ownedDocumentsHref && (
        <p className="text-xs text-fg-muted">
          期限切れの文書は、このページの一覧に出ないまま残っている場合があります。自分の文書は、
          <a
            href={ownedDocumentsHref}
            className="text-accent underline underline-offset-2"
          >
            マイ文書のこのフォルダ
          </a>
          で確認できます。
        </p>
      )}
    </section>
  );
};
