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
      <div className="w-full max-w-sm rounded-xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
        <h2
          id={LOGIN_MODAL_TITLE_ID}
          className="text-base font-semibold text-neutral-100"
        >
          アカウントに保存
        </h2>
        <p className="mt-2 text-xs text-neutral-400">
          ドキュメントをアカウントに保存すると、別の端末からでも管理・編集できるようになります。
        </p>
        <div className="mt-5 space-y-2.5">
          <a
            ref={firstLinkRef}
            href={buildOAuthLoginUrl(getApiBaseUrl(), 'github', returnTo)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-neutral-800 px-4 py-2.5 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-700"
          >
            <span>GitHubでログインして保存</span>
          </a>
          <a
            href={buildOAuthLoginUrl(getApiBaseUrl(), 'discord', returnTo)}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#5865F2]/20 px-4 py-2.5 text-xs font-medium text-[#5865F2] transition-colors hover:bg-[#5865F2]/30"
          >
            <span>Discordでログインして保存</span>
          </a>
        </div>
        <div className="mt-4 text-center">
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            className="text-xs text-neutral-500 hover:text-neutral-300"
          >
            キャンセル
          </button>
        </div>
      </div>
    </dialog>
  );
}
