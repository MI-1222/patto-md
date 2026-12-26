/**
 * パスコード保護ドキュメントの閲覧ロック解除カードコンポーネント。
 *
 * @module
 */

import { useEffect, useRef, useState, type FC, type FormEvent } from 'react';
import { ApiError, verifyPasscode } from '../../lib/api/client';
import { savePasscodeViewToken } from '../../lib/storage/tokens';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import {
  consumeUnlockAttempt,
  reloadAfterUnlock,
  UNLOCK_NOT_KEPT_MESSAGE,
} from '../../lib/viewer/unlockAttempt';
import { LockIcon } from '../svg/ActionIcons';
import { PasscodeField, PasscodeSubmitButton } from '../ui/PasscodeForm';

/** パスコード解除カードコンポーネントのプロパティ定義。 */
export interface PasscodeUnlockCardProps {
  /** ドキュメント識別子(`Slug`)。 */
  documentId: string;
  /** ドキュメントのタイトル。 */
  title: string;
}

/**
 * パスコード保護されたドキュメントの閲覧権限解除フォームを表示するコンポーネント。
 *
 * 照合に成功して読み直しても保護されたままなら、認証が保たれなかった旨を、失敗の理由の場所に出す。
 */
export const PasscodeUnlockCard: FC<PasscodeUnlockCardProps> = ({
  documentId,
  title,
}) => {
  const [passcode, setPasscode] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestFocus = useFocusRequest();

  // サーバーの描画と食い違わないように、印は描画の後に読む。
  useEffect(() => {
    if (consumeUnlockAttempt()) setErrorMessage(UNLOCK_NOT_KEPT_MESSAGE);
  }, []);

  /** パスコードを送信して照合し、成功時に閲覧トークンを保存してページを再読込する。 */
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = passcode.trim();
    if (trimmed.length === 0 || isVerifying) {
      return;
    }

    setIsVerifying(true);
    setErrorMessage(null);

    try {
      const result = await verifyPasscode(documentId, trimmed);
      if (result.token) {
        savePasscodeViewToken(documentId, result.token);
      }
      reloadAfterUnlock();
    } catch (error) {
      console.error('パスコード照合エラー:', error);
      const message =
        error instanceof ApiError
          ? error.message
          : 'パスコードの照合に失敗しました。';
      setErrorMessage(message);
      setIsVerifying(false);
      requestFocus(() => inputRef.current);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="rounded-surface border border-line p-6 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex size-12 items-center justify-center rounded-surface bg-surface-strong text-fg-muted">
            <LockIcon className="size-6" />
          </div>

          <h1 className="mt-4 text-lg font-bold wrap-anywhere text-heading sm:text-xl">
            {title}
          </h1>

          <p className="mt-2 text-xs leading-relaxed text-fg-muted">
            この文書はパスコードで保護されています。閲覧するにはパスコードを入力してください。
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <PasscodeField
            id="passcode-input"
            value={passcode}
            onChange={setPasscode}
            disabled={isVerifying}
            inputRef={inputRef}
          />

          {errorMessage && (
            <div
              role="alert"
              className="rounded-control border border-danger/40 bg-danger/10 p-3 text-xs text-danger"
            >
              {errorMessage}
            </div>
          )}

          <PasscodeSubmitButton isVerifying={isVerifying} passcode={passcode} />
        </form>
      </div>
    </div>
  );
};
