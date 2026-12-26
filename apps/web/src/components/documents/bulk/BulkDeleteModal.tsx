import { useCallback, type FC } from 'react';
import {
  RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
  RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS,
} from '@patto-md/shared';
import { getApiBaseUrl } from '../../../lib/api/client';
import { deleteDocument } from '../../../lib/api/documentAdmin';
import { removeMyDocumentId } from '../../../lib/storage/myDocuments';
import {
  getDocumentTokens,
  removeDocumentTokens,
} from '../../../lib/storage/tokens';
import { BulkPaceNotice, BulkRunStatus } from './BulkRunStatus';
import { DocumentActionModal } from '../../documentActions/DocumentActionModal';
import { useBulkRun } from './useBulkRun';
import type { DeleteTargetDocument } from '../../documentActions/DocumentDeleteModal';

/** 題名を一覧に出す文書の数の上限。 */
const MAX_LISTED_TITLES = 5;

/** 文書の一括の削除のモーダルの `props` 定義。 */
export interface BulkDeleteModalProps {
  /** 削除する文書。 */
  documents: readonly DeleteTargetDocument[];
  /** 接続先 API のベース URL。省略した場合は既定の接続先を使う。 */
  apiBaseUrl?: string;
  /** モーダルを閉じる。1 件以上削除できていた場合は `hasChanges` が `true` で、呼び出し側は一覧を取り直すこと。 */
  onClose: (hasChanges: boolean) => void;
  /** すべて削除できたときに呼ぶ。成功した後は送信中の状態を保つため、呼び出し側が一覧を取り直すこと。 */
  onCompleted: () => void;
}

/**
 * 選んだ文書を、まとめて削除する確認のモーダル。
 *
 * 削除は文書ごとに API を呼ぶ (同時に `DEFAULT_BULK_CONCURRENCY` 件まで)。
 * 一部が失敗した場合は、失敗した文書を一覧で示し、その分だけをやり直せる。
 * 削除した文書の、このブラウザのトークンと記録も消す。元に戻せないため、開いたら「キャンセル」へフォーカスを移す。
 */
export const BulkDeleteModal: FC<BulkDeleteModalProps> = ({
  documents,
  apiBaseUrl = getApiBaseUrl(),
  onClose,
  onCompleted,
}) => {
  const runOne = useCallback(
    async (target: DeleteTargetDocument) => {
      await deleteDocument(
        target.id,
        getDocumentTokens(target.id)?.editToken ?? null,
        apiBaseUrl,
      );
      removeDocumentTokens(target.id);
      removeMyDocumentId(target.id);
    },
    [apiBaseUrl],
  );
  const bulk = useBulkRun(documents, runOne);
  const isBusy = bulk.isRunning;

  const handleSubmit = useCallback(async () => {
    const isAllSucceeded = await bulk.run();
    // 失敗の表示と取り違えないよう、完了の通知は処理の外で呼ぶ。
    if (isAllSucceeded) onCompleted();
  }, [bulk, onCompleted]);

  const handleClose = useCallback(
    () => onClose(bulk.succeededCount > 0),
    [bulk.succeededCount, onClose],
  );

  const listed = bulk.remaining.slice(0, MAX_LISTED_TITLES);
  const hasFailures = bulk.failures.length > 0;

  return (
    <DocumentActionModal
      title={`${documents.length} 件の文書を削除`}
      titleId="bulk-delete-title"
      isBusy={isBusy}
      onClose={handleClose}
      onSubmit={handleSubmit}
      canSubmit={bulk.remaining.length > 0}
      isDestructive
      submitLabel={
        hasFailures
          ? `失敗した ${bulk.remaining.length} 件を再試行`
          : `${documents.length} 件を削除する`
      }
      busyLabel="削除しています..."
      cancelLabel={bulk.succeededCount > 0 ? '閉じる' : undefined}
      initialFocusSelector="[data-cancel]"
    >
      <p className="text-sm text-fg">
        選んだ文書を削除します。以降は閲覧も更新もできなくなり、元に戻せません。
      </p>
      <ul className="space-y-0.5 text-xs text-fg-muted">
        {listed.map((target) => (
          <li key={target.id} className="truncate">
            「{target.title}」
          </li>
        ))}
        {bulk.remaining.length > listed.length && (
          <li>ほか {bulk.remaining.length - listed.length} 件</li>
        )}
      </ul>
      <BulkPaceNotice
        operation="削除"
        count={documents.length}
        limit={RATE_LIMIT_DOCUMENT_DELETE_LIMIT}
        windowSeconds={RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS}
      />
      <BulkRunStatus
        progress={bulk.progress}
        failures={bulk.failures}
        succeededCount={bulk.succeededCount}
        rateLimitWait={bulk.rateLimitWait}
        onCancel={bulk.cancel}
      />
    </DocumentActionModal>
  );
};
