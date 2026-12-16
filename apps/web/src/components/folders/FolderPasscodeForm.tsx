import { useState, type FC, type FormEvent } from 'react';
import { ApiError, verifyFolderPasscode } from '../../lib/api/client';
import { saveFolderPasscodeViewToken } from '../../lib/storage/tokens';
import { EyeIcon, EyeSlashIcon, LockIcon } from '../svg/ActionIcons';
import { SpinnerSvg } from '../svg/FileIcons';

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
  const [showPasscode, setShowPasscode] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
    }
  };

  return (
    <div className="mx-auto max-w-md py-8">
      <div className="rounded-2xl border border-neutral-800 bg-neutral-900/60 p-6 shadow-2xl sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-neutral-800 text-amber-400">
            <LockIcon className="size-6" />
          </div>
          <h1 className="mt-4 text-lg font-bold text-neutral-100 sm:text-xl">
            {title}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-neutral-400">
            このフォルダはパスコードで保護されています。閲覧するにはパスコードを入力してください。
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="folder-passcode-input"
              className="block text-xs font-medium text-neutral-300"
            >
              パスコード
            </label>
            <div className="relative mt-1.5 flex items-center">
              <input
                id="folder-passcode-input"
                type={showPasscode ? 'text' : 'password'}
                value={passcode}
                onChange={(event) => setPasscode(event.target.value)}
                placeholder="パスコードを入力"
                disabled={isVerifying}
                autoFocus
                autoComplete="off"
                className="w-full rounded-xl border border-neutral-700 bg-neutral-950 px-3.5 py-2.5 pr-10 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />
              <button
                type="button"
                onClick={() => setShowPasscode(!showPasscode)}
                aria-label={
                  showPasscode ? 'パスコードを隠す' : 'パスコードを表示'
                }
                className="absolute right-3 text-neutral-400 hover:text-neutral-200"
              >
                {showPasscode ? (
                  <EyeSlashIcon className="size-4" />
                ) : (
                  <EyeIcon className="size-4" />
                )}
              </button>
            </div>
          </div>

          {(errorMessage ?? notice) && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/30 bg-red-950/20 p-3 text-xs text-red-300"
            >
              {errorMessage ?? notice}
            </div>
          )}

          <button
            type="submit"
            disabled={passcode.trim().length === 0 || isVerifying}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md transition-[color,background-color,scale] hover:bg-blue-500 enabled:active:scale-98 disabled:cursor-not-allowed disabled:bg-neutral-800 disabled:text-neutral-500"
          >
            {isVerifying ? (
              <>
                <SpinnerSvg className="size-4" />
                <span>照合中...</span>
              </>
            ) : (
              <span>解除して閲覧する</span>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
