import { useCallback, useState, type FC } from 'react';
import { getApiBaseUrl } from '../../lib/api/client';
import { deleteDocument } from '../../lib/api/documentAdmin';
import { DocumentActionModal } from './DocumentActionModal';

/** 削除の対象の文書。 */
export interface DeleteTargetDocument {
  /** 文書の ID。 */
  id: string;
  /** 文書の題名。 */
  title: string;
}

/** 文書の削除のモーダルの `props` 定義。 */
export interface DocumentDeleteModalProps {
  /** 削除する文書。 */
  document: DeleteTargetDocument;
  /** 文書の `edit` トークン。持たないログイン中の所有者とフォルダ管理者は `null` とし、セッションで認可させる。 */
  token: string | null;
  /** 接続先 API のベース URL。省略した場合は既定の接続先を使う。 */
  apiBaseUrl?: string;
  /** モーダルを閉じる。 */
  onClose: () => void;
  /** 削除できたときに呼ぶ。成功した後は送信中の状態を保つため、呼び出し側がモーダルを閉じること。 */
  onDeleted: () => void;
}

/**
 * 文書を削除する確認のモーダル。
 *
 * 削除すると、以降は閲覧も更新もできず、元に戻せない。誤って確定しないよう、開いたら「キャンセル」へフォーカスを移す。
 */
export const DocumentDeleteModal: FC<DocumentDeleteModalProps> = ({
  document: target,
  token,
  apiBaseUrl = getApiBaseUrl(),
  onClose,
  onDeleted,
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleSubmit = useCallback(async () => {
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      await deleteDocument(target.id, token, apiBaseUrl);
    } catch (error) {
      setSubmitError(
        error instanceof Error && error.message
          ? error.message
          : '文書の削除に失敗しました。',
      );
      setIsSubmitting(false);
      return;
    }
    // 成功した後は送信中の状態を保つ。呼び出し側の失敗を、削除の失敗と取り違えないよう、`try` の外で呼ぶ。
    onDeleted();
  }, [target.id, token, apiBaseUrl, onDeleted]);

  return (
    <DocumentActionModal
      title={`「${target.title}」を削除`}
      titleId="document-delete-title"
      isBusy={isSubmitting}
      onClose={onClose}
      onSubmit={handleSubmit}
      canSubmit
      isDestructive
      submitLabel="削除する"
      busyLabel="削除しています..."
      initialFocusSelector="[data-cancel]"
    >
      <p className="text-sm text-neutral-300">
        この文書を削除します。以降は閲覧も更新もできなくなり、元に戻せません。
      </p>
      {submitError !== null && (
        <p role="alert" className="text-sm text-red-400">
          {submitError}
        </p>
      )}
    </DocumentActionModal>
  );
};
