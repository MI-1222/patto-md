import { getApiBaseUrl } from '../../../lib/api/client';
import { buildOAuthLoginUrl } from '../../../lib/api/oauthLogin';

/**
 * 運用者の設定でログインしていない利用者が文書を公開できないことを知らせ、ログインへ誘導する案内。
 * ログイン後は、いま開いているページへ戻る。
 *
 * @returns 案内の要素。
 */
export function LoginRequiredNotice() {
  /** ログイン後に戻るパス。サーバーでの描画では空にする。 */
  const returnTo =
    typeof window !== 'undefined'
      ? window.location.pathname + window.location.search
      : '';

  return (
    <div
      role="status"
      className="mb-4 rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-center"
    >
      <p className="text-sm text-amber-200">
        このサイトでは、ログインしないと文書を公開できません。
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
        <a
          href={buildOAuthLoginUrl(getApiBaseUrl(), 'github', returnTo)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-700 bg-neutral-800/80 px-3.5 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-700"
        >
          GitHubでログイン
        </a>
        <a
          href={buildOAuthLoginUrl(getApiBaseUrl(), 'discord', returnTo)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#5865F2]/20 px-3.5 py-2 text-xs font-medium text-[#5865F2] transition-colors hover:bg-[#5865F2]/30"
        >
          Discordでログイン
        </a>
      </div>
    </div>
  );
}
