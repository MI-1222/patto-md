import React from 'react';
import type { AuthUser } from '@patto-md/shared';
import { UserTokensContainer } from '../tokens';

/** マイページメインコンテナの `props` 定義。 */
export interface MyPageContainerProps {
  /** APIベースURL。 */
  apiBaseUrl?: string;
  /**
   * SSR側で解決された初期ログインユーザー情報(任意)。
   * SSRで解決できなかった場合は `undefined` とし、トークン管理にクライアント側での取得を任せる。
   */
  initialUser?: AuthUser | null;
}

/**
 * マイページ画面のコンポーネント。
 *
 * 外部連携用のAPIトークン(PAT)の発行・管理を提供する。
 * 自分の文書の一覧は、文書一覧画面(`/documents?mine=1`)が担う。
 */
export const MyPageContainer: React.FC<MyPageContainerProps> = ({
  apiBaseUrl,
  initialUser,
}) => {
  return (
    <div className="space-y-6">
      <div className="border-b border-neutral-800 pb-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-100 sm:text-3xl">
              マイページ
            </h1>
            <p className="mt-1 text-xs text-neutral-400">
              外部連携用のAPIトークン(PAT)の設定。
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

      <UserTokensContainer apiBaseUrl={apiBaseUrl} initialUser={initialUser} />
    </div>
  );
};
