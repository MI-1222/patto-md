/**
 * 編集の権限が無いときの、トークンの手動入力の画面。
 *
 * @module
 */

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  EDIT_TOKEN_PATTERN,
  MODIFY_TOKEN_PATTERN,
  type DocumentResponse,
} from '@patto-md/shared';
import { fetchDocument } from '../../lib/api';
import type { EditAuthorizationNotice } from '../../lib/editor/editAuthorizationState';
import { discardCapabilityTokens, saveDocumentTokens } from '../../lib/storage';
import { isFocusLost } from '../../lib/ui/useFocusRequest';
import { KeyIcon } from '../svg';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/classes';
import { TextInput } from '../ui/TextInput';

/** 手動入力の画面へ戻した理由や、確認の失敗の案内。 */
const NOTICE_MESSAGES: Record<EditAuthorizationNotice, string> = {
  tokenDiscarded:
    '保存済みのトークンが無効だったため、破棄しました。有効なトークンを入力してください。',
  sessionRejected:
    'ログイン中のアカウントでは、この文書を編集できませんでした。ログインし直すか、有効なトークンを入力してください。',
  ownershipCheckFailed:
    '所有者の確認に失敗しました。時間をおいて再読み込みするか、トークンを入力してください。',
};

/** トークンの破棄の案内の要素 ID。手動入力欄の `aria-describedby` から参照する。 */
const MANUAL_TOKEN_NOTICE_ID = 'manual-token-notice';

/** 手動入力のトークンのエラー表示の要素 ID。手動入力欄の `aria-describedby` から参照する。 */
const MANUAL_TOKEN_ERROR_ID = 'manual-token-error';

/** `ManualTokenGate` の `props`。 */
export interface ManualTokenGateProps {
  /** 編集する文書の ID。 */
  documentId: string;
  /** API のベース URL。 */
  apiBaseUrl?: string;
  /** 示す案内の種類。案内が無ければ `null`。 */
  notice: EditAuthorizationNotice | null;
  /** 保存の前に、トークンを API で照合するか。保護されていない文書は、副作用なしで照合する手段が無い。 */
  requiresVerification: boolean;
  /** 照合で取得した文書を受け取る。 */
  onVerified: (document: DocumentResponse) => void;
  /** トークンを保存した後に呼ぶ。 */
  onAccepted: () => void;
}

/**
 * トークンを手動で入力させる画面。
 *
 * パスコード保護の文書は、保存の前に Bearer 付きの取得で照合し、無効なら保存しない。
 * 保護されていない文書は、形式の検査のみで保存する。
 * 保存済みの `editToken` と `modifyToken` は、入力した種類のトークンで置き換える。
 *
 * @param props - 対象の文書と、結果を受け取る関数。
 */
export function ManualTokenGate({
  documentId,
  apiBaseUrl,
  notice,
  requiresVerification,
  onVerified,
  onAccepted,
}: ManualTokenGateProps) {
  const [manualToken, setManualToken] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  /** 入力されたトークンを API で照合している間は `true`。 */
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  /**
   * 案内があれば、入力欄へフォーカスを移す。
   * 保存ボタンなどフォーカスを持っていた要素が画面ごと消え、フォーカスが文書の先頭へ落ちるためである。
   * 入力欄は案内を `aria-describedby` で参照するため、フォーカスの移動で案内も読み上げられる。
   */
  useEffect(() => {
    if (notice) {
      inputRef.current?.focus();
    }
  }, [notice]);

  /**
   * 誤りの理由を示し、直せるように入力欄へ戻す。
   * 照合を待つ間に、利用者がフォームの外へ移っていれば、フォーカスを奪わない。
   */
  const failWith = (message: string) => {
    setErrorMessage(message);
    if (isFocusLost() || formRef.current?.contains(document.activeElement)) {
      inputRef.current?.focus();
    }
  };

  /** 入力されたトークンを検査し、保存して適用する。 */
  const handleApply = async (event: FormEvent) => {
    event.preventDefault();
    if (isVerifying) {
      return;
    }
    const trimmed = manualToken.trim();
    if (!trimmed) {
      failWith('トークンを入力してください。');
      return;
    }

    const isEdit = EDIT_TOKEN_PATTERN.test(trimmed);
    if (!isEdit && !MODIFY_TOKEN_PATTERN.test(trimmed)) {
      failWith('無効なトークン形式です。');
      return;
    }

    if (requiresVerification) {
      setErrorMessage(null);
      setIsVerifying(true);
      try {
        // 閲覧用の Cookie やセッションで認可されないよう、トークンだけで照合する。
        const { document: verified } = await fetchDocument(
          documentId,
          apiBaseUrl,
          undefined,
          { token: trimmed, omitCredentials: true, allowMasked: true },
        );
        if (verified.isProtected) {
          failWith('入力されたトークンは、この文書では無効です。');
          return;
        }
        // 照合で取得した実体を渡し、同じ取得を繰り返さない。
        onVerified(verified);
      } catch (error) {
        console.error('手動入力のトークンの照合エラー:', error);
        failWith(
          error instanceof Error
            ? error.message
            : 'トークンの照合に失敗しました。',
        );
        return;
      } finally {
        setIsVerifying(false);
      }
    }

    discardCapabilityTokens(documentId);
    saveDocumentTokens(documentId, {
      editToken: isEdit ? trimmed : undefined,
      modifyToken: isEdit ? undefined : trimmed,
    });
    onAccepted();
  };

  return (
    <div className="mx-auto max-w-xl rounded-xl border border-neutral-800 bg-neutral-900/60 p-6 text-neutral-100 shadow-2xl backdrop-blur-sm sm:p-8">
      <div className="flex items-center gap-3 border-b border-neutral-800 pb-4">
        <KeyIcon className="size-6 text-amber-400" />
        <h2 className="text-xl font-bold">編集権限がありません。</h2>
      </div>

      <p className="mt-4 text-sm leading-relaxed text-neutral-300">
        この文書を編集するには、編集用トークンか本文更新用トークンが必要です。
        別のブラウザで公開した場合は、管理用URLから開くか、トークンを手動で入力してください。
      </p>

      {notice && (
        <p
          id={MANUAL_TOKEN_NOTICE_ID}
          role="alert"
          className="mt-4 rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm leading-relaxed text-red-300"
        >
          {NOTICE_MESSAGES[notice]}
        </p>
      )}

      <form
        ref={formRef}
        noValidate
        onSubmit={(event) => void handleApply(event)}
        className="mt-6 space-y-3 rounded-surface border border-line bg-canvas p-4"
      >
        <label
          htmlFor="manual-token-input"
          className="block text-xs font-medium text-neutral-400"
        >
          トークン手動入力
        </label>
        <TextInput
          ref={inputRef}
          id="manual-token-input"
          type="text"
          value={manualToken}
          onChange={(e) => setManualToken(e.target.value)}
          placeholder="pt_edt_... または pt_mod_..."
          aria-invalid={errorMessage ? true : undefined}
          aria-describedby={
            [
              notice ? MANUAL_TOKEN_NOTICE_ID : null,
              errorMessage ? MANUAL_TOKEN_ERROR_ID : null,
            ]
              .filter(Boolean)
              .join(' ') || undefined
          }
        />
        {errorMessage && (
          <p
            id={MANUAL_TOKEN_ERROR_ID}
            role="alert"
            className="text-xs text-danger"
          >
            {errorMessage}
          </p>
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={isVerifying}
          className="w-full"
        >
          {isVerifying ? 'トークンを照合中...' : 'トークンを適用して編集を開始'}
        </Button>
      </form>

      <div className="mt-6 flex justify-end">
        <a href={`/p/${documentId}`} className={buttonClass('secondary')}>
          閲覧画面へ戻る
        </a>
      </div>
    </div>
  );
}
