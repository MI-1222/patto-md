import { useCallback, useState, type FC } from 'react';
import type { DocumentRenewResponse, ExpirationPreset } from '@patto-md/shared';
import { getApiBaseUrl } from '../../lib/api/client';
import { renewDocument } from '../../lib/api/documentAdmin';
import { formatGraceNote } from '../../lib/documents/expiry';
import {
  isRenewShorter,
  pickDefaultRenewPreset,
} from '../../lib/documents/renewPreset';
import { DocumentActionModal } from './DocumentActionModal';

/** 再公開の対象の文書。 */
export interface RenewTargetDocument {
  /** 文書の ID。 */
  id: string;
  /** 文書の題名。 */
  title: string;
  /** 今の有効期限 (ISO 8601 文字列)。無期限なら `null`。 */
  expiresAt: string | null;
}

/** 文書の再公開のモーダルの `props` 定義。 */
export interface DocumentRenewModalProps {
  /** 再公開する文書。 */
  document: RenewTargetDocument;
  /** 文書の `edit` トークン。持たないログイン中の所有者は `null` とし、セッションで認可させる。 */
  token: string | null;
  /**
   * 「無期限」を選べるか。API は、所有者のいない (匿名の) 文書を無期限にする再公開を拒否する。
   * 文書に所有者がいると分かる場合だけ `true` にする。
   */
  allowNever: boolean;
  /** 接続先 API のベース URL。省略した場合は既定の接続先を使う。 */
  apiBaseUrl?: string;
  /** モーダルを閉じる。 */
  onClose: () => void;
  /** 再公開できたときに呼ぶ。成功した後は送信中の状態を保つため、呼び出し側がモーダルを閉じること。 */
  onRenewed: (result: DocumentRenewResponse) => void;
}

/** 有効期限の選択肢。 */
export const RENEW_OPTIONS: ReadonlyArray<{
  value: ExpirationPreset;
  label: string;
}> = [
  { value: '1day', label: '24時間' },
  { value: '7days', label: '7日間 (推奨)' },
  { value: '30days', label: '30日間' },
  { value: 'never', label: '無期限' },
];

/**
 * 文書を再公開するモーダル。
 *
 * 現在時刻を起点に、選んだ期間で有効期限を計算し直す。猶予の期間内の文書も、再公開すると閲覧できる状態に戻る。
 * 再公開は、文書の編集の権限 (`edit` トークンか、所有者のセッション) が要る。
 * 所有者のいない (匿名の) 文書は、無期限にできないため、`allowNever` が偽のときは「無期限」を出さない。
 */
export const DocumentRenewModal: FC<DocumentRenewModalProps> = ({
  document: target,
  token,
  allowNever,
  apiBaseUrl = getApiBaseUrl(),
  onClose,
  onRenewed,
}) => {
  // 今の有効期限を縮めない期間を、初期の選択にする。無期限にするのは、無期限の文書だけである。
  const [expiration, setExpiration] = useState<ExpirationPreset>(() =>
    pickDefaultRenewPreset(target.expiresAt, allowNever),
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const graceNote = formatGraceNote(target.expiresAt);
  const isShorter = isRenewShorter(expiration, target.expiresAt);

  const handleSubmit = useCallback(async () => {
    setSubmitError(null);
    setIsSubmitting(true);
    let result: DocumentRenewResponse;
    try {
      result = await renewDocument(target.id, expiration, token, apiBaseUrl);
    } catch (error) {
      setSubmitError(
        error instanceof Error && error.message
          ? error.message
          : '文書の再公開に失敗しました。',
      );
      setIsSubmitting(false);
      return;
    }
    // 成功した後は送信中の状態を保つ。呼び出し側の失敗を、再公開の失敗と取り違えないよう、`try` の外で呼ぶ。
    onRenewed(result);
  }, [target.id, expiration, token, apiBaseUrl, onRenewed]);

  return (
    <DocumentActionModal
      title={`「${target.title}」を再公開`}
      titleId="document-renew-title"
      isBusy={isSubmitting}
      onClose={onClose}
      onSubmit={handleSubmit}
      canSubmit
      submitLabel="再公開する"
      busyLabel="再公開しています..."
      initialFocusSelector="input[type='radio']:checked"
    >
      <p className="text-sm text-neutral-400">
        今の時刻から、選んだ期間で有効期限を数え直します。
        {graceNote
          ? '期限を過ぎた文書も、再公開すると閲覧できる状態に戻ります。'
          : ''}
      </p>
      <fieldset disabled={isSubmitting} className="space-y-2">
        <legend className="text-sm font-medium text-neutral-200">
          新しい有効期限
        </legend>
        {RENEW_OPTIONS.filter(
          (option) => allowNever || option.value !== 'never',
        ).map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer items-center gap-2 text-sm text-neutral-300"
          >
            <input
              type="radio"
              name="document-renew-expiration"
              value={option.value}
              checked={expiration === option.value}
              onChange={() => setExpiration(option.value)}
            />
            {option.label}
          </label>
        ))}
      </fieldset>
      {isShorter && (
        <p role="status" className="text-xs text-amber-300">
          今の有効期限より短くなります。選んだ期間を過ぎると、文書は閲覧できなくなります。
        </p>
      )}
      {submitError !== null && (
        <p role="alert" className="text-sm text-red-400">
          {submitError}
        </p>
      )}
    </DocumentActionModal>
  );
};
