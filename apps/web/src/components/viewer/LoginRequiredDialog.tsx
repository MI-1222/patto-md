/**
 * アカウントへの保存にログインが必要なことを伝えるダイアログ。
 *
 * @module
 */

import { useEffect, useRef } from 'react';
import { getApiBaseUrl } from '../../lib/api/client';
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';
import { LOGIN_MODAL_TITLE_ID } from '../../lib/ui/elementIds';
import { useNativeDialog } from '../../lib/ui/useNativeDialog';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/classes';

/** `LoginRequiredDialog` の `props`。 */
export interface LoginRequiredDialogProps {
  /** `<dialog>` が閉じた後に呼ぶ。呼び出し側は、この部品を外し、開いたボタンへフォーカスを戻す。 */
  onClose: () => void;
}

/**
 * ログインへのリンクを示すモーダル。描画すると開き、最初のリンクへフォーカスを移す。
 * ログインの後は、今のページ (URL の断片を含む) へ戻る。
 *
 * @param props - 閉じた後の通知。
 */
export function LoginRequiredDialog({ onClose }: LoginRequiredDialogProps) {
  const { dialogRef, dialogProps } = useNativeDialog(true);
  /** 最初に操作するリンク。開いたときにフォーカスを移す。 */
  const firstLinkRef = useRef<HTMLAnchorElement>(null);

  // `useNativeDialog` が開いた後に移す。
  useEffect(() => {
    firstLinkRef.current?.focus();
  }, []);

  /** ログインの後に戻るパス。 */
  const returnTo =
    typeof window !== 'undefined'
      ? window.location.pathname + window.location.hash
      : '';

  return (
    <dialog
      {...dialogProps}
      aria-labelledby={LOGIN_MODAL_TITLE_ID}
      onClose={onClose}
      className="fixed inset-0 z-50 size-full max-h-none max-w-none animate-fade-in items-center justify-center bg-black/60 p-4 text-inherit backdrop-blur-sm backdrop:bg-transparent open:flex"
    >
      <div className="w-full max-w-sm rounded-surface border border-line bg-surface p-6 shadow-2xl">
        <h2
          id={LOGIN_MODAL_TITLE_ID}
          className="text-base font-semibold text-heading"
        >
          アカウントに保存
        </h2>
        <p className="mt-2 text-xs text-fg-muted">
          文書をアカウントに保存すると、別の端末からでも管理・編集できるようになります。
        </p>
        <div className="mt-5 space-y-2.5">
          <a
            ref={firstLinkRef}
            href={buildOAuthLoginUrl(getApiBaseUrl(), 'github', returnTo)}
            className={buttonClass('secondary', 'w-full')}
          >
            <span>GitHubでログインして保存</span>
          </a>
          <a
            href={buildOAuthLoginUrl(getApiBaseUrl(), 'discord', returnTo)}
            className={buttonClass('secondary', 'w-full')}
          >
            <span>Discordでログインして保存</span>
          </a>
        </div>
        <div className="mt-4 text-center">
          <Button variant="text" onClick={() => dialogRef.current?.close()}>
            キャンセル
          </Button>
        </div>
      </div>
    </dialog>
  );
}
