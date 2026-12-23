/** パスコード保護ドキュメントの閲覧ロック解除カードコンポーネント。 */

import { useState, type FC, type FormEvent } from 'react';
import { ApiError, verifyPasscode } from '../../lib/api/client';
import { savePasscodeViewToken } from '../../lib/storage/tokens';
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
 * @param props - コンポーネントプロパティ。
 * @returns パスコード入力および解除UI。
 */
export const PasscodeUnlockCard: FC<PasscodeUnlockCardProps> = ({
  documentId,
  title,
}) => {
  const [passcode, setPasscode] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
      window.location.reload();
    } catch (error) {
      console.error('パスコード照合エラー:', error);
      const message =
        error instanceof ApiError
          ? error.message
          : 'パスコードの照合に失敗しました。';
      setErrorMessage(message);
      setIsVerifying(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12 sm:px-6">
      <div className="overflow-hidden rounded-2xl border border-neutral-800 bg-neutral-900/60 p-6 shadow-2xl backdrop-blur-md sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-neutral-800 text-amber-400 shadow-inner">
            <LockIcon className="size-6" />
          </div>

          <h2 className="mt-4 text-lg font-bold text-neutral-100 sm:text-xl">
            {title}
          </h2>

          <p className="mt-2 text-xs leading-relaxed text-neutral-400">
            このドキュメントはパスコードで保護されています。閲覧するにはパスコードを入力してください。
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <PasscodeField
            id="passcode-input"
            value={passcode}
            onChange={setPasscode}
            disabled={isVerifying}
            skipToggleInTabOrder
          />

          {errorMessage && (
            <div className="rounded-xl border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-300">
              {errorMessage}
            </div>
          )}

          <PasscodeSubmitButton isVerifying={isVerifying} passcode={passcode} />
        </form>
      </div>
    </div>
  );
};
