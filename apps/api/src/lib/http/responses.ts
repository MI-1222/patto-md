/**
 * JSON のエラー応答と、リクエストボディの読み取りの共通処理。
 *
 * 応答の形は `{ error: { message, details? } }` に統一する。
 * 文言と状態コードは、呼び出し側の既存の応答と同じ値を保つ。
 *
 * @module
 */

import { z } from '@patto-md/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../../types.ts';

/** リクエストボディが JSON として読めない場合の文言。 */
export const INVALID_JSON_MESSAGE = '不正なJSON形式のリクエスト。';

/** D1 の参照に失敗した場合の文言。 */
export const DATABASE_LOOKUP_FAILED_MESSAGE =
  'データベースの参照に失敗しました。';

/** JSON のエラー応答の本文を組み立てる。 */
export function errorBody(message: string) {
  return { error: { message } };
}

/**
 * D1 の参照に失敗した場合の 500 応答を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param message - 応答の文言。省略時は参照の失敗を表す既定の文言。
 */
export function respondDatabaseError(
  c: Context<AppEnv>,
  message: string = DATABASE_LOOKUP_FAILED_MESSAGE,
): Response {
  return c.json(errorBody(message), 500);
}

/** `parseJsonBody` の結果。失敗時は、そのまま返せる 400 の応答を持つ。 */
export type JsonBodyResult<T> =
  { ok: true; data: T } | { ok: false; response: Response };

/**
 * リクエストボディを JSON として読み、スキーマで検証する。
 *
 * JSON として読めない場合は 400 で `INVALID_JSON_MESSAGE` を返す。
 * 検証に失敗した場合は、400 で `validationMessage` と、`z.flattenError` の `details` を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param schema - 検証に使う zod のスキーマ。
 * @param validationMessage - 検証に失敗した場合の文言。
 * @returns 検証済みの値。失敗した場合は、そのまま返せる応答。
 */
export async function parseJsonBody<Schema extends z.ZodType>(
  c: Context<AppEnv>,
  schema: Schema,
  validationMessage: string,
): Promise<JsonBodyResult<z.output<Schema>>> {
  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return {
      ok: false,
      response: c.json(errorBody(INVALID_JSON_MESSAGE), 400),
    };
  }

  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json(
        {
          error: {
            message: validationMessage,
            details: z.flattenError(parsed.error),
          },
        },
        400,
      ),
    };
  }
  return { ok: true, data: parsed.data };
}
