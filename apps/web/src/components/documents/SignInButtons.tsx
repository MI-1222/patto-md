/**
 * 文書一覧の案内に置く、ログインのボタン。
 *
 * @module
 */

import { getApiBaseUrl } from '../../lib/api/client';
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';

/** ボタンの共通のクラス。狭い画面とタッチ端末では、押せる範囲を 44px 以上にする。 */
const BUTTON_CLASS =
  'inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors max-sm:min-h-11 pointer-coarse:min-h-11';

/** `SignInButtons` の `props`。 */
export interface SignInButtonsProps {
  /** 折り返したときに中央へ寄せるか。中央寄せの枠内に置く場合に使う。 */
  isCentered?: boolean;
}

/**
 * GitHub と Discord のログインのボタンを並べる。ログインの後は、今の URL へ戻る。
 * ブラウザだけで描画する場所で使う。
 *
 * @param props - 寄せ方。
 */
export function SignInButtons({ isCentered = false }: SignInButtonsProps) {
  /** ログインの後に戻るパス。 */
  const returnTo =
    typeof window !== 'undefined'
      ? window.location.pathname + window.location.search
      : '';

  return (
    <div
      className={`flex flex-wrap items-center gap-3 ${isCentered ? 'justify-center' : ''}`}
    >
      <a
        href={buildOAuthLoginUrl(getApiBaseUrl(), 'github', returnTo)}
        className={`${BUTTON_CLASS} border border-neutral-700 bg-neutral-800/80 text-neutral-200 hover:bg-neutral-700`}
      >
        GitHubでログイン
      </a>
      <a
        href={buildOAuthLoginUrl(getApiBaseUrl(), 'discord', returnTo)}
        className={`${BUTTON_CLASS} border border-transparent bg-[#5865F2]/20 text-[#5865F2] hover:bg-[#5865F2]/30`}
      >
        Discordでログイン
      </a>
    </div>
  );
}
