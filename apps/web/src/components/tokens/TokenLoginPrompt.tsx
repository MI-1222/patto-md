/**
 * 未ログインのときの、トークンの発行と管理の案内。
 *
 * @module
 */

import type { FC } from 'react';
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';
import { KeyIcon } from '../svg/ActionIcons';

/** `TokenLoginPrompt` の `props`。 */
export interface TokenLoginPromptProps {
  /** API のベース URL。 */
  apiBaseUrl: string;
  /** ログインの後に戻るパス。 */
  returnTo: string;
}

/**
 * トークンの発行にはログインが必要なことを示し、GitHub と Discord のログインへ案内する。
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
    <h2 className="text-base font-bold text-neutral-100 sm:text-lg">
      パーソナルアクセストークン(PAT)の発行・管理
    </h2>
    <p className="mt-2 max-w-md text-xs leading-relaxed text-neutral-400">
      CLIツールやAIエージェント、外部スクリプトと連携するためのPATを発行するには、アカウントへのログインが必要です。
    </p>

    <div className="mt-6 flex flex-wrap justify-center gap-3">
      <a
        href={buildOAuthLoginUrl(apiBaseUrl, 'github', returnTo)}
        className="inline-flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-800 px-4 py-2 text-xs font-semibold text-neutral-100 transition-colors hover:bg-neutral-700 focus:ring-2 focus:ring-neutral-500 focus:outline-none"
      >
        <span>GitHubでログイン</span>
      </a>
      <a
        href={buildOAuthLoginUrl(apiBaseUrl, 'discord', returnTo)}
        className="inline-flex items-center gap-2 rounded-lg bg-[#5865F2]/20 px-4 py-2 text-xs font-semibold text-[#5865F2] transition-colors hover:bg-[#5865F2]/30 focus:ring-2 focus:ring-[#5865F2]/50 focus:outline-none"
      >
        <span>Discordでログイン</span>
      </a>
    </div>
  </div>
);
