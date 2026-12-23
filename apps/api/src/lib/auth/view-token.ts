/**
 * 閲覧認証トークン(`JWT`)の生成、検証、`Cookie` 処理を行うユーティリティ。
 * `JWT` の署名に使う秘密値の解決も持つ。
 *
 * @module
 */

import {
  PASSCODE_AUTH_COOKIE_PREFIX,
  VIEW_TOKEN_EXPIRATION_SECONDS,
} from '@patto-md/shared';
import { sign, verify } from 'hono/jwt';
import type { AppBindings } from '../../types.ts';

/** 閲覧認証 `JWT` のペイロードインターフェース。 */
export interface ViewTokenPayload {
  /** 閲覧認可されたドキュメント識別子(`Slug`)。 */
  docId: string;
  /** トークン有効期限(Unix秒)。 */
  exp: number;
  /** 発行日時(Unix秒)。 */
  iat: number;
  [key: string]: unknown;
}

/**
 * セッションの署名、通報元 IP のハッシュ、閲覧トークンの鍵の導出に使う秘密鍵を解決する。
 *
 * 環境変数 `JWT_SECRET` が設定されていれば、それを返す。
 * 未設定の場合は、`ENVIRONMENT` が `development` に限り、`R2_SECRET_ACCESS_KEY` から作る値か固定の文字列で代用する。
 * 指定漏れや綴り違いの `ENVIRONMENT` は本番と同じ扱いとし、推測できる鍵で署名しない。
 *
 * @param env - Cloudflare Workers 環境バインディング。
 * @returns 署名用秘密鍵文字列。
 * @throws {Error} `development` 以外で `JWT_SECRET` が未設定か空の場合。
 */
export function resolveJwtSecret(env?: Partial<AppBindings>): string {
  if (
    env &&
    'JWT_SECRET' in env &&
    typeof env.JWT_SECRET === 'string' &&
    env.JWT_SECRET.length > 0
  ) {
    return env.JWT_SECRET;
  }
  // 生成された型の `ENVIRONMENT` は本番の値に固定されるため、文字列として比較する。
  if ((env?.ENVIRONMENT as string | undefined) !== 'development') {
    throw new Error('JWT_SECRET が設定されていません。');
  }
  if (
    env?.R2_SECRET_ACCESS_KEY &&
    typeof env.R2_SECRET_ACCESS_KEY === 'string' &&
    env.R2_SECRET_ACCESS_KEY.length > 0
  ) {
    return `patto_jwt_${env.R2_SECRET_ACCESS_KEY}`;
  }
  return 'patto-md-default-view-secret-key-change-in-production';
}

/**
 * 閲覧認証 `JWT` の署名用秘密鍵を、現在のパスコードハッシュから導出する。
 *
 * パスコードの変更や再設定でハッシュが変わると鍵も変わり、発行済みのトークンは検証に失敗する。
 * ハッシュはソルトを含むため、同じパスコードを設定し直した場合も同様である。
 *
 * @param env - Cloudflare Workers 環境バインディング。
 * @param passcodeHash - ドキュメントに保存されている現在のパスコードハッシュ。
 * @returns 閲覧認証 `JWT` 専用の署名用秘密鍵。
 * @throws {Error} `development` 以外で `JWT_SECRET` が未設定か空の場合。
 */
export function resolveViewTokenSecret(
  env: Partial<AppBindings> | undefined,
  passcodeHash: string,
): string {
  return `${resolveJwtSecret(env)}:${passcodeHash}`;
}

/**
 * 特定ドキュメントの閲覧認証 `JWT` および有効期限日時文字列を生成する。
 *
 * @param docId - ドキュメント識別子(`Slug`)。
 * @param secret - 署名用秘密鍵。
 * @param ttlSeconds - 有効期間秒数(デフォルト: 24時間)。
 * @returns 生成されたトークンおよび ISO 8601 形式の有効期限日時。
 */
export async function createViewToken(
  docId: string,
  secret: string,
  ttlSeconds: number = VIEW_TOKEN_EXPIRATION_SECONDS,
): Promise<{ token: string; expiresAt: string }> {
  const nowUnix = Math.floor(Date.now() / 1000);
  const expUnix = nowUnix + ttlSeconds;

  const payload: ViewTokenPayload = {
    docId,
    iat: nowUnix,
    exp: expUnix,
  };

  const token = await sign(payload, secret);
  const expiresAt = new Date(expUnix * 1000).toISOString();

  return {
    token,
    expiresAt,
  };
}

/**
 * 閲覧認証 `JWT` を検証し、対象ドキュメントの有効な閲覧権限であるか判定する。
 *
 * @param token - 検証対象の `JWT` 文字列。
 * @param docId - 照合対象のドキュメント識別子(`Slug`)。
 * @param secret - 署名用秘密鍵。
 * @returns 有効な権限であれば `true`、それ以外は `false`。
 */
export async function verifyViewToken(
  token: string,
  docId: string,
  secret: string,
): Promise<boolean> {
  if (!token || typeof token !== 'string') {
    return false;
  }

  try {
    const verified = (await verify(
      token,
      secret,
      'HS256',
    )) as unknown as ViewTokenPayload;
    if (!verified || typeof verified !== 'object') {
      return false;
    }

    if (verified.docId !== docId) {
      return false;
    }

    const nowUnix = Math.floor(Date.now() / 1000);
    if (typeof verified.exp === 'number' && verified.exp < nowUnix) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * `Cookie` ヘッダー文字列から、指定した名前の値を取り出す。
 *
 * 値はパーセントエンコードを戻して返す。空の値と、戻せない不正な値は `null` とする。
 * 不正な値で例外を投げると、認証の判定が 500 になるため、トークンが無い場合と同じに扱う。
 *
 * @param cookieHeader - `Cookie` ヘッダー文字列。
 * @param cookieName - 取り出す `Cookie` の名前。
 * @returns 取り出した値。存在しない、空、不正な場合は `null`。
 */
function extractCookieValue(
  cookieHeader: string | null | undefined,
  cookieName: string,
): string | null {
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return null;
  }
  for (const cookie of cookieHeader.split(';')) {
    const [rawKey, ...valParts] = cookie.trim().split('=');
    if (rawKey !== cookieName) {
      continue;
    }
    const rawValue = valParts.join('=').trim();
    if (rawValue.length === 0) {
      return null;
    }
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * ドキュメント固有のパスコード認証 `Cookie` 名を取得する。
 *
 * @param docId - ドキュメント識別子(`Slug`)。
 * @returns `Cookie` 名文字列。
 */
export function getPasscodeCookieName(docId: string): string {
  return `${PASSCODE_AUTH_COOKIE_PREFIX}${docId}`;
}

/**
 * `Cookie` ヘッダー文字列から指定したドキュメント用の閲覧トークンを抽出する。
 *
 * @param cookieHeader - `Cookie` ヘッダー文字列。
 * @param docId - ドキュメント識別子(`Slug`)。
 * @returns 抽出された `JWT` 文字列。存在しない、空、不正な場合は `null`。
 */
export function extractViewTokenFromCookie(
  cookieHeader: string | null | undefined,
  docId: string,
): string | null {
  return extractCookieValue(cookieHeader, getPasscodeCookieName(docId));
}

/**
 * パスコード認証成功時の `Set-Cookie` ヘッダー値を構築する。
 *
 * @param docId - ドキュメント識別子(`Slug`)。
 * @param token - 閲覧認証 `JWT`。
 * @param maxAgeSeconds - 有効期間秒数(デフォルト: 24時間)。
 * @returns `Set-Cookie` ヘッダー文字列。
 */
export function buildPasscodeSetCookieHeader(
  docId: string,
  token: string,
  maxAgeSeconds: number = VIEW_TOKEN_EXPIRATION_SECONDS,
): string {
  const cookieName = getPasscodeCookieName(docId);
  return `${cookieName}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Lax`;
}

/**
 * フォルダの閲覧認証 `JWT` に載せる対象の識別子を返す。
 *
 * 文書の識別子と値が重ならないよう、接頭辞を付ける。
 * これにより、文書用の閲覧トークンをフォルダへ、フォルダ用のトークンを文書へ流用できない。
 *
 * @param folderId - フォルダの ID。
 * @returns `JWT` の対象の識別子。
 */
export function getFolderViewSubject(folderId: string): string {
  return `folder:${folderId}`;
}

/**
 * フォルダ固有のパスコード認証 `Cookie` 名を取得する。
 *
 * @param folderId - フォルダの ID。
 * @returns `Cookie` 名文字列。
 */
export function getFolderPasscodeCookieName(folderId: string): string {
  return `${PASSCODE_AUTH_COOKIE_PREFIX}folder_${folderId}`;
}

/**
 * `Cookie` ヘッダー文字列から、指定したフォルダ用の閲覧トークンを抽出する。
 *
 * @param cookieHeader - `Cookie` ヘッダー文字列。
 * @param folderId - フォルダの ID。
 * @returns 抽出された `JWT` 文字列。存在しない、空、不正な場合は `null`。
 */
export function extractFolderViewTokenFromCookie(
  cookieHeader: string | null | undefined,
  folderId: string,
): string | null {
  return extractCookieValue(
    cookieHeader,
    getFolderPasscodeCookieName(folderId),
  );
}

/**
 * フォルダのパスコード認証成功時の `Set-Cookie` ヘッダー値を構築する。
 *
 * @param folderId - フォルダの ID。
 * @param token - 閲覧認証 `JWT`。
 * @param maxAgeSeconds - 有効期間秒数(デフォルト: 24時間)。
 * @returns `Set-Cookie` ヘッダー文字列。
 */
export function buildFolderPasscodeSetCookieHeader(
  folderId: string,
  token: string,
  maxAgeSeconds: number = VIEW_TOKEN_EXPIRATION_SECONDS,
): string {
  return `${getFolderPasscodeCookieName(folderId)}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Lax`;
}
