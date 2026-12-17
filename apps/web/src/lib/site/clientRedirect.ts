import { resolveCanonicalRedirect } from './canonical-redirect.ts';

/**
 * 静的な画面で、`workers.dev` で開かれたときの、正規のオリジンへの転送先を求める。
 *
 * 静的な画面は Worker を通らず、サーバー側の転送 (ミドルウェア) が働かないため、ブラウザが同じ判定を行う。
 * 判定の規則はサーバー側と同じ (`resolveCanonicalRedirect`) で、移行の画面 (`/migrate`) は転送しない。
 * 編集用トークンを載せたフラグメントは、サーバー側の転送と同じく、転送先へ引き継ぐ。
 *
 * @param currentUrl - 開いているアドレスの完全な URL。
 * @param siteOrigin - 正規のオリジン (ビルド時の `FRONTEND_ORIGIN`)。
 * @returns 転送先の URL。転送しない場合は `null`。
 */
export function resolveClientCanonicalRedirect(
  currentUrl: string,
  siteOrigin: string | undefined,
): string | null {
  const redirect = resolveCanonicalRedirect(currentUrl, 'GET', siteOrigin);
  if (!redirect) {
    return null;
  }
  return `${redirect.location}${new URL(currentUrl).hash}`;
}
