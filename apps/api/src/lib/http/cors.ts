/**
 * CORS (Cross-Origin Resource Sharing) オリジン判定ユーティリティ。
 *
 * @module
 */
import { resolveFrontendOrigin } from './origin.ts';

/** ローカル開発用の Web のオリジン一覧。 */
const LOCAL_WEB_ORIGINS = ['http://localhost:4321', 'http://127.0.0.1:4321'];

/** ローカル開発時の API のホスト名一覧。 */
const LOCAL_API_HOSTNAMES = ['localhost', '127.0.0.1'];

/**
 * リクエスト送信元オリジンが許可対象であるかを判定する。
 *
 * 資格情報付きのリクエストを受け付けるため、許可するのは次のオリジンに限る。
 *
 * - `resolveFrontendOrigin` で解決した自分のフロントエンドのオリジン。
 * - API をローカルホストで受けた場合の、ローカル開発用オリジン。
 *
 * ローカル開発用オリジンは、本番の API では `FRONTEND_ORIGIN` に指定した場合だけ許可する。
 * 指定が無く Web のオリジンを導出できないホストで、`resolveFrontendOrigin` の、
 * ローカル向けの既定値を許可しないためである。
 *
 * @param origin - 判定対象の `Origin` ヘッダー文字列。
 * @param reqUrl - API が受けたリクエストの完全な URL。
 * @param configuredOrigin - 環境変数 `FRONTEND_ORIGIN` の値 (任意)。
 * @returns 許可される場合は該当オリジン文字列、不許可の場合は `null`。
 */
export function resolveAllowedOrigin(
  origin: string,
  reqUrl: string,
  configuredOrigin?: string,
): string | null {
  if (LOCAL_WEB_ORIGINS.includes(origin)) {
    if (LOCAL_API_HOSTNAMES.includes(new URL(reqUrl).hostname)) {
      return origin;
    }
    if (!configuredOrigin?.trim()) {
      return null;
    }
  }

  return origin === resolveFrontendOrigin(reqUrl, configuredOrigin)
    ? origin
    : null;
}
