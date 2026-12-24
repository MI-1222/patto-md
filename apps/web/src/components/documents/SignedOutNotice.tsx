/**
 * 未ログインの「マイ文書」の一覧に添える案内。
 *
 * @module
 */

import { SignInButtons } from './SignInButtons';

/**
 * 一覧がこのブラウザの記録であることと、端末を変えると表示されないことを示し、ログインへ案内する。
 */
export function SignedOutNotice() {
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-1 text-xs">
        <p className="text-neutral-200">
          このブラウザに保存された投稿の履歴を表示しています。端末やブラウザを変更すると表示されません。
        </p>
        <p className="text-fg-subtle">
          ログインしてアカウントに保存すると、ほかの端末からも管理できます。
        </p>
      </div>
      <div className="shrink-0">
        <SignInButtons />
      </div>
    </div>
  );
}
