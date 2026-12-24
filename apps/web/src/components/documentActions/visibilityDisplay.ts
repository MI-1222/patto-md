/**
 * 公開範囲の表示名とアイコン。閲覧ページと一覧の行で共有する。
 *
 * @module
 */
import type { DocumentVisibility } from '@patto-md/shared';
import { EyeSlashIcon, GlobeIcon, LockIcon } from '../svg/ActionIcons';

/** 公開範囲ごとの表示名とアイコン。 */
export const VISIBILITY_DISPLAY: Record<
  DocumentVisibility,
  { label: string; Icon: typeof GlobeIcon }
> = {
  public: { label: '全体公開', Icon: GlobeIcon },
  unlisted: { label: '限定公開', Icon: EyeSlashIcon },
  protected: { label: 'パスコード保護', Icon: LockIcon },
};
