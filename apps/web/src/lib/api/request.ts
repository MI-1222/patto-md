/**
 * API へ JSON の要求を送り、失敗を `ApiError` に変換する共通処理。
 *
 * 要求にはセッションの Cookie を含める (API は別のオリジンにあるため)。
 * 失敗の応答は `{ error: { message, details, code } }` の形で読み、メッセージには API の理由を使う。
 *
 * @module
 */

import { ApiError, parseRetryAfterSeconds } from './errors';

/** 失敗の応答から読み取った内容。 */
export interface ParsedApiError {
  /** 利用者に見せるメッセージ。応答から読めない場合は、呼び出し側が指定した既定の文言。 */
  message: string;
  /** `error.details`。無ければ `undefined`。 */
  details?: unknown;
  /** `error.code` (文字列の場合に限る)。無ければ `undefined`。 */
  code?: string;
  /** 解析した応答の本文の全体。本文が JSON でない場合は `undefined`。 */
  body?: unknown;
}

/** 失敗の応答の本文の、読み取る範囲の形。 */
interface ErrorResponseBody {
  error?: { message?: unknown; details?: unknown; code?: unknown };
}

/**
 * 失敗の応答から、メッセージと詳細を読み取る。
 *
 * 本文を解釈できない場合は、例外にせず既定の文言を返す。
 *
 * @param response - ステータスが成功でない応答。
 * @param fallback - 応答から理由が得られないときのメッセージ。
 * @returns 読み取った内容。
 */
export async function readApiError(
  response: Response,
  fallback: string,
): Promise<ParsedApiError> {
  try {
    const body = (await response.json()) as ErrorResponseBody | null;
    const error = body?.error;
    return {
      message:
        typeof error?.message === 'string' && error.message
          ? error.message
          : fallback,
      details: error?.details,
      code: typeof error?.code === 'string' ? error.code : undefined,
      body,
    };
  } catch {
    return { message: fallback };
  }
}

/** 要求の設定。 */
export interface ApiRequestOptions {
  /** 要求の URL の全体。 */
  url: string;
  /** HTTP メソッド。 */
  method: string;
  /** 追加する要求ヘッダー。本文を送る場合の `Content-Type` は、自動で付ける。 */
  headers?: Record<string, string>;
  /** JSON で送る本文。 */
  body?: unknown;
  /** `fetch` の `cache` の指定。 */
  cache?: RequestCache;
  /** 失敗の理由が得られないときの文言と、接続の失敗の文言に使う操作の名前。 */
  operation: string;
  /** 接続の失敗のメッセージを作る関数。既定は `<操作>APIへの接続に失敗しました: <詳細>`。 */
  connectionFailureMessage?: (detail: string) => string;
  /**
   * 失敗の応答から、既定の `ApiError` の代わりに投げるエラーを決める関数。
   * 既定のエラーのままでよい場合は `null` を返す。
   */
  mapError?: (error: ParsedApiError, response: Response) => ApiError | null;
}

/**
 * API へ要求を送り、成功した応答の本文を返す。
 *
 * @param options - 要求の設定。
 * @returns 解析した応答の本文。
 * @throws {ApiError} 失敗したとき。接続に失敗した場合のステータスは 0。
 */
export async function request<T>(options: ApiRequestOptions): Promise<T> {
  const { url, method, body, cache, operation } = options;

  const headers: Record<string, string> = { ...options.headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const init: RequestInit = { method, credentials: 'include' };
  if (Object.keys(headers).length > 0) {
    init.headers = headers;
  }
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  if (cache !== undefined) {
    init.cache = cache;
  }

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ApiError(
      options.connectionFailureMessage?.(detail) ??
        `${operation}APIへの接続に失敗しました: ${detail}`,
      0,
    );
  }

  if (!response.ok) {
    const parsed = await readApiError(response, `${operation}に失敗しました。`);
    throw (
      options.mapError?.(parsed, response) ??
      new ApiError(parsed.message, response.status, parsed.details, {
        retryAfterSeconds: parseRetryAfterSeconds(
          response.headers.get('Retry-After'),
        ),
      })
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError(
      `${operation}の応答を解釈できませんでした。`,
      response.status,
    );
  }
}
