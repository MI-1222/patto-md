import { useCallback, type FC } from 'react';
import { getApiBaseUrl } from '../../lib/api/client';
import { updateRevisionSettings } from '../../lib/api/revisions';
import { DocumentActionModal } from '../documentActions/DocumentActionModal';
import { useSubmitAction } from '../../lib/ui/useSubmitAction';

/** 履歴の保存の設定のモーダルの `props` 定義。 */
export interface RevisionSettingsModalProps {
  /** 文書の ID。 */
  documentId: string;
  /** 変更後の設定。`true` は履歴を保存する、`false` は履歴を削除して保存をやめる。 */
  nextEnabled: boolean;
  /** 文書の `edit` トークン。持たないログイン中の所有者は `null` とし、セッションで認可させる。 */
  token: string | null;
  /** 接続先 API のベース URL。省略した場合は既定の接続先を使う。 */
  apiBaseUrl?: string;
  /** モーダルを閉じる。 */
  onClose: () => void;
  /** 変更できたときに呼ぶ。成功した後は送信中の状態を保つため、呼び出し側がモーダルを閉じること。 */
  onChanged: (result: { enabled: boolean; deletedCount: number }) => void;
}

/**
 * 履歴の保存の設定を変える確認のモーダル。
 *
 * 有効にする場合は、残す範囲を説明する。無効にする場合は、履歴をすべて削除して元に戻せないことを示し、
 * 誤って確定しないよう、開いたら「キャンセル」へフォーカスを移す。
 */
export const RevisionSettingsModal: FC<RevisionSettingsModalProps> = ({
  documentId,
  nextEnabled,
  token,
  apiBaseUrl = getApiBaseUrl(),
  onClose,
  onChanged,
}) => {
  const {
    isSubmitting,
    error: submitError,
    run,
  } = useSubmitAction('履歴の設定の変更に失敗しました。');

  const handleSubmit = useCallback(async () => {
    const outcome = await run(() =>
      updateRevisionSettings(documentId, nextEnabled, token, apiBaseUrl),
    );
    // 成功した後は送信中の状態を保つ。
    if (outcome) onChanged(outcome.value);
  }, [run, documentId, nextEnabled, token, apiBaseUrl, onChanged]);

  return (
    <DocumentActionModal
      title={
        nextEnabled ? '履歴の保存を有効にする' : '履歴を削除して保存をやめる'
      }
      titleId="revision-settings-title"
      isBusy={isSubmitting}
      onClose={onClose}
      onSubmit={handleSubmit}
      canSubmit
      isDestructive={!nextEnabled}
      // 狭い画面でも「キャンセル」と 1 行に並ぶ長さにする。
      submitLabel={nextEnabled ? '有効にする' : '削除して無効にする'}
      busyLabel={nextEnabled ? '変更しています...' : '削除しています...'}
      // 破壊的な操作では、誤って確定しないよう、キャンセルへ明示的にフォーカスを移す。
      initialFocusSelector={nextEnabled ? undefined : '[data-cancel]'}
    >
      {nextEnabled ? (
        <p className="text-sm text-fg">
          有効にした後の更新から、置き換えられる版を履歴として保存します。これまでの版は残りません。最大
          30
          版まで残し、古い版から消えます。履歴は、この文書を閲覧できる人なら誰でも見られます。保存した履歴の大きさは、保存容量に含まれます。
        </p>
      ) : (
        <p className="text-sm text-fg">
          この文書の履歴をすべて削除し、保存をやめます。削除した履歴は元に戻せません。現在の本文は変わりません。
        </p>
      )}
      {submitError !== null && (
        <p role="alert" className="text-sm text-danger">
          {submitError}
        </p>
      )}
    </DocumentActionModal>
  );
};
