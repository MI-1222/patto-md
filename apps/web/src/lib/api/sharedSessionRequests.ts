import type { AuthUser } from '@patto-md/shared';
import { getApiBaseUrl } from './baseUrl';
import { fetchCurrentUser, fetchDocumentOwnership } from './client';

/** 進行中の要求。キーは要求の種類と対象。 */
const pendingRequests = new Map<string, Promise<unknown>>();

/**
 * 同じキーの要求が進行中なら、その結果を共有する。
 *
 * 1 つのページでは、複数の island や部品が、それぞれログイン状態と所有者を確かめる。
 * 同時に同じ要求を重ねないために使う。
 * 結果は、要求が終わった時点で捨てる。失敗した結果も残さないため、次の呼び出しは新しく要求する。
 *
 * @param key - 要求を識別するキー。
 * @param start - 要求を始める関数。
 * @returns 進行中の要求、またはこの呼び出しで始めた要求の結果。
 */
function shareInFlight<T>(key: string, start: () => Promise<T>): Promise<T> {
  const pending = pendingRequests.get(key) as Promise<T> | undefined;
  if (pending) {
    return pending;
  }
  const request = start().finally(() => {
    if (pendingRequests.get(key) === request) {
      pendingRequests.delete(key);
    }
  });
  pendingRequests.set(key, request);
  return request;
}

/**
 * ログイン中のユーザーを取得する。同時に進行中の要求があれば共有する。
 *
 * ブラウザ専用である。サーバーでの描画は、Cookie ごとに結果が変わるため、`fetchCurrentUser` を直接使う。
 *
 * @param apiBaseUrl - 接続先 API のベース URL。接続先が同じ要求だけを共有する。
 * @returns ログイン中のユーザー。未ログインは `null`。
 * @throws {ApiError} `fetchCurrentUser` と同じ。
 */
export function fetchCurrentUserShared(
  apiBaseUrl: string = getApiBaseUrl(),
): Promise<AuthUser | null> {
  return shareInFlight(`current-user:${apiBaseUrl}`, () =>
    fetchCurrentUser(apiBaseUrl),
  );
}

/**
 * ログイン中のアカウントが文書の所有者かを照会する。同時に進行中の同じ文書の要求があれば共有する。
 *
 * @param documentId - 文書の ID。
 * @returns 所有者であれば `true`。
 * @throws {ApiError} `fetchDocumentOwnership` と同じ。
 */
export function fetchDocumentOwnershipShared(
  documentId: string,
): Promise<boolean> {
  return shareInFlight(`ownership:${documentId}`, () =>
    fetchDocumentOwnership(documentId),
  );
}
