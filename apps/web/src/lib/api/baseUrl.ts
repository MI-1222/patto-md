/**
 * API の接続先 (ベース URL と fetch 関数) の解決。
 */

/**
 * APIのエンドポイントベースURLを取得する。
 * 環境変数 `PUBLIC_API_URL` が設定されている場合は優先して使用し、
 * 未設定時はローカル開発用デフォルトポート (`http://localhost:8787`) を使用する。
 *
 * @returns 正規化されたAPIベースURL。
 */
export function getApiBaseUrl(): string {
  if (
    typeof globalThis !== 'undefined' &&
    (globalThis as unknown as { __PATTO_API_URL__?: string }).__PATTO_API_URL__
  ) {
    return (
      globalThis as unknown as { __PATTO_API_URL__?: string }
    ).__PATTO_API_URL__!.replace(/\/+$/, '');
  }

  const envUrl = import.meta.env?.PUBLIC_API_URL;
  if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim().replace(/\/+$/, '');
  }

  return 'http://localhost:8787';
}

/**
 * サーバーサイド(SSR)実行時のAPIベースURLを解決する。
 *
 * 開発モード(`import.meta.env.DEV`)時はローカルAPI(`http://localhost:8787`)を優先し、
 * 本番環境ではCloudflare Workersランタイムの環境変数を参照する。
 *
 * @param locals - Astroの `locals` オブジェクト。
 * @returns 正規化されたAPIベースURL。
 */
export function resolveServerApiBaseUrl(locals?: unknown): string {
  if (import.meta.env.DEV) {
    const devUrl = import.meta.env.PUBLIC_API_URL;
    return typeof devUrl === 'string' && devUrl.trim().length > 0
      ? devUrl.trim().replace(/\/+$/, '')
      : 'http://localhost:8787';
  }

  const runtimeEnv = (
    locals as { runtime?: { env?: { PUBLIC_API_URL?: string } } } | undefined
  )?.runtime?.env;

  const runtimeUrl =
    runtimeEnv?.PUBLIC_API_URL || import.meta.env.PUBLIC_API_URL;
  if (typeof runtimeUrl === 'string' && runtimeUrl.trim().length > 0) {
    return runtimeUrl.trim().replace(/\/+$/, '');
  }

  return 'http://localhost:8787';
}

/**
 * Astro locals から Cloudflare Service Binding (`API`) の Fetcher 関数を取得する。
 * Service Binding が存在する場合は内部高速通信用の fetch を返し、
 * 存在しない環境(ローカル開発・テスト等)では標準のグローバル `fetch` を返す。
 *
 * @param locals - Astro の `locals` オブジェクト。
 * @returns リクエスト送信用の fetch 関数。
 */
export function getFetcher(locals?: unknown): typeof fetch {
  const service = (
    locals as
      { runtime?: { env?: { API?: { fetch: typeof fetch } } } } | undefined
  )?.runtime?.env?.API;

  if (service && typeof service.fetch === 'function') {
    return service.fetch.bind(service);
  }

  return fetch;
}
