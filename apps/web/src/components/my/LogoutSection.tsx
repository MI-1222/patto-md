import React, { useEffect, useId, useState } from 'react';
import type { AuthUser } from '@patto-md/shared';
import { getApiBaseUrl, logout } from '../../lib/api';
import { fetchCurrentUserShared } from '../../lib/api/sharedSessionRequests';

/** ログアウトの欄の `props` 定義。 */
export interface LogoutSectionProps {
  /** APIベースURL(省略時は `getApiBaseUrl()` を使用)。 */
  apiBaseUrl?: string;
  /**
   * 解決済みの初期ログインユーザー情報(任意)。
   * 省略した場合は、この欄がクライアント側で取得する。
   */
  initialUser?: AuthUser | null;
}

/** ログアウトの後に移る先。 */
const AFTER_LOGOUT_PATH = '/';

/**
 * この端末のログイン(セッション)を終える欄。
 *
 * ログインしていない場合と、ログイン状態を取得できなかった場合は、何も表示しない。
 * ログインの案内と取得失敗の再試行は、呼び出し側の `MyPageContainer` が担う。
 * ログアウトに成功したら、トップへ移る。失敗した場合は、移らずにエラーを示す。
 */
export const LogoutSection: React.FC<LogoutSectionProps> = ({
  apiBaseUrl = getApiBaseUrl(),
  initialUser,
}) => {
  const titleId = useId();

  /** ログイン中か。確定するまでは `false` で、欄を表示しない。 */
  const [loggedIn, setLoggedIn] = useState(
    initialUser !== undefined && initialUser !== null,
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (initialUser !== undefined) {
      setLoggedIn(initialUser !== null);
      return;
    }
    let cancelled = false;
    void fetchCurrentUserShared(apiBaseUrl)
      .then((user) => {
        if (!cancelled) {
          setLoggedIn(user !== null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoggedIn(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, initialUser]);

  if (!loggedIn) {
    return null;
  }

  const handleLogout = async () => {
    // aria-disabled はクリックを止めないため、処理中の再押下はここで防ぐ。
    if (isSubmitting) {
      return;
    }
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      await logout(apiBaseUrl);
      window.location.replace(AFTER_LOGOUT_PATH);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'ログアウトに失敗しました。',
      );
      setIsSubmitting(false);
    }
  };

  return (
    <section
      aria-labelledby={titleId}
      className="rounded-2xl border border-neutral-800 bg-neutral-900/40 p-4 sm:p-6"
    >
      <h2
        id={titleId}
        className="text-lg font-bold tracking-tight text-neutral-100 sm:text-xl"
      >
        ログアウト
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-neutral-400">
        この端末のログインを終えます。共有の端末では、使い終えたらログアウトしてください。発行済みのAPIトークン(PAT)と、Geminiとの連携は、失効しません。
      </p>

      <div className="mt-4">
        <button
          type="button"
          onClick={() => void handleLogout()}
          aria-disabled={isSubmitting}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-neutral-700 bg-neutral-800/60 px-4 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-800 focus:ring-2 focus:ring-neutral-500 focus:outline-none aria-disabled:opacity-50"
        >
          {isSubmitting ? 'ログアウト中...' : 'ログアウトする'}
        </button>
      </div>

      <div aria-live="polite" className="mt-2 min-h-4 text-xs">
        {errorMessage && (
          <p role="alert" className="text-red-300">
            {errorMessage}
          </p>
        )}
      </div>
    </section>
  );
};
