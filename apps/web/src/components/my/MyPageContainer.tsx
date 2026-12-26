import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthUser } from '@patto-md/shared';
import { getApiBaseUrl } from '../../lib/api';
import { fetchCurrentUserShared } from '../../lib/api/sharedSessionRequests';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { McpClientsContainer } from '../mcpClients/McpClientsContainer';
import { TokenLoginPrompt, UserTokensContainer } from '../tokens';
import { buttonClass } from '../ui/classes';
import { AccountSection } from './AccountSection';
import { LogoutSection } from './LogoutSection';
import { ProfileSection } from './ProfileSection';
import { buildLegacyMyRedirect } from '../../lib/documents/listUrl';

/** 設定画面のメインコンテナの `props` 定義。 */
export interface MyPageContainerProps {
  /** APIベースURL(省略時は `getApiBaseUrl()` を使用)。 */
  apiBaseUrl?: string;
  /**
   * 解決済みの初期ログインユーザー情報(任意)。
   * 省略した場合 (静的な画面) は、この画面がクライアント側で取得する。
   * `null` は未ログインで確定した扱いとし、取得しない。
   */
  initialUser?: AuthUser | null;
}

/** ログイン状態の確認の段階。 */
type AuthState =
  | { phase: 'loading' }
  | { phase: 'ready'; user: AuthUser | null }
  | { phase: 'failed' };

/**
 * 設定画面のコンポーネント。
 *
 * ログイン中のアカウント、外部連携用のAPIトークン(PAT)の発行・管理、Geminiとの連携に使うクライアントの発行・管理、
 * 同時編集で見せる表示名の編集、ログアウトをこの順に並べる。
 * 自分の文書の一覧は、文書一覧画面(`/documents?mine=1`)が担う。
 * 旧 `/my`(マイドキュメント)のリンクとブックマークは、ブラウザで文書一覧画面へ転送する
 * (トークン管理の `tab=tokens` は転送しない)。ブラウザだけで描画する前提である。
 *
 * ログインの有無が分かるまでは中身を出さない。先に出すと、未ログインのときに欄が現れてから消えるためである。
 */
export const MyPageContainer: React.FC<MyPageContainerProps> = ({
  apiBaseUrl = getApiBaseUrl(),
  initialUser,
}) => {
  /** 旧 `/my` へのアクセスの転送先。転送しないなら `null`。 */
  const [redirectTo] = useState<string | null>(() =>
    typeof window === 'undefined'
      ? null
      : buildLegacyMyRedirect(window.location.search),
  );

  useEffect(() => {
    if (redirectTo) {
      window.location.replace(redirectTo);
    }
  }, [redirectTo]);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const requestFocus = useFocusRequest();
  /** トークンの欄の最初の読み込みが終わり、下の欄の位置が決まったか。 */
  const [areTokensSettled, setAreTokensSettled] = useState(false);
  const handleTokensSettled = useCallback(() => setAreTokensSettled(true), []);

  const [fetched, setFetched] = useState<AuthState>({ phase: 'loading' });
  /** 呼び出し側がユーザーを渡していれば、それを使う。 */
  const auth: AuthState =
    initialUser === undefined ? fetched : { phase: 'ready', user: initialUser };

  const loadUser = useCallback(async () => {
    setFetched({ phase: 'loading' });
    try {
      const user = await fetchCurrentUserShared(apiBaseUrl);
      setFetched({ phase: 'ready', user });
    } catch (error) {
      console.error('ログイン状態の取得に失敗。', error);
      setFetched({ phase: 'failed' });
    }
  }, [apiBaseUrl]);

  useEffect(() => {
    if (!redirectTo && initialUser === undefined) {
      void loadUser();
    }
  }, [redirectTo, initialUser, loadUser]);

  if (redirectTo) {
    return null;
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-neutral-800 pb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="text-2xl font-bold tracking-tight text-heading outline-none sm:text-3xl"
            >
              設定
            </h1>
            <p className="mt-1 text-xs text-neutral-400">
              外部連携用のAPIトークン(PAT)、Geminiとの連携、表示名の設定。
            </p>
          </div>

          <a
            href="/documents?mine=1"
            className={buttonClass('secondary', 'self-start')}
          >
            マイ文書を開く
          </a>
        </div>
      </div>

      {auth.phase === 'loading' && (
        <p role="status" className="text-sm text-fg-muted">
          読み込み中です。
        </p>
      )}

      {auth.phase === 'failed' && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-surface border border-danger/40 bg-danger/10 p-4 text-sm text-danger sm:flex-row sm:items-center sm:justify-between"
        >
          <span>ログイン状態の取得に失敗しました。</span>
          <button
            type="button"
            onClick={async () => {
              await loadUser();
              requestFocus(() => headingRef.current);
            }}
            className="self-start rounded-control border border-line-strong px-3 py-1 text-fg hover:bg-surface-strong max-sm:min-h-11 pointer-coarse:min-h-11"
          >
            再試行
          </button>
        </div>
      )}

      {auth.phase === 'ready' &&
        (auth.user ? (
          <>
            <AccountSection user={auth.user} />
            <UserTokensContainer
              apiBaseUrl={apiBaseUrl}
              initialUser={auth.user}
              onSettled={handleTokensSettled}
            />
            <McpClientsContainer
              apiBaseUrl={apiBaseUrl}
              user={auth.user}
              isPositionSettled={areTokensSettled}
            />
            <ProfileSection apiBaseUrl={apiBaseUrl} user={auth.user} />
            <LogoutSection apiBaseUrl={apiBaseUrl} initialUser={auth.user} />
          </>
        ) : (
          <TokenLoginPrompt
            apiBaseUrl={apiBaseUrl}
            returnTo={`${window.location.pathname}${window.location.search}`}
          />
        ))}
    </div>
  );
};
