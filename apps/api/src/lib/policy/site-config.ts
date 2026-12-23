/**
 * 運用者がデプロイ時の環境変数で設定する、サイト全体の動作。
 *
 * 判定は環境変数の参照だけで行い、D1 や KV を読まない。
 *
 * @module
 */

import {
  MAX_EDIT_PROTECTED_FOLDERS,
  validateFolderSlug,
} from '@patto-md/shared';

/** 匿名のアップロードの可否を指定する環境変数の名前。 */
export const ALLOW_ANONYMOUS_UPLOAD_ENV_NAME = 'ALLOW_ANONYMOUS_UPLOAD';

/** 編集を許可する保護フォルダの slug を指定する環境変数の名前。 */
export const EDIT_PROTECTED_FOLDERS_ENV_NAME = 'EDIT_PROTECTED_FOLDERS';

/** 環境変数の値が不正なときに投げる例外。 */
export class InvalidSiteConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSiteConfigError';
  }
}

/**
 * 匿名 (未ログイン) の利用者に、文書の作成を許すかを解決する。
 *
 * 未設定と空文字は、従来どおり許す (`true`)。
 * 前後の空白と大文字小文字を無視して、`true` と `false` だけを受け付ける。
 * 禁止のつもりが `0` や `no` の書き間違いで許す状態にならないよう、ほかの値は例外にする。
 *
 * @param env - 環境変数。`ALLOW_ANONYMOUS_UPLOAD` だけを読む。
 * @returns 匿名の作成を許す場合は `true`。
 * @throws {InvalidSiteConfigError} 値が `true` と `false` のどちらでもない場合。
 */
export function resolveAllowAnonymousUpload(env: {
  ALLOW_ANONYMOUS_UPLOAD?: string;
}): boolean {
  const raw = env.ALLOW_ANONYMOUS_UPLOAD?.trim().toLowerCase();
  if (raw === undefined || raw === '') {
    return true;
  }
  if (raw === 'true') {
    return true;
  }
  if (raw === 'false') {
    return false;
  }
  throw new InvalidSiteConfigError(
    `${ALLOW_ANONYMOUS_UPLOAD_ENV_NAME} には true か false を指定してください。`,
  );
}

/** 環境変数が不正なときの応答の文言。不正な値そのものは返さない。 */
export const INVALID_SITE_CONFIG_RESPONSE_MESSAGE =
  'サーバーの設定が不正です。運用者に連絡してください。';

/**
 * 編集を許可する保護フォルダの slug を解決する。
 *
 * 値は slug のカンマ区切りで、前後の空白を除いて小文字にそろえ、重複を除く。
 * 未設定と空白だけの値は、編集をフォルダで制限しない (`null`)。
 * 指定した場合は、保護フォルダの外の文書の作成と編集を拒否する。子孫のフォルダも保護フォルダとして扱う。
 * slug の形式が不正な値と、件数の上限を超える値は、制限が意図と違う形で効かないよう例外にする。
 *
 * @param env - 環境変数。`EDIT_PROTECTED_FOLDERS` だけを読む。
 * @returns 保護フォルダの slug の一覧。制限しない場合は `null`。
 * @throws {InvalidSiteConfigError} slug が空、不正、または件数の上限を超える場合。
 */
export function resolveEditProtectedFolders(env: {
  EDIT_PROTECTED_FOLDERS?: string;
}): string[] | null {
  const raw = env.EDIT_PROTECTED_FOLDERS;
  if (raw === undefined || raw.trim() === '') {
    return null;
  }
  const slugs: string[] = [];
  for (const part of raw.split(',')) {
    const result = validateFolderSlug(part, { allowReserved: true });
    if (!result.ok) {
      throw new InvalidSiteConfigError(
        `${EDIT_PROTECTED_FOLDERS_ENV_NAME} には、フォルダの slug をカンマで区切って指定してください。`,
      );
    }
    if (!slugs.includes(result.slug)) {
      slugs.push(result.slug);
    }
  }
  if (slugs.length > MAX_EDIT_PROTECTED_FOLDERS) {
    throw new InvalidSiteConfigError(
      `${EDIT_PROTECTED_FOLDERS_ENV_NAME} に指定できるフォルダは ${MAX_EDIT_PROTECTED_FOLDERS} 件までです。`,
    );
  }
  return slugs;
}
