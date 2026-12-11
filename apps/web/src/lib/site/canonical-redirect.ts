/** 転送の対象とするホスト名の接尾辞。 */
const WORKERS_DEV_SUFFIX = '.workers.dev';

/** 正規のオリジンへの転送の内容。 */
export interface CanonicalRedirect {
  /** 転送先の URL (正規のオリジンに、要求のパスとクエリを付けたもの)。 */
  location: string;
  /** 応答の状態。`GET` と `HEAD` は 301、それ以外はメソッドを保つ 308。 */
  status: 301 | 308;
}

/**
 * `workers.dev` で受けた要求を、正規のオリジンへ転送するかを判定する。
 *
 * カスタムドメインへ移した後も、共有済みのリンク (`<web>.<account>.workers.dev/p/...`) を生かすために使う。
 * 転送するのは、要求のホスト名が `.workers.dev` で終わり、正規のオリジンが設定され、
 * そのホストが要求のホストと異なる場合に限る。
 *
 * @param requestUrl - Worker が受けた要求の完全な URL。
 * @param method - 要求のメソッド。
 * @param siteOrigin - 正規のオリジン (環境変数 `FRONTEND_ORIGIN`)。前後の空白と末尾のスラッシュは無視する。
 * @returns 転送する場合は転送の内容。正規のオリジンが `https` のオリジンそのものでない場合や、転送しない場合は `null`。
 */
export function resolveCanonicalRedirect(
  requestUrl: string,
  method: string,
  siteOrigin: string | undefined,
): CanonicalRedirect | null {
  const canonicalOrigin = parseHttpsOrigin(siteOrigin);
  if (!canonicalOrigin) {
    return null;
  }

  let request: URL;
  try {
    request = new URL(requestUrl);
  } catch {
    return null;
  }
  if (
    !request.hostname.endsWith(WORKERS_DEV_SUFFIX) ||
    canonicalOrigin.host === request.host
  ) {
    return null;
  }

  const isSafeMethod = method === 'GET' || method === 'HEAD';
  return {
    location: `${canonicalOrigin.origin}${request.pathname}${request.search}`,
    status: isSafeMethod ? 301 : 308,
  };
}

/**
 * 設定値を `https` のオリジンとして解釈する。
 *
 * API (`apps/api/src/lib/origin.ts` の `resolveFrontendOrigin`) と同じく、前後の空白と末尾のスラッシュを除き、
 * 残りがオリジンそのもの (小文字のホスト、パス・クエリ・既定のポートの明示・ホストの末尾のドットなし) の場合に限って受け付ける。
 * API の CORS は、この値をブラウザの `Origin` と完全一致で比べるため、それ以外の値では API が働かない。
 *
 * @param value - 設定値。
 * @returns 解釈した URL。空、解釈できない値、`https` 以外、オリジンそのものでない値の場合は `null`。
 */
function parseHttpsOrigin(value: string | undefined): URL | null {
  const normalized = value?.trim().replace(/\/+$/, '');
  if (!normalized) {
    return null;
  }
  try {
    const url = new URL(normalized);
    const isOrigin =
      url.protocol === 'https:' &&
      url.origin === normalized &&
      !url.hostname.endsWith('.');
    return isOrigin ? url : null;
  } catch {
    return null;
  }
}
