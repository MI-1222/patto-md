/**
 * 運用者がデプロイ時の環境変数で設定する、サイト全体の動作。
 *
 * 判定は環境変数の参照だけで行い、D1 や KV を読まない。
 */

/** 匿名のアップロードの可否を指定する環境変数の名前。 */
export const ALLOW_ANONYMOUS_UPLOAD_ENV_NAME = 'ALLOW_ANONYMOUS_UPLOAD';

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
