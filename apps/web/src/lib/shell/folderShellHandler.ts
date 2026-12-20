/**
 * フォルダのページ (`/f/<slug>`) の殻を返す Worker の処理。
 *
 * Astro の SSR を通さず、API で取ったフォルダの名前と説明、ビルドで作った静的な殻の HTML だけで応答する。
 * Free プランの CPU 時間の上限 (1 リクエスト 10ms) に収めるための経路である。
 * 閲覧ページの殻 (`viewerShellHandler.ts`) と同じ環境変数 `VIEWER_SHELL` で有効にする。
 * 殻で扱えない場合は `null` を返し、呼び出し側が従来の SSR の処理へ渡す。
 */

import {
  ApiError,
  fetchFolder,
  getFetcher,
  ProtectedFolderError,
  resolveServerApiBaseUrl,
} from '../api/client';
import {
  createCanonicalRedirectResponse,
  resolveCanonicalRedirect,
} from '../site/canonical-redirect';
import { buildShellHtml } from './shellTemplate';
import type { ViewerShellEnv } from './viewerShellHandler';
import {
  buildFolderPath,
  parseFolderSlugFromPath,
} from '../folders/folderView';

/** 殻の HTML の、資産としてのパス。`src/pages/folder-shell.astro` がビルドで作る。 */
export const FOLDER_SHELL_ASSET_PATH = '/folder-shell';

/** 存在しないフォルダに返す、静的な 404 のページの、資産としてのパス。 */
const NOT_FOUND_ASSET_PATH = '/404';

/** 別名からの転送をブラウザとキャッシュが保持する秒数。 */
const ALIAS_REDIRECT_MAX_AGE_SECONDS = 300;

/** フォルダに説明が無いときの、メタディスクリプション。 */
const DEFAULT_DESCRIPTION =
  'patto-mdのフォルダです。Markdown文書を階層で整理して公開します。';

/** 題名が分からないときの、ページタイトル。 */
const DEFAULT_TITLE = 'フォルダ - patto-md';

/** OGP の既定の画像のパス。 */
const DEFAULT_IMAGE_PATH = '/ogp.jpeg';

/**
 * フォルダのページの要求を、殻で応答する。
 *
 * 次の場合は `null` を返す。
 * - 経路が無効 (`VIEWER_SHELL` が `1` ではない)、GET 以外、フォルダのページ以外のパス、不正な slug。
 * - フォルダの取得が、存在しない以外の理由で失敗した場合。従来の SSR が、同じ URL で 500 の画面を描画する。
 * - 殻の HTML を取得できない場合や、殻の組み立てで例外が出た場合。
 *
 * 存在しないフォルダは、静的な 404 のページを、状態 404 で返す。
 * 別名で開かれたときは、保護のフォルダを含め、検索条件を保って、正規の slug へ恒久的に転送する。
 * 受けた要求の認証情報は API へ中継しない。保護のフォルダは、名前だけの応答から、伏せた殻を作る。
 *
 * @param request - 受けた要求。
 * @param env - Worker の環境。
 * @returns 殻の応答。扱わない場合は `null`。
 */
export async function handleFolderShell(
  request: Request,
  env: ViewerShellEnv,
): Promise<Response | null> {
  if (env.VIEWER_SHELL !== '1' || request.method !== 'GET') {
    return null;
  }

  const url = new URL(request.url);
  const slug = parseFolderSlugFromPath(url.pathname);
  if (!slug) {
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

  let canonicalSlug = slug;
  let title: string | undefined;
  let description = DEFAULT_DESCRIPTION;
  let noindex = true;
  let cacheControl: string | null = 'private, no-store';
  try {
    const result = await fetchFolder({
      slug,
      baseUrl: apiBaseUrl,
      customFetch: getFetcher(locals),
    });
    canonicalSlug = result.data.slug;
    title = result.data.title;
    description = result.data.description ?? DEFAULT_DESCRIPTION;
    noindex = result.data.effectiveVisibility !== 'public';
    cacheControl = result.cacheControl;
  } catch (error) {
    if (error instanceof ProtectedFolderError) {
      // 名前と正規の slug だけが返る。別名で開かれたときの転送にも使う。
      canonicalSlug = error.folder.slug;
      title = error.folder.title;
    } else if (error instanceof ApiError && error.status === 404) {
      return createNotFoundResponse(env, url);
    } else {
      console.error('殻の経路でのフォルダの取得に失敗:', error);
      return null;
    }
  }

  // 別名で開かれたときは、正規の slug の URL へ転送する。
  // 別名と正規の slug は利用者が付け替えられるため、転送の保持は短くする (行き来する転送の循環を防ぐ)。
  if (canonicalSlug !== slug) {
    return new Response(null, {
      status: 301,
      headers: {
        Location: `${buildFolderPath(canonicalSlug)}${url.search}`,
        'Cache-Control': `public, max-age=${ALIAS_REDIRECT_MAX_AGE_SECONDS}`,
      },
    });
  }

  let template: Response;
  try {
    template = await env.ASSETS.fetch(new URL(FOLDER_SHELL_ASSET_PATH, url));
  } catch (error) {
    console.error('フォルダの殻の HTML の取得に失敗:', error);
    return null;
  }
  if (!template.ok) {
    return null;
  }

  let html: string;
  try {
    // 実行時の API の URL がある場合だけ、ビルド時に埋め込んだ接続先を上書きする。
    const runtimeApiUrl = env.PUBLIC_API_URL?.trim().replace(/\/+$/, '');
    html = buildShellHtml(
      await template.text(),
      {
        title: title ? `${title} - patto-md` : DEFAULT_TITLE,
        description,
        imageUrl: new URL(DEFAULT_IMAGE_PATH, url).href,
        cardType: 'summary_large_image',
        noindex,
        canonicalUrl: new URL(buildFolderPath(canonicalSlug), url).href,
        ogType: 'website',
      },
      { apiBaseUrl: runtimeApiUrl || undefined },
    );
  } catch (error) {
    console.error('フォルダの殻の組み立てに失敗:', error);
    return null;
  }

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // 全体公開などは API が決めた期間、保護のフォルダは保存させない。
      'Cache-Control': cacheControl ?? 'no-store',
    },
  });
}

/**
 * 存在しないフォルダへの、静的な 404 のページの応答を作る。
 *
 * @param env - Worker の環境。
 * @param url - 受けた要求の URL。
 * @returns 状態 404 の応答。ページを取得できない場合は `null` (従来の SSR が 404 を描画する)。
 */
async function createNotFoundResponse(
  env: ViewerShellEnv,
  url: URL,
): Promise<Response | null> {
  try {
    const page = await env.ASSETS.fetch(new URL(NOT_FOUND_ASSET_PATH, url));
    if (!page.ok) {
      return null;
    }
    return new Response(page.body, {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('静的な 404 のページの取得に失敗:', error);
    return null;
  }
}
