import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuthUser,
  CreateMcpOAuthClientRequest,
  CreateMcpOAuthClientResponse,
  McpOAuthClientItem,
} from '@patto-md/shared';
import { ApiError, getApiBaseUrl } from '../../lib/api';
import { isUnauthorizedError } from '../../lib/api/errors';
import {
  createMcpOAuthClient,
  deleteMcpOAuthClient,
  fetchMcpOAuthClients,
} from '../../lib/api/mcpOAuthClients';
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/classes';
import { MCP_CLIENT_LIST_ID } from './clientListId';
import { CopyField } from './CopyField';
import { McpClientForm } from './McpClientForm';
import { McpClientList } from './McpClientList';
import { McpClientRevealModal } from './McpClientRevealModal';

/** `McpClientsContainer` の `props` 定義。 */
export interface McpClientsContainerProps {
  /** ログイン中の利用者。再ログインの提供元を決めるのに使う。 */
  user: AuthUser;
  /** APIベースURL(省略時は `getApiBaseUrl()` を使用)。 */
  apiBaseUrl?: string;
  /** 上にある欄の読み込みが終わり、この欄の位置が動かなくなったか。 */
  isPositionSettled?: boolean;
}

/** セッションが切れた場合の文言。 */
const SESSION_EXPIRED_MESSAGE =
  'セッションの有効期限が切れました。再度ログインしてください。';

/**
 * Gemini の Web アプリから接続するための、OAuth クライアントの発行と管理の欄。
 *
 * Gemini の追加画面と行き来して設定するため、手順を順に並べ、途中に URL のコピーと発行のフォームを置く。
 */
export const McpClientsContainer: React.FC<McpClientsContainerProps> = ({
  user,
  apiBaseUrl = getApiBaseUrl(),
  isPositionSettled = true,
}) => {
  /** 取得できるまでは `null`。件数が分からないことと、0 件を区別する。 */
  const [clients, setClients] = useState<McpOAuthClientItem[] | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSessionExpired, setIsSessionExpired] = useState(false);
  const [created, setCreated] = useState<CreateMcpOAuthClientResponse | null>(
    null,
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const listHeadingRef = useRef<HTMLHeadingElement>(null);
  const loginLinkRef = useRef<HTMLAnchorElement>(null);
  const requestFocus = useFocusRequest();
  /** 一覧へのリンクで開いた場合の移動を、済ませたか。 */
  const hasRevealedRef = useRef(false);

  /** 失敗を表示する。認証の失敗は、再ログインの案内にする。 */
  const showError = useCallback((error: unknown, fallback: string) => {
    if (isUnauthorizedError(error)) {
      setIsSessionExpired(true);
      setErrorMessage(SESSION_EXPIRED_MESSAGE);
      return;
    }
    setErrorMessage(error instanceof Error ? error.message : fallback);
  }, []);

  const load = useCallback(async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await fetchMcpOAuthClients(apiBaseUrl);
      setClients(response.clients);
    } catch (error) {
      console.error('クライアント一覧の取得に失敗。', error);
      showError(error, 'クライアント一覧の取得に失敗しました。');
    } finally {
      setIsLoading(false);
    }
  }, [apiBaseUrl, showError]);

  useEffect(() => {
    void load();
  }, [load]);

  // 画面はブラウザで描画するため、フラグメントの指す一覧は、開いた時点では無い。位置が決まってから移す。
  useEffect(() => {
    if (isLoading || !isPositionSettled || hasRevealedRef.current) {
      return;
    }
    hasRevealedRef.current = true;
    // 読み込みの間に利用者がスクロールしていれば、動かさない。
    if (
      window.location.hash === `#${MCP_CLIENT_LIST_ID}` &&
      window.scrollY === 0
    ) {
      listHeadingRef.current?.focus({ preventScroll: true });
      listHeadingRef.current?.scrollIntoView();
    }
  }, [isLoading, isPositionSettled]);

  const handleCreate = async (payload: CreateMcpOAuthClientRequest) => {
    let response: CreateMcpOAuthClientResponse;
    try {
      response = await createMcpOAuthClient(payload, apiBaseUrl);
    } catch (error) {
      if (isUnauthorizedError(error)) {
        showError(error, SESSION_EXPIRED_MESSAGE);
        requestFocus(() => loginLinkRef.current);
      }
      throw error;
    }
    setCreated(response);
    if (clients === null) {
      // 一覧が無いまま 1 件だけを足すと、ほかのクライアントが無いように見えるため、取り直す。
      void load();
      return;
    }
    const { id, name, redirectUri, createdAt } = response;
    // 発行を待つ間に削除した行を戻さないように、最新の一覧へ足す。
    setClients(
      (previous) =>
        previous && [{ id, name, redirectUri, createdAt }, ...previous],
    );
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    // 文言を消すときは、セッション切れの状態も戻す。理由を示さないままフォームが無効になるのを避ける。
    setErrorMessage(null);
    setIsSessionExpired(false);
    const removeRow = () =>
      setClients(
        (previous) => previous?.filter((client) => client.id !== id) ?? null,
      );
    try {
      await deleteMcpOAuthClient(id, apiBaseUrl);
      removeRow();
    } catch (error) {
      // 別のタブなどで削除済みの場合は、行を消すだけにする。
      if (error instanceof ApiError && error.status === 404) {
        removeRow();
        return;
      }
      console.error('クライアントの削除に失敗。', error);
      showError(error, 'クライアントの削除に失敗しました。');
    } finally {
      setDeletingId(null);
    }
  };

  const mcpUrl = `${apiBaseUrl.replace(/\/+$/, '')}/api/mcp`;
  const returnTo =
    typeof window === 'undefined'
      ? '/my?tab=tokens'
      : `${window.location.pathname}${window.location.search}`;

  return (
    <section aria-labelledby="mcp-clients-heading" className="space-y-4">
      <div>
        <h2
          id="mcp-clients-heading"
          className="text-lg font-bold tracking-tight text-heading sm:text-xl"
        >
          Geminiとの連携
        </h2>
        <p className="mt-1 text-xs text-fg-muted">
          GeminiのWebアプリのカスタムアプリから、文書の公開と管理ができるようにします。カスタムアプリを追加できるかは、Googleアカウントや地域によって異なります。
        </p>
      </div>

      <ol className="list-decimal space-y-5 pl-5 text-sm text-fg marker:text-fg-muted">
        <li className="space-y-2">
          <p>
            Geminiの「連携サービス」で「＋ カスタム」を開き、次のURLを「MCP
            サーバーの URL」に入力して、「リダイレクト URI
            をコピー」を押します。
          </p>
          <CopyField label="MCPサーバーのURL" value={mcpUrl} />
        </li>
        <li className="space-y-2">
          <p>名前と、コピーしたリダイレクトURIを入力して発行します。</p>
          <McpClientForm
            onSubmit={handleCreate}
            disabled={isLoading || isSessionExpired}
          />
        </li>
        <li>
          発行されたクライアントIDとクライアント
          シークレットを、Geminiの「その他の設定」に入力して「次へ」を押します。
        </li>
      </ol>

      <div className="space-y-2">
        <h3
          ref={listHeadingRef}
          id={MCP_CLIENT_LIST_ID}
          tabIndex={-1}
          className="scroll-mt-20 text-sm font-semibold text-heading outline-none"
        >
          発行済みのクライアント
        </h3>
        {/* 削除の失敗が画面の外に出ないように、一覧のすぐ上に出す。 */}
        {errorMessage && (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-surface border border-danger/40 bg-danger/10 p-4 text-xs text-danger sm:flex-row sm:items-center sm:justify-between"
          >
            <span>{errorMessage}</span>
            {isSessionExpired ? (
              <a
                ref={loginLinkRef}
                // 別のアカウントに切り替わらないように、ログイン中だった認証の提供元へ向かう。
                href={buildOAuthLoginUrl(apiBaseUrl, user.provider, returnTo)}
                className={buttonClass('secondary')}
              >
                再ログイン
              </a>
            ) : (
              clients === null && (
                <Button
                  variant="secondary"
                  onClick={async () => {
                    await load();
                    requestFocus(() => listHeadingRef.current);
                  }}
                >
                  再試行
                </Button>
              )
            )}
          </div>
        )}
        {isLoading ? (
          <p role="status" className="text-xs text-fg-subtle">
            読み込み中です。
          </p>
        ) : clients === null ? (
          <p className="text-xs text-fg-subtle">一覧を表示できません。</p>
        ) : (
          <McpClientList
            clients={clients}
            onDelete={handleDelete}
            deletingId={deletingId}
            headingRef={listHeadingRef}
          />
        )}
      </div>

      {created && (
        <McpClientRevealModal
          client={created}
          onClose={() => setCreated(null)}
        />
      )}
    </section>
  );
};
