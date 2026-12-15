import { createAssetHeaders, isValidR2Key } from '@patto-md/shared';
import type { APIRoute } from 'astro';
import { getFetcher, resolveServerApiBaseUrl } from '../../../lib/api';

/**
 * 中継が自ら返すエラー応答を作る。
 *
 * @param message - 本文。
 * @param status - HTTP ステータスコード。
 * @returns プレーンテキストの応答。
 */
function createErrorResponse(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/**
 * パスパラメータから、検証済みの R2 オブジェクトキーを取り出す。
 *
 * Astro は `decodeURI` でデコードするため、`#` や `&` などの予約文字は `%XX` のまま残る。
 * API と同じ値になるまでデコードしてから検証する。
 *
 * @param path - Astro のパスパラメータ。
 * @returns 正当なキー。指定が無い、デコードできない、形式が不正の場合は `null`。
 */
function parseAssetKey(path: string | undefined): string | null {
  if (!path) {
    return null;
  }

  try {
    const key = decodeURIComponent(path);
    return isValidR2Key(key) ? key : null;
  } catch {
    return null;
  }
}

/**
 * アセット配信用リバースプロキシエンドポイント。
 *
 * フロントエンドとAPIが別オリジンの環境(ローカル開発など)や相対パスの参照時に、
 * ブラウザからの `/api/assets/...` へのリクエストをバックエンドAPIへ中継する。
 *
 * 通常のHTML配信時は `renderMarkdown` により画像パスがAPIの絶対URLへ置換されるため、
 * ブラウザの画像の表示はAPIへ直接アクセスする。ダウンロードで画像を同梱するときも、APIへ直接要求する。
 * 閲覧トークンやセッションのCookieはAPIのホストにだけ付き、この中継は認証情報を転送しないためである。
 * 認証が要らないアセットだけを扱う。パスコード保護のフォルダのアセットは、ここでは401になる。
 *
 * 中継先がアセット配信の外へ出ないように、キーの形式を検証し、区間ごとにエンコードして連結する。
 * 応答ヘッダーは、API の配信と同じ関数で組み立てる。上流から引き継ぐのは、
 * 型と `ETag` に加えて `Cache-Control` だけである。`Cache-Control` は、API が文書の状態から決めた時間を保つ。
 * エラー応答では、上流の本文と型を引き継がない。
 */
export const GET: APIRoute = async ({ params, locals }) => {
  const assetKey = parseAssetKey(params.path);
  if (!assetKey) {
    return createErrorResponse('無効なアセットパス。', 400);
  }

  /** 解決されたAPIベースURL。 */
  const apiBaseUrl = resolveServerApiBaseUrl(locals);
  /** 解決されたFetcher(Service Binding優先)。 */
  const fetcher = getFetcher(locals);
  /** 区切り以外の記号や制御文字をエンコードしたキー。 */
  const encodedPath = assetKey.split('/').map(encodeURIComponent).join('/');
  /** バックエンドAPIのアセット取得エンドポイントURL。 */
  const targetUrl = `${apiBaseUrl}/api/assets/${encodedPath}`;

  try {
    const apiResponse = await fetcher(targetUrl);

    if (!apiResponse.ok) {
      return createErrorResponse(
        'アセットの取得に失敗しました。',
        apiResponse.status,
      );
    }

    return new Response(apiResponse.body, {
      status: 200,
      headers: createAssetHeaders(
        apiResponse.headers.get('Content-Type'),
        apiResponse.headers.get('ETag'),
        apiResponse.headers.get('Cache-Control') ?? 'no-cache',
      ),
    });
  } catch (error) {
    console.error('アセットプロキシ転送エラー:', error);
    return createErrorResponse('アセットの転送に失敗しました。', 502);
  }
};
