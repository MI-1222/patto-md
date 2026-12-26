/**
 * 未ログインのときの、設定の画面の案内。
 *
 * @module
 */

import type { FC } from 'react';
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';
import { KeyIcon } from '../svg/ActionIcons';
import { buttonClass } from '../ui/classes';

/** `TokenLoginPrompt` の `props`。 */
export interface TokenLoginPromptProps {
  /** API のベース URL。 */
  apiBaseUrl: string;
  /** ログインの後に戻るパス。 */
  returnTo: string;
}

/**
 * 設定にはログインが必要なことを示し、GitHub と Discord のログインへ案内する。
 *
 * どちらのサービスも勧めないため、2 つのボタンは同じ強さにする。
 *
 * @param props - 接続先と、戻り先。
 */
export const TokenLoginPrompt: FC<TokenLoginPromptProps> = ({
  apiBaseUrl,
  returnTo,
}) => (
  <div className="flex flex-col items-center justify-center rounded-2xl border border-neutral-800 bg-neutral-900/40 p-8 text-center sm:p-12">
    <div className="mb-4 rounded-full bg-blue-500/10 p-3 text-blue-400">
      <KeyIcon className="size-8" />
    </div>
    <h2 className="text-base font-bold text-heading sm:text-lg">
      設定にはログインが必要です
    </h2>
    <p className="mt-2 max-w-md text-sm leading-relaxed text-fg-muted">
      ログインすると、アカウントの確認、APIトークン(PAT)の発行と管理、Geminiとの連携、同時編集で見せる表示名の設定ができます。
    </p>

    <div className="mt-6 flex flex-wrap justify-center gap-3">
      <a
        href={buildOAuthLoginUrl(apiBaseUrl, 'github', returnTo)}
        className={buttonClass('secondary')}
      >
        GitHubでログイン
      </a>
      <a
        href={buildOAuthLoginUrl(apiBaseUrl, 'discord', returnTo)}
        className={buttonClass('secondary')}
      >
        Discordでログイン
      </a>
    </div>
  </div>
);
