import { useCallback, useMemo, useState, type FC } from 'react';
import {
  RATE_LIMIT_DOCUMENT_RENEW_LIMIT,
  RATE_LIMIT_DOCUMENT_RENEW_WINDOW_SECONDS,
  type ExpirationPreset,
} from '@patto-md/shared';
import { getApiBaseUrl } from '../../../lib/api/client';
import { renewDocument } from '../../../lib/api/documentAdmin';
import {
  countRenewShorter,
  pickBulkRenewPreset,
} from '../../../lib/documents/renewPreset';
import { getDocumentTokens } from '../../../lib/storage/tokens';
import { BulkPaceNotice, BulkRunStatus } from './BulkRunStatus';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';
import { DocumentActionModal } from '../../documentActions/DocumentActionModal';
import {
  RENEW_OPTIONS,
  type RenewTargetDocument,
} from '../../documentActions/DocumentRenewModal';
import { useBulkRun } from './useBulkRun';

/** 文書の一括の再公開のモーダルの `props` 定義。 */
export interface BulkRenewModalProps {
  /** 再公開する文書。 */
  documents: readonly RenewTargetDocument[];
  /** 「無期限」を選べるか。所有者のいない (匿名の) 文書を無期限にする再公開は、API が拒否する。 */
  allowNever: boolean;
  /** 接続先 API のベース URL。省略した場合は既定の接続先を使う。 */
  apiBaseUrl?: string;
  /** モーダルを閉じる。1 件以上再公開できていた場合は `hasChanges` が `true` で、呼び出し側は一覧を取り直すこと。 */
  onClose: (hasChanges: boolean) => void;
  /** すべて再公開できたときに呼ぶ。成功した後は送信中の状態を保つため、呼び出し側が一覧を取り直すこと。 */
  onCompleted: () => void;
}

/**
 * 選んだ文書を、同じ期間でまとめて再公開するモーダル。
 *
 * 初期の選択は、どの文書の有効期限も縮めない期間にする。ただし、無期限にするのは無期限の文書があるときだけで、
 * 残りが 30 日を超える文書 (時計のずれなど) は 30 日間にする。選んだ期間で有効期限が短くなる文書があれば、その件数を警告する。
 * 再公開は文書ごとに API を呼ぶ (同時に `DEFAULT_BULK_CONCURRENCY` 件まで)。
 * 一部が失敗した場合は、失敗した文書だけをやり直せる。
 */
export const BulkRenewModal: FC<BulkRenewModalProps> = ({
  documents,
  allowNever,
  apiBaseUrl = getApiBaseUrl(),
  onClose,
  onCompleted,
}) => {
  const expiresAtList = useMemo(
    () => documents.map((document) => document.expiresAt),
    [documents],
  );
  const [expiration, setExpiration] = useState<ExpirationPreset>(() =>
    pickBulkRenewPreset(expiresAtList, allowNever),
  );

  const runOne = useCallback(
    async (target: RenewTargetDocument) => {
      await renewDocument(
        target.id,
        expiration,
        getDocumentTokens(target.id)?.editToken ?? null,
        apiBaseUrl,
      );
    },
    [expiration, apiBaseUrl],
  );
  const bulk = useBulkRun(documents, runOne);
  const shorterCount = countRenewShorter(expiration, expiresAtList);

  const handleSubmit = useCallback(async () => {
    const isAllSucceeded = await bulk.run();
    // 失敗の表示と取り違えないよう、完了の通知は処理の外で呼ぶ。
    if (isAllSucceeded) onCompleted();
  }, [bulk, onCompleted]);

  const handleClose = useCallback(
    () => onClose(bulk.succeededCount > 0),
    [bulk.succeededCount, onClose],
  );

  return (
    <DocumentActionModal
      title={`${documents.length} 件の文書の期限を延長`}
      titleId="bulk-renew-title"
      isBusy={bulk.isRunning}
      onClose={handleClose}
      onSubmit={handleSubmit}
      canSubmit={bulk.remaining.length > 0}
      submitLabel={
        bulk.failures.length > 0
          ? `失敗した ${bulk.remaining.length} 件を再試行`
          : `${documents.length} 件を延長する`
      }
      busyLabel="延長しています..."
      cancelLabel={bulk.succeededCount > 0 ? '閉じる' : undefined}
      initialFocusSelector="input[type='radio']:checked"
    >
      <p className="text-sm text-fg-muted">
        選んだ文書すべてについて、今の時刻から、選んだ期間で有効期限を数え直します。
      </p>
      <fieldset
        disabled={bulk.isRunning}
        className="space-y-2 max-sm:space-y-0 pointer-coarse:space-y-0"
      >
        <legend className="text-sm font-medium text-fg">新しい有効期限</legend>
        {RENEW_OPTIONS.filter(
          (option) => allowNever || option.value !== 'never',
        ).map((option) => (
          <label
            key={option.value}
            className={`flex cursor-pointer items-center gap-2 text-sm text-fg ${TOUCH_TARGET_CLASS}`}
          >
            <input
              type="radio"
              name="bulk-renew-expiration"
              value={option.value}
              checked={expiration === option.value}
              onChange={() => setExpiration(option.value)}
            />
            {option.label}
          </label>
        ))}
      </fieldset>
      {shorterCount > 0 && (
        <p role="status" className="text-xs text-warning">
          {shorterCount}{' '}
          件は、今の有効期限より短くなります。選んだ期間を過ぎると、その文書は閲覧できなくなります。
        </p>
      )}
      <BulkPaceNotice
        operation="延長"
        count={documents.length}
        limit={RATE_LIMIT_DOCUMENT_RENEW_LIMIT}
        windowSeconds={RATE_LIMIT_DOCUMENT_RENEW_WINDOW_SECONDS}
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
