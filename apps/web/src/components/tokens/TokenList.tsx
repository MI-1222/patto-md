import React, { useRef, useState } from 'react';
import type { TokenScope, UserApiTokenItem } from '@patto-md/shared';
import { isUnauthorizedError } from '../../lib/api/errors';
import { formatRelativeTime } from '../../lib/format/relativeTime';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { KeyIcon, TrashIcon } from '../svg/ActionIcons';
import { Button } from '../ui/Button';
import { TOUCH_TARGET_CLASS } from '../ui/classes';

/** トークン一覧コンポーネントの `props` 定義。 */
export interface TokenListProps {
  /** 発行済みトークンの配列。 */
  tokens: UserApiTokenItem[];
  /** トークン失効処理ハンドラー。失敗は例外で返す。セッション切れの案内は、呼び出し側が出す。 */
  onDeleteToken: (tokenId: string) => Promise<void>;
  /** 現在失効処理中のトークンID(未処理時は `null`)。 */
  isDeletingId: string | null;
  /** 一覧の見出し。失効の後に、次の行が無ければフォーカスを移す。 */
  headingRef?: React.RefObject<HTMLElement | null>;
}

/**
 * 有効期限の表示情報(ラベル、警告状態)を判定する。
 *
 * @param expiresAt - 有効期限のISO 8601文字列(無期限時は `null`)。
 * @returns 表示ラベルと警告判定。
 */
function getExpirationStatus(expiresAt: string | null): {
  label: string;
  isExpired: boolean;
  isWarning: boolean;
} {
  if (!expiresAt) {
    return { label: '無期限', isExpired: false, isWarning: false };
  }

  const expireTime = new Date(expiresAt).getTime();
  const now = Date.now();

  if (expireTime <= now) {
    return { label: '期限切れ', isExpired: true, isWarning: false };
  }

  const diffMs = expireTime - now;
  const diffMinutes = Math.ceil(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  if (diffHours < 24) {
    const label =
      diffHours > 0
        ? `残り${diffHours}時間`
        : `残り${Math.max(1, diffMinutes)}分`;
    return { label, isExpired: false, isWarning: true };
  }

  if (diffDays <= 7) {
    return { label: `残り${diffDays}日`, isExpired: false, isWarning: true };
  }

  const date = new Date(expiresAt);
  const formatted = `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(
    date.getDate(),
  ).padStart(2, '0')}`;
  return { label: `${formatted}まで`, isExpired: false, isWarning: false };
}

/**
 * スコープのバッジ装飾情報を取得する。
 *
 * @param scope - 認可スコープ。
 * @returns ラベルとCSSクラス。
 */
function getScopeBadge(scope: TokenScope): {
  label: string;
  className: string;
} {
  switch (scope) {
    case 'documents:read':
      return {
        label: 'read',
        className: 'bg-success/10 text-emerald-400 border-success/40',
      };
    case 'documents:write':
      return {
        label: 'write',
        className: 'bg-blue-500/10 text-blue-400 border-blue-500/40',
      };
    case 'documents:delete':
      return {
        label: 'delete',
        className: 'bg-danger/10 text-red-400 border-danger/40',
      };
    default:
      return {
        label: scope,
        className: 'bg-neutral-800 text-neutral-400 border-neutral-700',
      };
  }
}

/** `RevokeConfirm` の `props`。 */
interface RevokeConfirmProps {
  /** 失効するトークンの名前。 */
  name: string;
  /** このトークンを失効しているか。 */
  isDeleting: boolean;
  /** 失効を送れないか。 */
  isConfirmDisabled: boolean;
  /** 確認を閉じる。 */
  onCancel: () => void;
  /** 失効する。 */
  onConfirm: () => void;
}

/**
 * 失効の確認。表とカードで、同じ文と操作を出す。
 *
 * 戻せない操作のため、開いたら「キャンセル」へフォーカスを移す。
 */
const RevokeConfirm: React.FC<RevokeConfirmProps> = ({
  name,
  isDeleting,
  isConfirmDisabled,
  onCancel,
  onConfirm,
}) => (
  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
    <p className="text-xs wrap-anywhere text-danger">
      {`トークン「${name}」を失効させますか? このトークンを使うアプリからの接続は止まり、元に戻せません。`}
    </p>
    <div className="flex shrink-0 flex-wrap justify-end gap-2">
      <Button
        variant="secondary"
        autoFocus
        onClick={onCancel}
        disabled={isDeleting}
      >
        キャンセル
      </Button>
      <Button variant="danger" onClick={onConfirm} disabled={isConfirmDisabled}>
        {isDeleting ? '失効中...' : '失効する'}
      </Button>
    </div>
  </div>
);

/**
 * 発行済みパーソナルアクセストークン一覧を表示するコンポーネント。
 *
 * デスクトップテーブルとモバイルカードの両方に対応し、行内での失効確認を提供する。
 * 発行のボタンは持たない。空のときも、呼び出し側の見出しのボタンから発行する。
 */
export const TokenList: React.FC<TokenListProps> = ({
  tokens,
  onDeleteToken,
  isDeletingId,
  headingRef,
}) => {
  const [confirmingTokenId, setConfirmingTokenId] = useState<string | null>(
    null,
  );
  /** 失効に失敗した行と、その理由。 */
  const [revokeError, setRevokeError] = useState<{
    tokenId: string;
    message: string;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const requestFocus = useFocusRequest();

  /**
   * 行の「失効」のボタンへフォーカスを移す。
   *
   * 表とカードの両方にあるが、画面に出ていない側は `focus` が効かないため、移せたほうを返す。
   */
  const focusRevokeButton = (tokenId: string): HTMLElement | null => {
    const buttons = rootRef.current?.querySelectorAll<HTMLElement>(
      `[data-revoke-token="${CSS.escape(tokenId)}"]`,
    );
    for (const button of buttons ?? []) {
      button.focus();
      if (document.activeElement === button) {
        return button;
      }
    }
    return null;
  };

  /** 失効の確認を開くか閉じる。 */
  const toggleConfirm = (tokenId: string) => {
    setRevokeError(null);
    setConfirmingTokenId((current) => (current === tokenId ? null : tokenId));
  };

  const cancelConfirm = (tokenId: string) => {
    setConfirmingTokenId(null);
    requestFocus(() => focusRevokeButton(tokenId));
  };

  const revoke = async (tokenId: string) => {
    const nextTokenId =
      tokens[tokens.findIndex((token) => token.id === tokenId) + 1]?.id;
    setRevokeError(null);
    try {
      await onDeleteToken(tokenId);
    } catch (error) {
      if (!isUnauthorizedError(error)) {
        setRevokeError({
          tokenId,
          message:
            error instanceof Error && error.message
              ? error.message
              : 'トークンの失効に失敗しました。',
        });
      }
    }
    // 失効を待つ間に開いた、ほかの行の確認は閉じない。
    setConfirmingTokenId((current) => (current === tokenId ? null : current));
    // 失敗して行が残っていれば対象の行、消えていれば次の行へ移す。
    requestFocus(
      () =>
        focusRevokeButton(tokenId) ??
        (nextTokenId ? focusRevokeButton(nextTokenId) : null) ??
        headingRef?.current,
    );
  };

  if (tokens.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-800 bg-neutral-900/30 px-6 py-12 text-center">
        <div className="mb-3 rounded-full bg-neutral-800/80 p-3 text-neutral-400">
          <KeyIcon className="size-6" />
        </div>
        <h3 className="text-sm font-semibold text-neutral-200">
          パーソナルアクセストークンは未発行です。
        </h3>
        <p className="mt-1 max-w-md text-xs text-neutral-400">
          CLIツールや外部スクリプト、AIエージェントから文書を公開・更新するためのトークンを発行できます。このトークンを使う場合、ボット検証(Turnstile)は不要です。
        </p>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="space-y-4">
      <div className="hidden overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900/40 md:block">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-neutral-800 bg-neutral-900/80 text-neutral-400">
            <tr>
              <th className="px-4 py-3 font-medium">トークン名</th>
              <th className="px-4 py-3 font-medium">プレフィックス / マスク</th>
              <th className="px-4 py-3 font-medium">権限</th>
              <th className="px-4 py-3 font-medium">有効期限</th>
              <th className="px-4 py-3 font-medium">最終利用</th>
              <th className="px-4 py-3 text-right font-medium">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-800/60">
            {tokens.map((token) => {
              const expiration = getExpirationStatus(token.expiresAt);
              const isConfirming = confirmingTokenId === token.id;
              const isDeleting = isDeletingId === token.id;

              return (
                <React.Fragment key={token.id}>
                  <tr className="transition-colors hover:bg-neutral-800/30">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-neutral-100">
                        {token.name}
                      </div>
                      <div className="text-xs text-fg-subtle">
                        作成: {formatRelativeTime(token.createdAt)}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-neutral-300">
                      <span className="rounded border border-neutral-800 bg-neutral-950 px-2 py-0.5 text-xs">
                        {token.tokenMasked}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {token.scopes.map((scope) => {
                          const badge = getScopeBadge(scope);
                          return (
                            <span
                              key={scope}
                              className={`rounded border px-1.5 py-0.5 font-mono text-xs font-medium ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`font-medium ${
                          expiration.isExpired
                            ? 'text-red-400'
                            : expiration.isWarning
                              ? 'text-amber-400'
                              : 'text-neutral-300'
                        }`}
                      >
                        {expiration.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-neutral-400">
                      {token.lastUsedAt
                        ? formatRelativeTime(token.lastUsedAt)
                        : '未使用'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleConfirm(token.id)}
                        disabled={isDeleting}
                        aria-expanded={isConfirming}
                        data-revoke-token={token.id}
                        className={`inline-flex items-center gap-1 rounded-control border border-line-strong bg-surface px-2.5 py-1 text-xs whitespace-nowrap text-fg-muted outline-focus transition-colors hover:border-danger/40 hover:bg-danger/10 hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 ${TOUCH_TARGET_CLASS}`}
                        title="トークンを失効"
                      >
                        <TrashIcon className="size-3.5" />
                        <span>失効</span>
                        <span className="sr-only">({token.name})</span>
                      </button>
                    </td>
                  </tr>

                  {isConfirming && (
                    <tr className="bg-danger/10">
                      <td colSpan={6} className="px-4 py-3">
                        <RevokeConfirm
                          name={token.name}
                          isDeleting={isDeleting}
                          isConfirmDisabled={isDeletingId !== null}
                          onCancel={() => cancelConfirm(token.id)}
                          onConfirm={() => void revoke(token.id)}
                        />
                      </td>
                    </tr>
                  )}
                  {revokeError?.tokenId === token.id && (
                    <tr className="bg-danger/10">
                      <td colSpan={6} className="px-4 py-3">
                        <p role="alert" className="text-xs text-danger">
                          {revokeError.message}
                        </p>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="space-y-3 md:hidden">
        {tokens.map((token) => {
          const expiration = getExpirationStatus(token.expiresAt);
          const isConfirming = confirmingTokenId === token.id;
          const isDeleting = isDeletingId === token.id;

          return (
            <div
              key={token.id}
              className="space-y-3 rounded-xl border border-neutral-800 bg-neutral-900/40 p-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-neutral-100">
                    {token.name}
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-neutral-400">
                    {token.tokenMasked}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleConfirm(token.id)}
                  disabled={isDeleting}
                  aria-expanded={isConfirming}
                  data-revoke-token={token.id}
                  className={`inline-flex shrink-0 items-center justify-center rounded-control border border-line-strong bg-surface p-1.5 text-fg-muted outline-focus transition-colors hover:border-danger/40 hover:bg-danger/10 hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 max-sm:min-w-11 pointer-coarse:min-w-11 ${TOUCH_TARGET_CLASS}`}
                  aria-label={`トークン「${token.name}」を失効`}
                >
                  <TrashIcon className="size-4" />
                </button>
              </div>

              <div className="flex flex-wrap gap-1">
                {token.scopes.map((scope) => {
                  const badge = getScopeBadge(scope);
                  return (
                    <span
                      key={scope}
                      className={`rounded border px-1.5 py-0.5 font-mono text-xs font-medium ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  );
                })}
              </div>

              <div className="flex items-center justify-between border-t border-neutral-800/60 pt-2 text-xs text-neutral-400">
                <div>
                  有効期限:{' '}
                  <span
                    className={
                      expiration.isExpired
                        ? 'font-medium text-red-400'
                        : expiration.isWarning
                          ? 'font-medium text-amber-400'
                          : 'text-neutral-300'
                    }
                  >
                    {expiration.label}
                  </span>
                </div>
                <div>
                  最終利用:{' '}
                  <span className="text-neutral-300">
                    {token.lastUsedAt
                      ? formatRelativeTime(token.lastUsedAt)
                      : '未使用'}
                  </span>
                </div>
              </div>

              {isConfirming && (
                <div className="rounded-control border border-danger/40 bg-danger/10 p-3">
                  <RevokeConfirm
                    name={token.name}
                    isDeleting={isDeleting}
                    isConfirmDisabled={isDeletingId !== null}
                    onCancel={() => cancelConfirm(token.id)}
                    onConfirm={() => void revoke(token.id)}
                  />
                </div>
              )}
              {revokeError?.tokenId === token.id && (
                <p
                  role="alert"
                  className="rounded-control border border-danger/40 bg-danger/10 p-3 text-xs text-danger"
                >
                  {revokeError.message}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <p className="text-xs text-fg-subtle">
        ※
        最終利用日時はデータベース書き込み負荷軽減のため、最大5分程度の更新遅延があります。
      </p>
    </div>
  );
};
