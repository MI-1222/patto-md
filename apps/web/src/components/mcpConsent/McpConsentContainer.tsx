/**
 * MCP の OAuth の同意の画面。
 *
 * @module
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AuthUser, TokenScope } from '@patto-md/shared';
import { logout } from '../../lib/api';
import {
  ApiError,
  getErrorMessage,
  isOtherAccountError,
  isUnauthorizedError,
} from '../../lib/api/errors';
import {
  decideMcpOAuthAuthorization,
  fetchMcpOAuthAuthorization,
} from '../../lib/api/mcpOAuthConsent';
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';
import { fetchCurrentUserShared } from '../../lib/api/sharedSessionRequests';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { MCP_CLIENT_LIST_ID } from '../mcpClients/clientListId';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/classes';
import { ConsentAlert } from './ConsentAlert';
import { ConsentForm } from './ConsentForm';

/** 同意の画面の `props`。 */
export interface McpConsentContainerProps {
  /** API のベース URL。 */
  apiBaseUrl: string;
}

/** 画面の状態。 */
type ViewState =
  | { phase: 'loading' }
  | { phase: 'login' }
  | { phase: 'otherAccount'; user: AuthUser; message: string }
  | {
      phase: 'consent';
      user: AuthUser;
      clientName: string;
      redirectHost: string;
      scopes: TokenScope[];
    }
  | { phase: 'rejected'; message: string; redirectUrl: string }
  | { phase: 'invalid'; message: string }
  | { phase: 'failed'; message: string };

/** ログインに使ったサービスの表示名。 */
const PROVIDER_LABELS: Record<AuthUser['provider'], string> = {
  github: 'GitHub',
  discord: 'Discord',
};

/**
 * 取得の失敗のうち、利用者がこの画面で次の行動を取れない理由を、画面の状態にする。
 *
 * @param error - 捕捉したエラー。
 * @param user - ログイン中のユーザー。取得の前に失敗した場合は `null`。
 * @returns ログインの切れ、アカウントの違い、要求の誤りを表す状態。どれでもない場合は `null`。
 */
function toBlockedState(
  error: unknown,
  user: AuthUser | null,
): ViewState | null {
  if (isUnauthorizedError(error)) {
    return { phase: 'login' };
  }
  if (user && isOtherAccountError(error)) {
    return { phase: 'otherAccount', user, message: error.message };
  }
  return null;
}

/** 画面の見出しと中身の並び。 */
const Screen: React.FC<{
  title: string;
  /** 見出しの要素。操作の後に、フォーカスを移すために使う。 */
  titleRef: React.Ref<HTMLHeadingElement>;
  children: React.ReactNode;
}> = ({ title, titleRef, children }) => (
  <div className="space-y-4">
    <h1
      ref={titleRef}
      tabIndex={-1}
      className="text-xl font-bold wrap-anywhere text-heading outline-none"
    >
      {title}
    </h1>
    {children}
  </div>
);

/**
 * AI のアプリが、利用者の文書を操作することへの同意を求める。
 *
 * 認可の要求は、画面の URL のクエリから読む。表示しただけでは何も送らず、
 * 利用者が許可か拒否を押した場合にだけ、接続元へ戻る。ブラウザだけで描画する前提である。
 *
 * @param props - 接続先。
 */
export const McpConsentContainer: React.FC<McpConsentContainerProps> = ({
  apiBaseUrl,
}) => {
  const [query] = useState(() => window.location.search.slice(1));
  const [returnTo] = useState(
    () => `${window.location.pathname}${window.location.search}`,
  );
  const [view, setView] = useState<ViewState>({ phase: 'loading' });
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  /** 送信中の再押下を、状態の反映を待たずに防ぐ。 */
  const busy = useRef(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const requestFocus = useFocusRequest();

  const load = useCallback(async () => {
    setView({ phase: 'loading' });
    let user: AuthUser | null = null;
    try {
      user = await fetchCurrentUserShared(apiBaseUrl);
      if (!user) {
        setView({ phase: 'login' });
        return;
      }
      const info = await fetchMcpOAuthAuthorization(query, apiBaseUrl);
      setView(
        info.status === 'consent'
          ? {
              phase: 'consent',
              user,
              clientName: info.clientName,
              redirectHost: info.redirectHost,
              scopes: info.scopes,
            }
          : {
              phase: 'rejected',
              message: info.message,
              redirectUrl: info.redirectUrl,
            },
      );
    } catch (error) {
      const blocked = toBlockedState(error, user);
      if (blocked) {
        setView(blocked);
        return;
      }
      console.error('接続の要求の確認に失敗。', error);
      const message = getErrorMessage(
        error,
        '接続の要求の確認に失敗しました。',
      );
      setView(
        error instanceof ApiError && error.status === 400
          ? { phase: 'invalid', message }
          : { phase: 'failed', message },
      );
    }
  }, [apiBaseUrl, query]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 要求を確かめ直し、押したボタンが消えた後のフォーカスを見出しへ移す。 */
  const reload = async () => {
    await load();
    requestFocus(() => titleRef.current);
  };

  /** 送信中の再押下を防いで、操作を 1 つずつ実行する。 */
  const runAction = async (action: () => Promise<boolean>) => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    setSubmitting(true);
    setActionError(null);
    // 接続元へ移る場合は、移り終えるまで押せないままにする。
    if (!(await action())) {
      busy.current = false;
      setSubmitting(false);
    }
  };

  const decide = (decision: 'allow' | 'deny', scopes: TokenScope[]) =>
    runAction(async () => {
      try {
        const { redirectUrl } = await decideMcpOAuthAuthorization(
          { query, decision, scopes },
          apiBaseUrl,
        );
        // 戻る操作で、使用済みの同意の画面へ戻らないようにする。
        window.location.replace(redirectUrl);
        return true;
      } catch (error) {
        if (isUnauthorizedError(error)) {
          setView({ phase: 'login' });
          requestFocus(() => titleRef.current);
        } else if (isOtherAccountError(error)) {
          // 別のタブでアカウントを切り替えた場合のため、今のアカウントを取り直して示す。
          await reload();
        } else {
          setActionError(getErrorMessage(error, '選択の送信に失敗しました。'));
          requestFocus(() => errorRef.current);
        }
        return false;
      }
    });

  const signOut = () =>
    runAction(async () => {
      try {
        await logout(apiBaseUrl);
        await reload();
      } catch (error) {
        setActionError(getErrorMessage(error, 'ログアウトに失敗しました。'));
        requestFocus(() => titleRef.current);
      }
      return false;
    });

  switch (view.phase) {
    case 'loading':
      return (
        <Screen titleRef={titleRef} title="アプリの接続">
          <p role="status" className="text-sm text-fg-subtle">
            読み込み中です。
          </p>
        </Screen>
      );
    case 'login':
      return (
        <Screen
          titleRef={titleRef}
          title="アプリの接続には、ログインが必要です"
        >
          <p className="text-sm text-fg-muted">
            クライアントIDを発行したアカウントでログインしてください。ログインの後は、この画面に戻ります。
          </p>
          <div className="flex flex-wrap gap-3">
            <a
              href={buildOAuthLoginUrl(apiBaseUrl, 'github', returnTo)}
              className={buttonClass('secondary', 'flex-1')}
            >
              GitHubでログイン
            </a>
            <a
              href={buildOAuthLoginUrl(apiBaseUrl, 'discord', returnTo)}
              className={buttonClass('secondary', 'flex-1')}
            >
              Discordでログイン
            </a>
          </div>
        </Screen>
      );
    case 'otherAccount':
      return (
        <Screen titleRef={titleRef} title="このアカウントでは許可できません">
          <ConsentAlert message={view.message} />
          <p className="text-xs wrap-anywhere text-fg-muted">
            ログイン中: {view.user.username} (
            {PROVIDER_LABELS[view.user.provider]})
          </p>
          {actionError && <ConsentAlert message={actionError} />}
          <Button
            variant="secondary"
            disabled={submitting}
            onClick={() => void signOut()}
          >
            ログアウト
          </Button>
        </Screen>
      );
    case 'consent':
      return (
        <ConsentForm
          title={`「${view.clientName}」に、patto-mdの文書の操作を許可しますか`}
          account={`${view.user.username} (${PROVIDER_LABELS[view.user.provider]})`}
          redirectHost={view.redirectHost}
          requestedScopes={view.scopes}
          submitting={submitting}
          errorMessage={actionError}
          titleRef={titleRef}
          errorRef={errorRef}
          onDecide={(decision, scopes) => void decide(decision, scopes)}
        />
      );
    case 'rejected':
      return (
        <Screen titleRef={titleRef} title="接続の要求に誤りがあります">
          <ConsentAlert message={view.message} />
          <p className="text-sm text-fg-muted">
            接続元に戻って、設定を確かめてください。
          </p>
          <Button
            variant="secondary"
            onClick={() => window.location.replace(view.redirectUrl)}
          >
            接続元に戻る
          </Button>
        </Screen>
      );
    case 'invalid':
      return (
        <Screen titleRef={titleRef} title="接続の要求を確認できません">
          <ConsentAlert message={view.message} />
          <p className="text-sm text-fg-muted">
            クライアントIDと、登録したリダイレクトURIを確かめて、接続元からやり直してください。
          </p>
          <a
            href={`/my?tab=tokens#${MCP_CLIENT_LIST_ID}`}
            className={buttonClass('secondary')}
          >
            設定の画面を開く
          </a>
        </Screen>
      );
    case 'failed':
      return (
        <Screen titleRef={titleRef} title="アプリの接続">
          <ConsentAlert message={view.message} />
          <Button variant="secondary" onClick={() => void reload()}>
            再試行
          </Button>
        </Screen>
      );
  }
};
