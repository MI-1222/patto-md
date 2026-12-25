import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  formatMaskedPat,
  type AuthUser,
  type CreatePatRequest,
  type CreatePatResponse,
  type UserApiTokenItem,
} from '@patto-md/shared';
import {
  createUserToken,
  deleteUserToken,
  fetchUserTokens,
  getApiBaseUrl,
} from '../../lib/api';
import { fetchCurrentUserShared } from '../../lib/api/sharedSessionRequests';
import { isUnauthorizedError } from '../../lib/api/errors';
import { TokenCreateModal } from './TokenCreateModal';
import { TokenList } from './TokenList';
import { TokenLoginPrompt } from './TokenLoginPrompt';
import { TokenRevealModal } from './TokenRevealModal';
import { ClientSetupGuide } from './ClientSetupGuide';
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';

/** トークン管理コンテナの `props` 定義。 */
export interface UserTokensContainerProps {
  /** APIベースURL(省略時は `getApiBaseUrl()` を使用)。 */
  apiBaseUrl?: string;
  /** 呼び出し側が取得済みの認証中ユーザー(任意)。 */
  initialUser?: AuthUser | null;
}

/**
 * パーソナルアクセストークン(PAT)の管理を行うメインReact Islandコンポーネント。
 *
 * 一覧取得、新規発行、ワンタイム平文表示、インライン失効確認を統合管理する。
 */
export const UserTokensContainer: React.FC<UserTokensContainerProps> = ({
  apiBaseUrl = getApiBaseUrl(),
  initialUser,
}) => {
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(
    initialUser ?? null,
  );
  const currentUserRef = useRef<AuthUser | null>(initialUser ?? null);

  useEffect(() => {
    if (initialUser !== undefined) {
      setCurrentUser(initialUser);
      currentUserRef.current = initialUser;
    }
  }, [initialUser]);

  const [tokens, setTokens] = useState<UserApiTokenItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  /** 一覧を一度でも取得できたか。`false` の間は、`tokens` が空でも件数は分からない。 */
  const [hasTokenList, setHasTokenList] = useState<boolean>(false);
  /** 最初の読み込みが、成否を問わず終わったか。 */
  const [isSettled, setIsSettled] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSessionExpired, setIsSessionExpired] = useState<boolean>(false);

  const [isCreateOpen, setIsCreateOpen] = useState<boolean>(false);
  const [createdToken, setCreatedToken] = useState<CreatePatResponse | null>(
    null,
  );
  const [isDeletingId, setIsDeletingId] = useState<string | null>(null);

  /**
   * トークン一覧を API から取得する。
   *
   * ユーザー情報が未解決の場合は先に取得する。
   * `currentUser` を直接参照せず `ref` を経由していることで、ユーザー解決時の再生成によるマウント時二重フェッチが防止される。
   */
  const loadTokens = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    setIsSessionExpired(false);

    try {
      let user = currentUserRef.current;
      if (!user) {
        user = await fetchCurrentUserShared(apiBaseUrl);
        currentUserRef.current = user;
        setCurrentUser(user);
      }

      if (!user) {
        setIsLoading(false);
        return;
      }

      const res = await fetchUserTokens(apiBaseUrl);
      setTokens(res.tokens);
      setHasTokenList(true);
    } catch (error) {
      console.error('PAT一覧の取得に失敗。', error);
      const isAuthError = isUnauthorizedError(error);

      if (isAuthError) {
        setIsSessionExpired(true);
        setErrorMessage(
          'セッションの有効期限が切れました。再度ログインしてください。',
        );
      } else {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'トークン一覧の取得に失敗しました。',
        );
      }
    } finally {
      setIsLoading(false);
      setIsSettled(true);
    }
  }, [apiBaseUrl]);

  useEffect(() => {
    loadTokens();
  }, [loadTokens]);

  /**
   * 新規トークン発行ハンドラー。
   *
   * 発行成功時は一覧先頭にマスク済みアイテムを追加し、発行モーダルを閉じて平文表示モーダルを開く。
   */
  const handleCreateToken = async (payload: CreatePatRequest) => {
    try {
      const newPat = await createUserToken(payload, apiBaseUrl);
      const newItem: UserApiTokenItem = {
        id: newPat.id,
        name: newPat.name,
        tokenMasked: formatMaskedPat(newPat.token.slice(-4)),
        scopes: newPat.scopes,
        expiresAt: newPat.expiresAt,
        lastUsedAt: null,
        createdAt: newPat.createdAt,
      };
      setTokens((prev) => [newItem, ...prev]);

      setIsCreateOpen(false);
      setCreatedToken(newPat);
    } catch (error) {
      const isAuthError = isUnauthorizedError(error);
      if (isAuthError) {
        setIsSessionExpired(true);
      }
      throw error;
    }
  };

  /** トークン失効ハンドラー。 */
  const handleDeleteToken = async (tokenId: string) => {
    setIsDeletingId(tokenId);
    setErrorMessage(null);

    try {
      await deleteUserToken(tokenId, apiBaseUrl);
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
    } catch (error) {
      console.error('トークン失効エラー。', error);
      const isAuthError = isUnauthorizedError(error);
      if (isAuthError) {
        setIsSessionExpired(true);
        setErrorMessage(
          'セッションの有効期限が切れました。再度ログインしてください。',
        );
      } else {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'トークンの失効に失敗しました。',
        );
      }
    } finally {
      setIsDeletingId(null);
    }
  };

  /** 現在のURL(リターン用)。 */
  const returnToUrl =
    typeof window !== 'undefined'
      ? `${window.location.pathname}${window.location.search}`
      : '/my?tab=tokens';

  // ログイン状態を取得できなかった場合 (API の障害など) は、未ログインとは区別し、エラーと再試行を表示する。
  if (!isLoading && !currentUser && !errorMessage) {
    return <TokenLoginPrompt apiBaseUrl={apiBaseUrl} returnTo={returnToUrl} />;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-neutral-100 sm:text-xl">
            APIトークン設定 (PAT)
          </h2>
          <p className="mt-1 text-xs text-neutral-400">
            CLIツールや外部クライアントからTurnstileボット認証をバイパスしてアクセスするためのトークンです。
          </p>
        </div>

        <button
          type="button"
          onClick={() => setIsCreateOpen(true)}
          disabled={isLoading || isSessionExpired || !currentUser}
          className="inline-flex items-center justify-center self-start rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-primary-hover focus:ring-2 focus:ring-blue-400 focus:outline-none disabled:opacity-50"
        >
          ＋ 新規トークンを発行
        </button>
      </div>

      {errorMessage && (
        <div className="flex flex-col gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs text-red-300 sm:flex-row sm:items-center sm:justify-between">
          <span>{errorMessage}</span>
          <div className="flex items-center gap-2">
            {isSessionExpired && currentUser ? (
              <a
                // 別のアカウントに切り替わらないように、ログイン中だった認証の提供元へ向かう。
                href={buildOAuthLoginUrl(
                  apiBaseUrl,
                  currentUser.provider,
                  returnToUrl,
                )}
                className="rounded bg-red-500/20 px-3 py-1 font-semibold text-red-200 transition-colors hover:bg-red-500/30"
              >
                再ログイン
              </a>
            ) : (
              <button
                type="button"
                onClick={loadTokens}
                className="rounded bg-red-500/20 px-3 py-1 transition-colors hover:bg-red-500/30"
              >
                再試行
              </button>
            )}
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/30 p-8 text-center">
          <div className="inline-block size-6 animate-spin rounded-full border-2 border-neutral-700 border-t-blue-500" />
          <p className="text-xs text-neutral-400">
            トークン一覧を読み込み中...
          </p>
        </div>
      ) : currentUser ? (
        <TokenList
          tokens={tokens}
          onDeleteToken={handleDeleteToken}
          isDeletingId={isDeletingId}
        />
      ) : null}

      {/*
        トークンが無いうちは手順を最後まで進めないため閉じておき、発行のボタンを目立たせる。
        件数が分かる前に置き換わらないように最初の読み込みの間は出さず、取得できず件数が分からない場合は開いて出す。
      */}
      {isSettled && (
        <ClientSetupGuide
          apiBaseUrl={apiBaseUrl}
          collapsible={hasTokenList && tokens.length === 0}
        />
      )}

      <TokenCreateModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreateToken={handleCreateToken}
      />

      {createdToken && (
        <TokenRevealModal
          token={createdToken}
          onClose={() => setCreatedToken(null)}
        />
      )}
    </div>
  );
};
