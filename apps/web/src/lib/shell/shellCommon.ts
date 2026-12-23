/**
 * 閲覧ページとフォルダのページの殻を返す処理が、共有する部品。
 *
 * どちらも、経路の判定、`workers.dev` からの転送、API の接続先の解決、殻の HTML の取得、
 * 応答の組み立てが同じ形のため、ここへ置く。殻で扱えない場合は、呼び出し側が `null` を返す。
 *
 * @module
 */

import { getFetcher, resolveServerApiBaseUrl } from '../api/client';
import {
  createCanonicalRedirectResponse,
  resolveCanonicalRedirect,
} from '../site/canonical-redirect';

/** 殻の処理が使う Worker の環境。 */
export interface ShellEnv {
  /** `1` のとき、殻の経路を有効にする。それ以外は、従来の SSR のまま。 */
  VIEWER_SHELL?: string;
  /** API の Worker への Service Binding。無い環境では、グローバルの `fetch` を使う。 */
  API?: { fetch: typeof fetch };
  /** API のベース URL。 */
  PUBLIC_API_URL?: string;
  /** Web の正規のオリジン。`workers.dev` で受けた要求の転送先になる。 */
  FRONTEND_ORIGIN?: string;
  /** 静的な資産の取得。 */
  ASSETS: { fetch: (input: string | URL | Request) => Promise<Response> };
}

/**
 * 殻の経路で扱う種類の要求か判定する。
 *
 * @param request - 受けた要求。
 * @param env - Worker の環境。
 * @returns 経路が有効 (`VIEWER_SHELL` が `1`) で、GET の要求なら `true`。
 */
export function isShellRequest(request: Request, env: ShellEnv): boolean {
  return env.VIEWER_SHELL === '1' && request.method === 'GET';
}

/**
 * `workers.dev` で受けた要求を、正規のオリジンへ転送する応答を作る。
 *
 * Astro のミドルウェアを通らないため、殻の経路でも、同じ転送を行う。
 *
 * @param request - 受けた要求。
 * @param env - Worker の環境。
 * @returns 転送する場合は、その応答。転送が要らない場合は `null`。
 */
export function resolveShellRedirect(
  request: Request,
  env: ShellEnv,
): Response | null {
  const redirect = resolveCanonicalRedirect(
    request.url,
    request.method,
    env.FRONTEND_ORIGIN,
  );
  return redirect ? createCanonicalRedirectResponse(redirect) : null;
}

/** API への接続の設定。 */
export interface ShellApiConnection {
  /** API のベース URL。 */
  apiBaseUrl: string;
  /** API の取得に使う fetch 関数。Service Binding があればそれを使う。 */
  fetcher: typeof fetch;
}

/**
 * API への接続の設定を、Worker の環境から解決する。
 *
 * @param env - Worker の環境。
 * @returns API のベース URL と、取得に使う fetch 関数。
 */
export function resolveShellApi(env: ShellEnv): ShellApiConnection {
  const locals = { runtime: { env } };
  return {
    apiBaseUrl: resolveServerApiBaseUrl(locals),
    fetcher: getFetcher(locals),
  };
}

/**
 * 実行時の API のベース URL を返す。
 *
 * 殻には、ビルド時に接続先が埋め込まれている。実行時の値がある場合だけ、これを上書きする。
 *
 * @param env - Worker の環境。
 * @returns 末尾のスラッシュを除いた URL。無い場合は `undefined`。
 */
export function resolveRuntimeApiUrl(env: ShellEnv): string | undefined {
  return env.PUBLIC_API_URL?.trim().replace(/\/+$/, '') || undefined;
}

/**
 * 静的な資産として置かれた、殻の HTML を取得する。
 *
 * @param env - Worker の環境。
 * @param url - 受けた要求の URL。資産の取得先のオリジンに使う。
 * @param assetPath - 殻の HTML の、資産としてのパス。
 * @param errorLabel - 取得で例外が出たときのログの見出し。
 * @returns 取得に成功した応答。失敗した場合と、成功の状態でない場合は `null`。
 */
export async function fetchShellTemplate(
  env: ShellEnv,
  url: URL,
  assetPath: string,
  errorLabel: string,
): Promise<Response | null> {
  let template: Response;
  try {
    template = await env.ASSETS.fetch(new URL(assetPath, url));
  } catch (error) {
    console.error(errorLabel, error);
    return null;
  }
  return template.ok ? template : null;
}

/**
 * 組み立てた殻の HTML の応答を作る。
 *
 * @param html - 殻の HTML。
 * @param cacheControl - API が示した `Cache-Control`。無い場合は保存させない。
 * @returns 状態 200 の HTML の応答。
 */
export function createShellHtmlResponse(
  html: string,
  cacheControl: string | null,
): Response {
  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl ?? 'no-store',
    },
  });
}
