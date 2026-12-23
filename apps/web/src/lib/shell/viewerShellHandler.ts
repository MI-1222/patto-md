/**
 * 閲覧ページ (`/p/<id>`) の殻を返す Worker の処理。
 *
 * Astro の SSR を通さず、API のメタデータと、ビルドで作った静的な殻の HTML だけで応答する。
 * Free プランの CPU 時間の上限 (1 リクエスト 10ms) に収めるための経路である。
 * 殻で扱えない場合は `null` を返し、呼び出し側が従来の SSR の処理へ渡す。
 *
 * @module
 */

import { SLUG_PATTERN } from '@patto-md/shared';
import { fetchDocument } from '../api/client';
import { resolveDocumentOgp } from '../ogp';
import {
  createShellHtmlResponse,
  fetchShellTemplate,
  isShellRequest,
  resolveRuntimeApiUrl,
  resolveShellApi,
  resolveShellRedirect,
  type ShellEnv,
} from './shellCommon';
import { buildShellHtml } from './shellTemplate';

/** 殻の HTML の、資産としてのパス。`src/pages/viewer-shell.astro` がビルドで作る。 */
export const VIEWER_SHELL_ASSET_PATH = '/viewer-shell';

/** 閲覧ページのパス。 */
const VIEWER_PATH_PATTERN = /^\/p\/([^/]+)\/?$/;

/** 殻の処理が使う Worker の環境。閲覧ページとフォルダのページで共通である。 */
export type ViewerShellEnv = ShellEnv;

/**
 * 閲覧ページの要求を、殻で応答する。
 *
 * 次の場合は `null` を返す。
 * - 経路が無効 (`VIEWER_SHELL` が `1` ではない)、GET 以外、閲覧ページ以外のパス、不正な ID。
 * - 文書のメタデータの取得に失敗した場合 (404 を含む)。従来の SSR が、同じ URL で 404 や 500 の画面を描画する。
 * - 殻の HTML を取得できない場合や、殻の組み立てで例外が出た場合。
 *
 * `workers.dev` で受けた閲覧ページの要求は、正規のオリジンが設定されていれば、API を呼ばずに転送の応答を返す。
 *
 * @param request - 受けた要求。
 * @param env - Worker の環境。
 * @returns 応答 (正規のオリジンへの転送を含む)。扱わない場合は `null`。
 */
export async function handleViewerShell(
  request: Request,
  env: ViewerShellEnv,
): Promise<Response | null> {
  if (!isShellRequest(request, env)) {
    return null;
  }

  const url = new URL(request.url);
  const id = VIEWER_PATH_PATTERN.exec(url.pathname)?.[1];
  if (!id || !SLUG_PATTERN.test(id)) {
    return null;
  }

  const redirect = resolveShellRedirect(request, env);
  if (redirect) {
    return redirect;
  }

  const { apiBaseUrl, fetcher } = resolveShellApi(env);

  let result;
  try {
    // 認証情報は中継しない。保護の文書は、伏せた応答 (401) から、伏せた OGP を作る。
    result = await fetchDocument(id, apiBaseUrl, fetcher, {
      allowMasked: true,
      metaOnly: true,
    });
  } catch (error) {
    console.error('殻の経路での文書のメタデータの取得に失敗:', error);
    return null;
  }

  const template = await fetchShellTemplate(
    env,
    url,
    VIEWER_SHELL_ASSET_PATH,
    '殻の HTML の取得に失敗:',
  );
  if (!template) {
    return null;
  }

  const { document } = result;
  let html: string;
  try {
    // 説明の抽出には、本文の先頭だけを使う。本文の全体は、静的な HTML を返す経路では読まない。
    const ogp = resolveDocumentOgp(
      { ...document, content: document.excerpt ?? document.content },
      { currentUrl: url, assetBaseUrl: apiBaseUrl },
    );
    html = buildShellHtml(await template.text(), ogp, {
      apiBaseUrl: resolveRuntimeApiUrl(env),
    });
  } catch (error) {
    console.error('殻の組み立てに失敗:', error);
    return null;
  }

  // 公開の文書は API が決めた期間、保護の文書は保存させない。
  return createShellHtmlResponse(html, result.cacheControl);
}
