import { useRef, useState, type FC, type FormEvent } from 'react';
import { ApiError, verifyFolderPasscode } from '../../lib/api/client';
import { saveFolderPasscodeViewToken } from '../../lib/storage/tokens';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { LockIcon } from '../svg/ActionIcons';
import { PasscodeField, PasscodeSubmitButton } from '../ui/PasscodeForm';

/** フォルダのパスコードの入力欄の `props` 定義。 */
export interface FolderPasscodeFormProps {
  /** 保護されたフォルダの名前。 */
  title: string;
  /** 保護されたフォルダの slug。 */
  slug: string;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** 照合に成功したときに呼ぶ。認証の Cookie は、API のホストには API が、Web のホストには本コンポーネントが設定する。 */
  onUnlocked: () => void;
  /** 照合の後も、認証が確認できなかったときの案内。 */
  notice?: string | null;
}

/**
 * パスコードで保護されたフォルダの、閲覧の認証の入力欄。
 *
 * 照合に成功すると、API が API のホストへ認証の Cookie を設定する。
 * 別オリジンの構成では、それが Web の SSR へ届かないため、同じ閲覧トークンを Web 側の Cookie にも保存する。
 * そのうえで、呼び出し側がフォルダや文書を取り直す。
 */
export const FolderPasscodeForm: FC<FolderPasscodeFormProps> = ({
  title,
  slug,
  apiBaseUrl,
  onUnlocked,
  notice = null,
}) => {
  const [passcode, setPasscode] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestFocus = useFocusRequest();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = passcode.trim();
    if (trimmed.length === 0 || isVerifying) return;

    setIsVerifying(true);
    setErrorMessage(null);
    try {
      const result = await verifyFolderPasscode(slug, trimmed, apiBaseUrl);
      if (result.token && result.folderId) {
        saveFolderPasscodeViewToken(result.folderId, result.token);
      }
      setIsVerifying(false);
      onUnlocked();
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        // 照合の対象のフォルダが、すでに保護されていない。入力の誤りは送信前に除いているため、
        // 取り直して、公開された中身を表示する(まだ保護のままなら、認証が保たれなかった旨の案内を出す)。
        setIsVerifying(false);
        onUnlocked();
        return;
      }
      setErrorMessage(
        error instanceof ApiError && error.message
          ? error.message
          : 'パスコードの照合に失敗しました。',
      );
      setIsVerifying(false);
      requestFocus(() => inputRef.current);
    }
  };

  return (
    <div className="mx-auto max-w-md py-8">
      <div className="rounded-surface border border-line p-6 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex size-12 items-center justify-center rounded-surface bg-surface-strong text-fg-muted">
            <LockIcon className="size-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold wrap-anywhere text-heading sm:text-xl">
            {title}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-fg-muted">
            このフォルダはパスコードで保護されています。閲覧するにはパスコードを入力してください。
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <PasscodeField
            id="folder-passcode-input"
            value={passcode}
            onChange={setPasscode}
            disabled={isVerifying}
            autoComplete="off"
            inputRef={inputRef}
          />

          {(errorMessage ?? notice) && (
            <div
              role="alert"
              className="rounded-control border border-danger/40 bg-danger/10 p-3 text-xs text-danger"
            >
              {errorMessage ?? notice}
            </div>
          )}

          <PasscodeSubmitButton isVerifying={isVerifying} passcode={passcode} />
        </form>
      </div>
    </div>
  );
};
