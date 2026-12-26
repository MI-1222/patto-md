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
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/classes';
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
  /** 最初の読み込みが、成否を問わず終わった後に呼ぶ。描画をまたいで同じ関数を渡す。 */
  onSettled?: () => void;
}

/** セッションが切れた場合の文言。 */
const SESSION_EXPIRED_MESSAGE =
  'セッションの有効期限が切れました。再度ログインしてください。';

/**
 * パーソナルアクセストークン(PAT)の管理を行うメインReact Islandコンポーネント。
 *
 * 一覧取得、新規発行、ワンタイム平文表示、インライン失効確認を統合管理する。
 */
export const UserTokensContainer: React.FC<UserTokensContainerProps> = ({
  apiBaseUrl = getApiBaseUrl(),
  initialUser,
  onSettled,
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

  const headingRef = useRef<HTMLHeadingElement>(null);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const loginLinkRef = useRef<HTMLAnchorElement>(null);
  const requestFocus = useFocusRequest();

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
        setErrorMessage(SESSION_EXPIRED_MESSAGE);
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

  useEffect(() => {
    if (isSettled) {
      onSettled?.();
    }
  }, [isSettled, onSettled]);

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
      if (hasTokenList) {
        setTokens((prev) => [newItem, ...prev]);
      } else {
        // 一覧が無いまま 1 件だけを足すと、ほかのトークンが無いように見えるため、取り直す。
        void loadTokens();
      }

      setIsCreateOpen(false);
      setCreatedToken(newPat);
    } catch (error) {
      if (isUnauthorizedError(error)) {
        // モーダルを閉じた後も、発行できない理由と再ログインを欄に残す。
        setIsSessionExpired(true);
        setErrorMessage(SESSION_EXPIRED_MESSAGE);
      }
      throw error;
    }
  };

  /**
   * トークン失効ハンドラー。
   *
   * 失敗は例外で返し、`TokenList` が対象の行に理由を出す。セッション切れの案内だけは、この欄に出す。
   */
  const handleDeleteToken = async (tokenId: string) => {
    setIsDeletingId(tokenId);
    // 文言を消すときは、セッション切れの状態も戻す。理由を示さないまま発行のボタンが無効になるのを避ける。
    setErrorMessage(null);
    setIsSessionExpired(false);

    try {
      await deleteUserToken(tokenId, apiBaseUrl);
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
    } catch (error) {
      console.error('トークン失効エラー。', error);
      if (isUnauthorizedError(error)) {
        setIsSessionExpired(true);
        setErrorMessage(SESSION_EXPIRED_MESSAGE);
      }
      throw error;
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
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-lg font-bold tracking-tight text-heading outline-none sm:text-xl"
          >
            APIトークン設定 (PAT)
          </h2>
          <p className="mt-1 text-xs text-neutral-400">
            CLIツールや外部クライアントから接続するためのトークンです。ボット検証(Turnstile)は不要です。
          </p>
        </div>

        <Button
          ref={createButtonRef}
          variant="primary"
          onClick={() => setIsCreateOpen(true)}
          disabled={isLoading || isSessionExpired || !currentUser}
          className="self-start"
        >
          ＋ 新規トークンを発行
        </Button>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="flex flex-col items-start gap-2 rounded-surface border border-danger/40 bg-danger/10 p-4 text-xs text-danger sm:flex-row sm:items-center sm:justify-between"
        >
          <span>{errorMessage}</span>
          {isSessionExpired && currentUser ? (
            <a
              ref={loginLinkRef}
              // 別のアカウントに切り替わらないように、ログイン中だった認証の提供元へ向かう。
              href={buildOAuthLoginUrl(
                apiBaseUrl,
                currentUser.provider,
                returnToUrl,
              )}
              className={buttonClass('secondary')}
            >
              再ログイン
            </a>
          ) : (
            <Button
              variant="secondary"
              onClick={async () => {
                await loadTokens();
                requestFocus(() => headingRef.current);
              }}
            >
              再試行
            </Button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/30 p-8 text-center">
          <div className="inline-block size-6 animate-spin rounded-full border-2 border-neutral-700 border-t-blue-500" />
          <p className="text-xs text-neutral-400">
            トークン一覧を読み込み中...
          </p>
        </div>
      ) : !currentUser ? null : hasTokenList ? (
        <TokenList
          tokens={tokens}
          onDeleteToken={handleDeleteToken}
          isDeletingId={isDeletingId}
          headingRef={headingRef}
        />
      ) : (
        <p className="text-xs text-fg-subtle">一覧を表示できません。</p>
      )}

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
        onClose={() => {
          setIsCreateOpen(false);
          // ログインが切れた後は、戻り先の発行のボタンが無効のため、再ログインへ移す。
          requestFocus(() => loginLinkRef.current);
        }}
        onCreateToken={handleCreateToken}
      />

      {createdToken && (
        <TokenRevealModal
          token={createdToken}
          onClose={() => {
            setCreatedToken(null);
            requestFocus(() => createButtonRef.current);
          }}
        />
      )}
    </div>
  );
};
