/**
 * ログイン中ユーザーのプロフィール (同時編集で他の参加者に見せる表示名) の API クライアント。
 *
 * 失敗は `ApiError` で返す。接続に失敗した場合のステータスは 0、応答の形が想定と違う場合は 502 とする。
 */

import type { UserProfileResponse } from '@patto-md/shared';
import { ApiError, getApiBaseUrl } from './client';

/**
 * プロフィールの API へ要求を送り、応答の表示名を取り出す。
 *
 * @param method - HTTP メソッド。
 * @param body - 送る本文。`GET` では省略する。
 * @param baseUrl - 接続先 API のベース URL。
 * @param operation - 失敗の文言に使う操作の名前。
 * @returns 応答の表示名。未設定は `null`。
 * @throws {ApiError} 失敗したとき。
 */
async function requestProfile(
  method: 'GET' | 'PUT',
  body: unknown,
  baseUrl: string,
  operation: string,
): Promise<UserProfileResponse> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/user/profile`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'include',
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(`${operation}APIへの接続に失敗しました: ${detail}`, 0);
  }

  if (!response.ok) {
    let message = `${operation}に失敗しました。`;
    try {
      const errorJson = (await response.json()) as {
        error?: { message?: string };
      };
      if (errorJson.error?.message) {
        message = errorJson.error.message;
      }
    } catch {
      /* 本文を解釈できないときは、既定の文言を使う。 */
    }
    throw new ApiError(message, response.status);
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new ApiError(
      `${operation}の応答を解釈できませんでした。`,
      response.status,
    );
  }
  const displayName = (json as { displayName?: unknown } | null)?.displayName;
  if (displayName !== null && typeof displayName !== 'string') {
    throw new ApiError(`${operation}の応答の形式が不正です。`, 502);
  }
  return { displayName };
}

/**
 * 自分の表示名を取得する。
 *
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 設定済みの表示名。未設定は `displayName` が `null`。
 * @throws {ApiError} 取得に失敗したとき。未ログインの場合は 401。
 */
export function fetchUserProfile(
  baseUrl: string = getApiBaseUrl(),
): Promise<UserProfileResponse> {
  return requestProfile('GET', undefined, baseUrl, '表示名の取得');
}

/**
 * 自分の表示名を保存する。
 *
 * @param displayName - 保存する表示名。`null` は設定を消して未設定に戻す。
 * @param baseUrl - 接続先 API のベース URL。
 * @returns 保存された表示名 (サーバーで空白などを整えた値)。
 * @throws {ApiError} 保存に失敗したとき。入力が不正な場合は 400、回数の上限は 429。
 */
export function updateUserProfile(
  displayName: string | null,
  baseUrl: string = getApiBaseUrl(),
): Promise<UserProfileResponse> {
  return requestProfile('PUT', { displayName }, baseUrl, '表示名の保存');
}
