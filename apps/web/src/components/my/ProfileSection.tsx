import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  displayNameSchema,
  MAX_DISPLAY_NAME_LENGTH,
  normalizeDisplayName,
  type AuthUser,
} from '@patto-md/shared';
import {
  ApiError,
  fetchUserProfile,
  getApiBaseUrl,
  updateUserProfile,
} from '../../lib/api';
import { isUnauthorizedError } from '../../lib/api/errors';
import { buildOAuthLoginUrl } from '../../lib/api/oauthLogin';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/classes';
import { TextInput } from '../ui/TextInput';

/** 表示名の編集欄の `props` 定義。 */
export interface ProfileSectionProps {
  /** APIベースURL(省略時は `getApiBaseUrl()` を使用)。 */
  apiBaseUrl?: string;
  /** ログイン中の利用者。再ログインの提供元を決めるのに使う。省くと、再ログインのリンクを出さない。 */
  user?: AuthUser;
}

/** 保存の結果の表示。 */
interface Notice {
  kind: 'success' | 'error';
  text: string;
  /** ログインが切れたための失敗か。 */
  isSessionExpired?: boolean;
}

/**
 * 入力中の表示名を検証する。
 *
 * @param value - 入力欄の値。
 * @returns 問題が無ければ `null`。あれば利用者へ見せる文言。
 */
function validateDisplayName(value: string): string | null {
  const result = displayNameSchema.safeParse(value);
  return result.success
    ? null
    : (result.error.issues[0]?.message ?? '表示名を確認してください。');
}

/**
 * 同時編集で他の参加者に見せる表示名を、自分で編集して保存する欄。
 *
 * ログインしていない場合 (取得が 401) は、何も表示しない。ログインの案内は呼び出し側の `MyPageContainer` が担う。
 */
export const ProfileSection: React.FC<ProfileSectionProps> = ({
  apiBaseUrl = getApiBaseUrl(),
  user,
}) => {
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();

  /** 取得の状態。`ready` のときだけ編集できる。 */
  const [phase, setPhase] = useState<'loading' | 'ready' | 'hidden' | 'failed'>(
    'loading',
  );
  /** サーバーに保存されている表示名。未設定は `null`。 */
  const [saved, setSaved] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestFocus = useFocusRequest();

  const load = useCallback(async () => {
    setPhase('loading');
    try {
      const profile = await fetchUserProfile(apiBaseUrl);
      setSaved(profile.displayName);
      setValue(profile.displayName ?? '');
      setPhase('ready');
    } catch (error) {
      setPhase(
        error instanceof ApiError && error.status === 401 ? 'hidden' : 'failed',
      );
    }
  }, [apiBaseUrl]);

  useEffect(() => {
    void load();
  }, [load]);

  /** 保存する。`name` が `null` の場合は、設定を消す。 */
  const save = async (name: string | null) => {
    setIsSaving(true);
    setNotice(null);
    try {
      const profile = await updateUserProfile(name, apiBaseUrl);
      setSaved(profile.displayName);
      setValue(profile.displayName ?? '');
      setNotice({
        kind: 'success',
        text:
          profile.displayName === null
            ? '表示名の設定を消しました。ログイン名が表示されます。'
            : '表示名を保存しました。',
      });
    } catch (error) {
      const isSessionExpired = isUnauthorizedError(error);
      setNotice({
        kind: 'error',
        isSessionExpired,
        text: isSessionExpired
          ? 'セッションの有効期限が切れました。再度ログインしてください。'
          : error instanceof Error
            ? error.message
            : '表示名の保存に失敗しました。',
      });
    } finally {
      setIsSaving(false);
      requestFocus(() => inputRef.current);
    }
  };

  if (phase === 'hidden') {
    return null;
  }

  const trimmedError = value === '' ? null : validateDisplayName(value);
  const isUnchanged = normalizeDisplayName(value) === (saved ?? '');
  const canSave =
    phase === 'ready' &&
    !isSaving &&
    value !== '' &&
    trimmedError === null &&
    !isUnchanged;

  return (
    <section
      aria-labelledby={`${inputId}-title`}
      className="rounded-2xl border border-neutral-800 bg-neutral-900/40 p-4 sm:p-6"
    >
      <h2
        ref={headingRef}
        id={`${inputId}-title`}
        tabIndex={-1}
        className="text-lg font-bold tracking-tight text-heading outline-none sm:text-xl"
      >
        表示名
      </h2>
      <p id={hintId} className="mt-1 text-xs leading-relaxed text-neutral-400">
        同時編集で、他の参加者に表示される名前です。未設定の場合は、ログイン名が表示されます。
        {MAX_DISPLAY_NAME_LENGTH}文字までで、前後と連続する空白は整えられます。
      </p>

      {phase === 'failed' ? (
        <div className="mt-4 flex flex-col gap-2 rounded-surface border border-danger/40 bg-danger/10 p-4 text-xs text-danger sm:flex-row sm:items-center sm:justify-between">
          <span role="alert">表示名の取得に失敗しました。</span>
          <Button
            variant="secondary"
            className="self-start"
            onClick={async () => {
              await load();
              requestFocus(() => inputRef.current ?? headingRef.current);
            }}
          >
            再試行
          </Button>
        </div>
      ) : (
        <form
          className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSave) {
              void save(value);
            }
          }}
        >
          <div className="min-w-0 flex-1">
            <label
              htmlFor={inputId}
              className="mb-1 block text-xs font-medium text-neutral-300"
            >
              他の参加者に表示する名前
            </label>
            <TextInput
              ref={inputRef}
              id={inputId}
              type="text"
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
                setNotice(null);
              }}
              disabled={phase !== 'ready'}
              readOnly={isSaving}
              placeholder="未設定 (ログイン名を表示)"
              autoComplete="nickname"
              aria-describedby={`${hintId}${trimmedError ? ` ${errorId}` : ''}`}
              aria-invalid={trimmedError !== null}
            />
            {trimmedError && (
              <p id={errorId} role="alert" className="mt-1 text-xs text-danger">
                {trimmedError}
              </p>
            )}
          </div>
          <div className="flex gap-2 sm:pt-5">
            <Button variant="secondary" type="submit" disabled={!canSave}>
              {isSaving ? '保存中...' : '保存'}
            </Button>
            {saved !== null && (
              <Button
                variant="secondary"
                onClick={() => void save(null)}
                disabled={isSaving}
              >
                設定を消す
              </Button>
            )}
          </div>
        </form>
      )}

      <div aria-live="polite" className="mt-2 min-h-4 text-xs">
        {notice && (
          <p
            role={notice.kind === 'error' ? 'alert' : undefined}
            className={notice.kind === 'error' ? 'text-danger' : 'text-success'}
          >
            {notice.text}
          </p>
        )}
        {notice?.isSessionExpired && user && (
          <a
            // 別のアカウントに切り替わらないように、ログイン中だった認証の提供元へ向かう。
            href={buildOAuthLoginUrl(
              apiBaseUrl,
              user.provider,
              `${window.location.pathname}${window.location.search}`,
            )}
            className={buttonClass('secondary', 'mt-2')}
          >
            再ログイン
          </a>
        )}
      </div>
    </section>
  );
};
