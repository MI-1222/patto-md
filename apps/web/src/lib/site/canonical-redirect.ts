/** 転送の対象とするホスト名の接尾辞。 */
const WORKERS_DEV_SUFFIX = '.workers.dev';

/**
 * 移行の画面のパス。
 *
 * `workers.dev` のオリジンに保存した情報を正規のオリジンへ移すため、このパスだけは転送しない。
 * 移行の画面は静的な資産として返り、Worker を通らないため、この除外は、静的でない配信に戻した場合の備えである。
 */
export const MIGRATION_PATH = '/migrate';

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
 * そのホストが要求のホストと異なる場合に限る。移行の画面 (`MIGRATION_PATH`) は転送しない。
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
  const canonicalOrigin = resolveWorkersDevCanonicalOrigin(
    requestUrl,
    siteOrigin,
  );
  if (!canonicalOrigin) {
    return null;
  }
  const request = new URL(requestUrl);
  if (
    request.pathname === MIGRATION_PATH ||
    request.pathname === `${MIGRATION_PATH}/`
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
 * `workers.dev` で開いた移行の画面から、情報を送る先の URL を求める。
 *
 * @param requestUrl - 移行の画面の要求の完全な URL。
 * @param siteOrigin - 正規のオリジン (環境変数 `FRONTEND_ORIGIN`)。
 * @returns 正規のオリジンの移行の画面の URL。要求のホストが `workers.dev` でない場合や、
 * 正規のオリジンが無効な場合、要求と同じホストの場合は `null`。
 */
export function resolveMigrationTarget(
  requestUrl: string,
  siteOrigin: string | undefined,
): string | null {
  const canonicalOrigin = resolveWorkersDevCanonicalOrigin(
    requestUrl,
    siteOrigin,
  );
  return canonicalOrigin ? `${canonicalOrigin.origin}${MIGRATION_PATH}` : null;
}

/**
 * 要求のホストが `workers.dev` かを判定する。
 *
 * @param requestUrl - 要求の完全な URL。
 * @returns ホスト名が `.workers.dev` で終わる場合は `true`。解釈できない URL は `false`。
 */
export function isWorkersDevUrl(requestUrl: string): boolean {
  try {
    return new URL(requestUrl).hostname.endsWith(WORKERS_DEV_SUFFIX);
  } catch {
    return false;
  }
}

/**
 * `workers.dev` で受けた要求について、移る先の正規のオリジンを求める。
 *
 * @param requestUrl - 要求の完全な URL。
 * @param siteOrigin - 正規のオリジン (環境変数 `FRONTEND_ORIGIN`)。
 * @returns 正規のオリジン。要求のホストが `workers.dev` でない場合や、正規のオリジンが無効な場合、
 * 要求と同じホストの場合は `null`。
 */
function resolveWorkersDevCanonicalOrigin(
  requestUrl: string,
  siteOrigin: string | undefined,
): URL | null {
  const canonicalOrigin = parseHttpsOrigin(siteOrigin);
  if (!canonicalOrigin) {
    return null;
  }
  if (
    !isWorkersDevUrl(requestUrl) ||
    canonicalOrigin.host === new URL(requestUrl).host
  ) {
    return null;
  }
  return canonicalOrigin;
}

/**
 * 設定値を `https` のオリジンとして解釈する。
 *
 * API (`apps/api/src/lib/http/origin.ts` の `resolveFrontendOrigin`) と同じく、前後の空白と末尾のスラッシュを除く。
 * API は、除いた後の値をそのまま採用して検証しない。ここでは、残りがオリジンそのものの場合に限って受け付ける。
 * 具体的には、小文字のホスト、パス・クエリなし、既定のポートの明示なしの値である。
 * API の CORS は、この値をブラウザの `Origin` と完全一致で比べるため、これらを満たさない値では API が働かない。
 * ホストの末尾のドットは CORS には影響しないが、ドットの有無でオリジンが分かれるのを避けるために落とす。
 * 検証に落ちた値は `null` とし、転送しない。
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

/** 転送の応答をブラウザやキャッシュが保持する秒数。転送先を変えた場合に、1 日で切り替わるようにする。 */
const REDIRECT_MAX_AGE_SECONDS = 86_400;

/**
 * 正規のオリジンへの転送の応答を作る。
 *
 * @param redirect - `resolveCanonicalRedirect` が返した転送の内容。
 * @returns 転送の応答。
 */
export function createCanonicalRedirectResponse(
  redirect: CanonicalRedirect,
): Response {
  return new Response(null, {
    status: redirect.status,
    headers: {
      Location: redirect.location,
      'Cache-Control': `public, max-age=${REDIRECT_MAX_AGE_SECONDS}`,
    },
  });
}
