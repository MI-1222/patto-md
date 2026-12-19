import React, { useEffect, useState } from 'react';
import type { AuthUser } from '@patto-md/shared';
import { UserTokensContainer } from '../tokens';
import { LogoutSection } from './LogoutSection';
import { ProfileSection } from './ProfileSection';
import { buildLegacyMyRedirect } from '../../lib/documents/listUrl';

/** マイページメインコンテナの `props` 定義。 */
export interface MyPageContainerProps {
  /** APIベースURL。 */
  apiBaseUrl?: string;
  /**
   * 解決済みの初期ログインユーザー情報(任意)。
   * 省略した場合 (静的な画面) は、トークン管理がクライアント側で取得する。
   */
  initialUser?: AuthUser | null;
}

/**
 * マイページ画面のコンポーネント。
 *
 * 同時編集で見せる表示名の編集と、外部連携用のAPIトークン(PAT)の発行・管理、ログアウトを提供する。
 * 自分の文書の一覧は、文書一覧画面(`/documents?mine=1`)が担う。
 * 旧 `/my`(マイドキュメント)のリンクとブックマークは、ブラウザで文書一覧画面へ転送する
 * (トークン管理の `tab=tokens` は転送しない)。ブラウザだけで描画する前提である。
 */
export const MyPageContainer: React.FC<MyPageContainerProps> = ({
  apiBaseUrl,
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

  if (redirectTo) {
    return null;
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-neutral-800 pb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-100 sm:text-3xl">
              マイページ
            </h1>
            <p className="mt-1 text-xs text-neutral-400">
              表示名と、外部連携用のAPIトークン(PAT)の設定。
            </p>
          </div>

          <a
            href="/documents?mine=1"
            className="inline-flex items-center justify-center self-start rounded-lg border border-neutral-700 bg-neutral-800/60 px-4 py-2 text-xs font-medium text-neutral-200 transition-colors hover:bg-neutral-800"
          >
            マイ文書を開く
          </a>
        </div>
      </div>

      <ProfileSection apiBaseUrl={apiBaseUrl} />

      <UserTokensContainer apiBaseUrl={apiBaseUrl} initialUser={initialUser} />

      <LogoutSection apiBaseUrl={apiBaseUrl} initialUser={initialUser} />
    </div>
  );
};
