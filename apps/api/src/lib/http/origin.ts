/**
 * フロントエンドのオリジン解決ユーティリティ。
 *
 * @module
 */

/** ローカル開発時のフロントエンド (Astro の開発サーバー) のオリジン。 */
const LOCAL_FRONTEND_ORIGIN = 'http://localhost:4321';

/** API の `workers.dev` ホスト名。キャプチャはアカウントのサブドメイン。 */
const API_WORKERS_DEV_HOSTNAME = /^patto-md-api\.([a-z0-9-]+)\.workers\.dev$/;

/**
 * フロントエンドのオリジンを解決する。
 *
 * 次の順に採用する。
 *
 * 1. 環境変数 `FRONTEND_ORIGIN` の値 (前後の空白と末尾のスラッシュは除去)。
 * 2. リクエスト先が `patto-md-api.<account>.workers.dev` の場合は、
 *    同じアカウントの `patto-md-web.<account>.workers.dev`。
 * 3. ローカル開発用の `http://localhost:4321`。
 *
 * カスタムドメインや Worker 名を変えた構成では 2 が当てはまらないため、
 * `FRONTEND_ORIGIN` の指定が必要となる。
 *
 * @param reqUrl - API が受けたリクエストの完全な URL。
 * @param configuredOrigin - 環境変数 `FRONTEND_ORIGIN` の値 (任意)。
 * @returns 末尾にスラッシュを持たないフロントエンドのオリジン。
 */
export function resolveFrontendOrigin(
  reqUrl: string,
  configuredOrigin?: string,
): string {
  const configured = configuredOrigin?.trim().replace(/\/+$/, '');
  if (configured) {
    return configured;
  }

  const account = API_WORKERS_DEV_HOSTNAME.exec(new URL(reqUrl).hostname)?.[1];
  if (account) {
    return `https://patto-md-web.${account}.workers.dev`;
  }

  return LOCAL_FRONTEND_ORIGIN;
}
