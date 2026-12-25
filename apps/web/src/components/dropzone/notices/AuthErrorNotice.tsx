import { useEffect, useState } from 'react';
import {
  describeOAuthError,
  OAUTH_ERROR_PARAM,
} from '../../../lib/api/oauthLogin';

/**
 * ログインに失敗して戻ってきたことを知らせ、ログインの画面への入口を出す案内。
 *
 * ログインの画面は `/my?tab=tokens` である (`tab` の無い `/my` は文書一覧へ転送される)。
 *
 * 失敗の種類はクエリから読み、読んだ後は URL から消す。
 * 残したままだと、再読み込みのたびに表示し、次のログインの戻り先にも引き継がれる。
 *
 * @returns 案内の要素。ログインの失敗が無い場合は `null`。
 */
export function AuthErrorNotice() {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const errorCode = url.searchParams.get(OAUTH_ERROR_PARAM);
    if (errorCode === null) {
      return;
    }
    setMessage(describeOAuthError(errorCode));
    url.searchParams.delete(OAUTH_ERROR_PARAM);
    window.history.replaceState(window.history.state, '', url);
  }, []);

  if (message === null) {
    return null;
  }

  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-surface border border-danger/40 px-4 py-2 text-sm text-danger"
    >
      <p>{message}</p>
      <a
        href="/my?tab=tokens"
        className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-2"
      >
        ログインの画面へ
      </a>
    </div>
  );
}
