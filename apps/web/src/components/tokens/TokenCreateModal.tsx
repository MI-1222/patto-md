import React, { useRef, useState } from 'react';
import {
  MAX_PAT_NAME_LENGTH,
  MIN_PAT_NAME_LENGTH,
  TOKEN_SCOPES,
  type CreatePatRequest,
  type TokenExpirationPreset,
  type TokenScope,
} from '@patto-md/shared';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { useSubmitAction } from '../../lib/ui/useSubmitAction';
import { Button } from '../ui/Button';
import { TEXT_INPUT_CLASS } from '../ui/classes';
import { ModalShell } from '../ui/ModalShell';
import { TextInput } from '../ui/TextInput';
import { CloseSvg } from '../svg';

/** トークン新規発行モーダルの `props` 定義。 */
export interface TokenCreateModalProps {
  /** モーダルが開いているかどうかのフラグ。 */
  isOpen: boolean;
  /** モーダルを閉じる際のハンドラー。 */
  onClose: () => void;
  /** トークン作成要求実行ハンドラー。 */
  onCreateToken: (payload: CreatePatRequest) => Promise<void>;
}

/** 各スコープのユーザー向け説明定義。 */
const SCOPE_DESCRIPTIONS: Record<
  TokenScope,
  { label: string; description: string }
> = {
  'documents:read': {
    label: 'documents:read',
    description: '所有する文書の一覧取得および本文の読み取り。',
  },
  'documents:write': {
    label: 'documents:write',
    description: '新しい文書の作成・本文更新・画像アップロード。',
  },
  'documents:delete': {
    label: 'documents:delete',
    description: '所有する文書の完全削除。',
  },
};

/** 有効期限プリセットの選択肢定義。 */
const EXPIRATION_OPTIONS: { value: TokenExpirationPreset; label: string }[] = [
  { value: '30days', label: '30日間 (推奨)' },
  { value: '90days', label: '90日間' },
  { value: '1year', label: '1年間' },
  { value: 'never', label: '無期限' },
];

/** 開いている間の発行フォーム。閉じると取り外され、入力とエラーの状態は捨てる。 */
const TokenCreateDialog: React.FC<Omit<TokenCreateModalProps, 'isOpen'>> = ({
  onClose,
  onCreateToken,
}) => {
  const [name, setName] = useState<string>('');
  const [selectedScopes, setSelectedScopes] = useState<TokenScope[]>([
    'documents:read',
    'documents:write',
  ]);
  const [expiration, setExpiration] = useState<TokenExpirationPreset>('30days');
  const {
    isSubmitting,
    error: errorMessage,
    setError: setErrorMessage,
    run,
    finish,
  } = useSubmitAction('トークンの発行に失敗しました。');
  const errorRef = useRef<HTMLParagraphElement>(null);
  const requestFocus = useFocusRequest();

  /** フォーム入力状態およびエラーメッセージを初期値にリセットする。 */
  const resetForm = () => {
    setName('');
    setSelectedScopes(['documents:read', 'documents:write']);
    setExpiration('30days');
    setErrorMessage(null);
  };

  /** モーダルを閉じる際のハンドラー。 */
  const handleClose = () => {
    if (isSubmitting) return;
    resetForm();
    onClose();
  };

  const trimmedName = name.trim();
  const isNameValid =
    trimmedName.length >= MIN_PAT_NAME_LENGTH &&
    trimmedName.length <= MAX_PAT_NAME_LENGTH;
  const isScopeValid = selectedScopes.length > 0;
  const canSubmit = isNameValid && isScopeValid && !isSubmitting;

  /**
   * スコープのチェック状態を切り替える。
   *
   * @param scope - 対象スコープ。
   */
  const handleScopeToggle = (scope: TokenScope) => {
    setSelectedScopes((prev) =>
      prev.includes(scope)
        ? prev.filter((item) => item !== scope)
        : [...prev, scope],
    );
  };

  /**
   * フォーム送信ハンドラー。
   *
   * トークンを発行し、成功時はフォーム状態を初期値に戻す。
   */
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    const outcome = await run(() =>
      onCreateToken({
        name: trimmedName,
        scopes: selectedScopes,
        expiration,
      }),
    );
    if (!outcome) {
      requestFocus(() => errorRef.current);
      return;
    }
    resetForm();
    finish();
  };

  return (
    <ModalShell
      labelledBy="create-token-title"
      onClose={handleClose}
      isBusy={isSubmitting}
      initialFocusSelectors={['#token-name']}
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-800 pb-4">
          <h2
            id="create-token-title"
            className="text-lg font-bold text-neutral-100"
          >
            新規パーソナルアクセストークン発行
          </h2>
          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            className="inline-flex items-center justify-center p-1 text-fg-muted hover:text-heading disabled:opacity-50 max-sm:min-h-11 max-sm:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            aria-label="閉じる"
          >
            <CloseSvg />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          <div>
            <label
              htmlFor="token-name"
              className="block text-xs font-semibold text-neutral-300"
            >
              トークン名 <span className="text-danger">*</span>
            </label>
            <TextInput
              id="token-name"
              type="text"
              placeholder="例: CLI-Publish-Token, Claude-Agent-Token"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={MAX_PAT_NAME_LENGTH}
              disabled={isSubmitting}
              className="mt-1.5"
            />
            <div className="mt-1 flex justify-between text-xs text-fg-subtle">
              <span>用途やクライアントが分かる名前を推奨します。</span>
              <span>
                {trimmedName.length} / {MAX_PAT_NAME_LENGTH}
              </span>
            </div>
            {name.length > 0 && !isNameValid && (
              <p className="mt-1 text-xs text-danger">
                トークン名は1〜{MAX_PAT_NAME_LENGTH}文字以内で入力してください。
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-300">
              付与する権限 <span className="text-danger">*</span>
            </label>
            <p className="mt-0.5 text-xs text-fg-subtle">
              セキュリティ向上のため、必要な最小限の権限を選択してください。
            </p>

            <div className="mt-2 space-y-2">
              {TOKEN_SCOPES.map((scope) => {
                const info = SCOPE_DESCRIPTIONS[scope];
                const checked = selectedScopes.includes(scope);

                return (
                  <label
                    key={scope}
                    className={`flex cursor-pointer items-start gap-3 rounded-lg border p-2.5 transition-colors ${
                      checked
                        ? 'border-blue-500/40 bg-blue-500/5'
                        : 'border-neutral-800 bg-neutral-950/40 hover:border-neutral-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleScopeToggle(scope)}
                      disabled={isSubmitting}
                      className="mt-0.5 rounded border-neutral-700 text-blue-600 focus:ring-blue-500"
                    />
                    <div className="space-y-0.5">
                      <div className="font-mono text-xs font-semibold text-neutral-200">
                        {info.label}
                      </div>
                      <div className="text-xs text-neutral-400">
                        {info.description}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            {!isScopeValid && (
              <p className="mt-1.5 text-xs text-danger">
                少なくとも1つの権限を選択してください。
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="token-expiration"
              className="block text-xs font-semibold text-neutral-300"
            >
              有効期限
            </label>
            <select
              id="token-expiration"
              value={expiration}
              onChange={(e) =>
                setExpiration(e.target.value as TokenExpirationPreset)
              }
              disabled={isSubmitting}
              className={`${TEXT_INPUT_CLASS} mt-1.5`}
            >
              {EXPIRATION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {errorMessage && (
            <p
              ref={errorRef}
              role="alert"
              tabIndex={-1}
              className="rounded-control border border-danger/40 bg-danger/10 p-3 text-xs text-danger outline-none"
            >
              {errorMessage}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-neutral-800 pt-4">
            <Button
              variant="secondary"
              onClick={handleClose}
              disabled={isSubmitting}
            >
              キャンセル
            </Button>
            <Button variant="primary" type="submit" disabled={!canSubmit}>
              {isSubmitting ? '発行中...' : 'トークンを発行する'}
            </Button>
          </div>
        </form>
      </div>
    </ModalShell>
  );
};

/** パーソナルアクセストークン(PAT)新規発行モーダルコンポーネント。 */
export const TokenCreateModal: React.FC<TokenCreateModalProps> = ({
  isOpen,
  ...props
}) => (isOpen ? <TokenCreateDialog {...props} /> : null);
