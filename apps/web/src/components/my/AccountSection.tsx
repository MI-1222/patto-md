/**
 * 設定画面の、ログイン中のアカウントの欄。
 *
 * @module
 */

import React, { useId } from 'react';
import type { AuthUser } from '@patto-md/shared';

/** ログインに使ったサービスの表示名。 */
const PROVIDER_LABELS: Record<AuthUser['provider'], string> = {
  github: 'GitHub',
  discord: 'Discord',
};

/** `AccountSection` の `props`。 */
export interface AccountSectionProps {
  /** ログイン中のユーザー。 */
  user: AuthUser;
}

/**
 * ログイン中のアカウントの名前と、GitHub と Discord のどちらで入ったかを示す。
 *
 * ヘッダーにはログイン状態を出さないため、利用者が確かめる場所になる。
 *
 * @param props - ログイン中のユーザー。
 */
export const AccountSection: React.FC<AccountSectionProps> = ({ user }) => {
  const titleId = useId();

  return (
    <section
      aria-labelledby={titleId}
      className="rounded-2xl border border-line bg-neutral-900/40 p-4 sm:p-6"
    >
      <h2
        id={titleId}
        className="text-lg font-bold tracking-tight text-heading sm:text-xl"
      >
        アカウント
      </h2>
      <p className="mt-2 text-sm font-semibold wrap-anywhere text-fg">
        {user.username}
      </p>
      <p className="mt-1 text-xs text-fg-muted">
        {PROVIDER_LABELS[user.provider]}でログイン中
      </p>
    </section>
  );
};
