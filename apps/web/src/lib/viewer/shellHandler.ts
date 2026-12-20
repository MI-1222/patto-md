/**
 * 閲覧ページ (`/p/<id>`) の殻を返す Worker の処理。
 *
 * Astro の SSR を通さず、API のメタデータと、ビルドで作った静的な殻の HTML だけで応答する。
 * Free プランの CPU 時間の上限 (1 リクエスト 10ms) に収めるための経路である。
 * 殻で扱えない場合は `null` を返し、呼び出し側が従来の SSR の処理へ渡す。
 */

import { SLUG_PATTERN } from '@patto-md/shared';
import {
  fetchDocument,
  resolveServerApiBaseUrl,
  getFetcher,
} from '../api/client';
import { resolveDocumentOgp } from '../ogp';
import {
  createCanonicalRedirectResponse,
  resolveCanonicalRedirect,
} from '../site/canonical-redirect';
import { buildShellHtml } from './shellTemplate';

/** 殻の HTML の、資産としてのパス。`src/pages/viewer-shell.astro` がビルドで作る。 */
export const VIEWER_SHELL_ASSET_PATH = '/viewer-shell';

/** 閲覧ページのパス。 */
const VIEWER_PATH_PATTERN = /^\/p\/([^/]+)\/?$/;

/** 殻の処理が使う Worker の環境。 */
export interface ViewerShellEnv {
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
 * 閲覧ページの要求を、殻で応答する。
 *
 * 次の場合は `null` を返す。
 * - 経路が無効 (`VIEWER_SHELL` が `1` ではない)、GET 以外、閲覧ページ以外のパス、不正な ID。
 * - 文書のメタデータの取得に失敗した場合 (404 を含む)。従来の SSR が、同じ URL で 404 や 500 の画面を描画する。
 * - 殻の HTML を取得できない場合や、殻の組み立てで例外が出た場合。
 *
 * @param request - 受けた要求。
 * @param env - Worker の環境。
 * @returns 殻の応答。扱わない場合は `null`。
 */
export async function handleViewerShell(
  request: Request,
  env: ViewerShellEnv,
): Promise<Response | null> {
  if (env.VIEWER_SHELL !== '1' || request.method !== 'GET') {
    return null;
  }

  const url = new URL(request.url);
  const id = VIEWER_PATH_PATTERN.exec(url.pathname)?.[1];
  if (!id || !SLUG_PATTERN.test(id)) {
    return null;
  }

  // Astro のミドルウェアを通らないため、`workers.dev` から正規のオリジンへの転送を、ここでも行う。
  const redirect = resolveCanonicalRedirect(
    request.url,
    request.method,
    env.FRONTEND_ORIGIN,
  );
  if (redirect) {
    return createCanonicalRedirectResponse(redirect);
  }

  const locals = { runtime: { env } };
  const apiBaseUrl = resolveServerApiBaseUrl(locals);

  let result;
  try {
    // 認証情報は中継しない。保護の文書は、伏せた応答 (401) から、伏せた OGP を作る。
    result = await fetchDocument(id, apiBaseUrl, getFetcher(locals), {
      allowMasked: true,
      metaOnly: true,
    });
  } catch (error) {
    console.error('殻の経路での文書のメタデータの取得に失敗:', error);
    return null;
  }

  let template: Response;
  try {
    template = await env.ASSETS.fetch(new URL(VIEWER_SHELL_ASSET_PATH, url));
  } catch (error) {
    console.error('殻の HTML の取得に失敗:', error);
    return null;
  }
  if (!template.ok) {
    return null;
  }

  const { document } = result;
  let html: string;
  try {
    // 説明の抽出と先頭画像の検出には、本文の先頭だけを使う。本文の全体は、殻の経路では読まない。
    const ogp = resolveDocumentOgp(
      { ...document, content: document.excerpt ?? document.content },
      { currentUrl: url, assetBaseUrl: apiBaseUrl },
    );
    // 実行時の API の URL がある場合だけ、ビルド時に埋め込んだ接続先を上書きする。
    const runtimeApiUrl = env.PUBLIC_API_URL?.trim().replace(/\/+$/, '');
    html = buildShellHtml(await template.text(), ogp, {
      apiBaseUrl: runtimeApiUrl || undefined,
    });
  } catch (error) {
    console.error('殻の組み立てに失敗:', error);
    return null;
  }

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // 公開の文書は API が決めた期間、保護の文書は保存させない。
      'Cache-Control': result.cacheControl ?? 'no-store',
    },
  });
}
