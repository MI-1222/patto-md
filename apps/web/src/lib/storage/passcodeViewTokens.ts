/**
 * パスコード保護の文書とフォルダの、閲覧用署名トークン(`JWT`)の保存と取得。
 *
 * Web と API が別オリジンの構成でも SSR に認可が届くよう、Web 側の `document.cookie` を用いる。
 * 文書の閲覧トークンは、`localStorage` のトークンマップ(`documentTokens.ts`)にも退避する。
 */
import {
  PASSCODE_AUTH_COOKIE_PREFIX,
  SLUG_PATTERN,
  VIEW_TOKEN_EXPIRATION_SECONDS,
} from '@patto-md/shared';
import {
  readSharedTokenMap,
  readTokenMap,
  writeTokenMap,
} from './documentTokens.ts';

/**
 * パスコード照合によって取得した閲覧用署名トークン(`JWT`)を保存する。
 *
 * Cloudflare Pages と Workers の別オリジン構成でも SSR 側のリクエストに `Cookie` が中継されるよう、
 * フロントエンド(Pages)側の `document.cookie` に設定し、同時に `localStorage` にも退避する。
 *
 * @param documentId - 対象のドキュメントID(`slug`)。
 * @param token - パスコード照合APIから発行された閲覧用 `JWT`。
 */
export function savePasscodeViewToken(documentId: string, token: string): void {
  if (
    typeof window === 'undefined' ||
    !documentId ||
    !SLUG_PATTERN.test(documentId) ||
    !token
  ) {
    return;
  }

  const cookieName = `${PASSCODE_AUTH_COOKIE_PREFIX}${documentId}`;
  const isSecure = window.location.protocol === 'https:';
  const cookieParts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${VIEW_TOKEN_EXPIRATION_SECONDS}`,
    'SameSite=Lax',
  ];
  if (isSecure) {
    cookieParts.push('Secure');
  }
  document.cookie = cookieParts.join('; ');

  const map = readTokenMap();
  const existing = map[documentId];

  map[documentId] = {
    editToken: existing?.editToken,
    modifyToken: existing?.modifyToken,
    viewToken: token,
    savedAt: new Date().toISOString(),
  };

  writeTokenMap(map);
}

/** フォルダの ID の形式。`Cookie` 名へ埋め込むため、英数字、ハイフン、アンダースコアに限る。 */
const FOLDER_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

/**
 * パスコード保護のフォルダの閲覧用署名トークン(`JWT`)を、Web 側の `Cookie` に保存する。
 *
 * Web と API が別オリジンの構成では、API が設定する `Cookie` は API のホストにしか付かず、
 * 保護のフォルダにある文書を描画する SSR へ届かない。
 * 文書のパスコードと同じく、Web 側の `document.cookie` に設定して SSR へ中継させる。
 * `Cookie` 名は、API が閲覧認証の確認に使う名前 (`patto_doc_auth_folder_<フォルダ ID>`) と一致させる。
 *
 * @param folderId - パスコードを照合した境界のフォルダの ID。
 * @param token - フォルダのパスコード照合 API が発行した閲覧用 `JWT`。
 */
export function saveFolderPasscodeViewToken(
  folderId: string,
  token: string,
): void {
  if (
    typeof window === 'undefined' ||
    !folderId ||
    !FOLDER_ID_PATTERN.test(folderId) ||
    !token
  ) {
    return;
  }

  const cookieParts = [
    `${PASSCODE_AUTH_COOKIE_PREFIX}folder_${folderId}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${VIEW_TOKEN_EXPIRATION_SECONDS}`,
    'SameSite=Lax',
  ];
  if (window.location.protocol === 'https:') {
    cookieParts.push('Secure');
  }
  document.cookie = cookieParts.join('; ');
}

/**
 * 指定されたドキュメントの閲覧用署名トークン(`JWT`)を取得する。
 *
 * `document.cookie` からの取得を優先し、未検出時は `localStorage` の退避値を取得する。
 *
 * @param documentId - ドキュメントID(`slug`)。
 * @returns 保持されている閲覧トークン文字列。未保持時は `null`。
 */
export function getPasscodeViewToken(documentId: string): string | null {
  if (
    typeof window === 'undefined' ||
    !documentId ||
    !SLUG_PATTERN.test(documentId)
  ) {
    return null;
  }

  const cookiePrefix = `${PASSCODE_AUTH_COOKIE_PREFIX}${documentId}=`;
  const cookies = document.cookie.split(';');
  for (const cookie of cookies) {
    const trimmed = cookie.trim();
    if (trimmed.startsWith(cookiePrefix)) {
      const rawValue = trimmed.slice(cookiePrefix.length);
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }

  return readSharedTokenMap()[documentId]?.viewToken ?? null;
}

/**
 * 保護のフォルダの閲覧用署名トークン(`JWT`)を、Web 側の `document.cookie` から取得する。
 *
 * ブラウザから API を直接呼ぶ画面が、`Authorization` ヘッダーで API へ渡すために使う。
 * Web と API が別オリジンの構成では、この `Cookie` は API へ送られない。
 *
 * @param folderId - パスコードを照合した境界のフォルダの ID。
 * @returns 保持されている閲覧トークン文字列。未保持時は `null`。
 */
export function getFolderPasscodeViewToken(folderId: string): string | null {
  if (
    typeof window === 'undefined' ||
    !folderId ||
    !FOLDER_ID_PATTERN.test(folderId)
  ) {
    return null;
  }

  const cookiePrefix = `${PASSCODE_AUTH_COOKIE_PREFIX}folder_${folderId}=`;
  for (const cookie of document.cookie.split(';')) {
    const trimmed = cookie.trim();
    if (trimmed.startsWith(cookiePrefix)) {
      const rawValue = trimmed.slice(cookiePrefix.length);
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return null;
}

/**
 * 指定されたドキュメントの閲覧用署名トークンを `Cookie` および `localStorage` から削除する。
 *
 * @param documentId - 対象のドキュメントID(`slug`)。
 */
export function removePasscodeViewToken(documentId: string): void {
  if (
    typeof window === 'undefined' ||
    !documentId ||
    !SLUG_PATTERN.test(documentId)
  ) {
    return;
  }

  const cookieName = `${PASSCODE_AUTH_COOKIE_PREFIX}${documentId}`;
  document.cookie = `${cookieName}=; Path=/; Max-Age=0; SameSite=Lax`;

  const map = readTokenMap();
  if (map[documentId]) {
    delete map[documentId].viewToken;
    writeTokenMap(map);
  }
}
