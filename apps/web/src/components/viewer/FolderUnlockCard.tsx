import type { FC } from 'react';
import { getApiBaseUrl } from '../../lib/api/client';
import { FolderPasscodeForm } from '../folders/FolderPasscodeForm';

/** 保護されたフォルダ内の文書の解錠画面の `props` 定義。 */
export interface FolderUnlockCardProps {
  /** 保護されたフォルダの slug。 */
  folderSlug: string;
  /** 保護されたフォルダの名前。 */
  folderTitle: string;
  /** 接続先 API のベース URL。省略すると、実行環境の既定を使う。 */
  apiBaseUrl?: string;
  /** 照合に成功したときに呼ぶ。省略すると、ページを再読み込みして文書を取り直す。 */
  onUnlocked?: () => void;
}

/**
 * パスコードで保護されたフォルダの中にある文書の、閲覧の認証の入力欄。
 *
 * 求めるのは文書ではなくフォルダのパスコードのため、フォルダの照合 API を呼ぶ。
 * 照合に成功すると、API が API のホストへ認証の Cookie を設定し、入力欄が同じ閲覧トークンを Web 側の Cookie にも保存する。
 * 別オリジンの構成でも、SSR がその Cookie を API へ中継できる。続けてページを再読み込みして、文書を取り直す。
 */
export const FolderUnlockCard: FC<FolderUnlockCardProps> = ({
  folderSlug,
  folderTitle,
  apiBaseUrl = getApiBaseUrl(),
  onUnlocked = () => window.location.reload(),
}) => (
  <div className="mx-auto max-w-md px-4 sm:px-6">
    <p className="pt-8 text-center text-xs text-neutral-400">
      この文書は、パスコードで保護されたフォルダにあります。
    </p>
    <FolderPasscodeForm
      title={folderTitle}
      slug={folderSlug}
      apiBaseUrl={apiBaseUrl}
      onUnlocked={onUnlocked}
    />
  </div>
);
