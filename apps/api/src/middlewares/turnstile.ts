/** Cloudflare Turnstile によるボット検証の Hono ミドルウェア。検証の本体は `lib/http/turnstile.ts` にある。 */

import { TURNSTILE_TOKEN_HEADER } from '@patto-md/shared/constants/turnstile';
import type { MiddlewareHandler } from 'hono';
import {
  type TurnstileBindings,
  type TurnstileMiddlewareOptions,
  verifyTurnstileToken,
} from '../lib/http/turnstile.ts';

/**
 * Cloudflare Turnstile によるボット防御を行う Hono ミドルウェアを生成する。
 *
 * リクエストヘッダーから Turnstile トークンを抽出し、
 * Cloudflare Siteverify API と照合して正当なアクセスであるかを検証する。
 *
 * @param options - ミドルウェアの挙動オプション。
 * @returns Hono ミドルウェアハンドラー。
 */
export function createTurnstileMiddleware<
  E extends { Bindings: TurnstileBindings } = { Bindings: TurnstileBindings },
>(options: TurnstileMiddlewareOptions = {}): MiddlewareHandler<E> {
  const { required = true } = options;

  return async (c, next) => {
    const token =
      c.req.header(TURNSTILE_TOKEN_HEADER) ||
      c.req.header('cf-turnstile-response');

    if (!token || token.trim().length === 0) {
      if (required) {
        return c.json(
          {
            error: {
              message: 'ボット検証トークンが指定されていません。',
            },
          },
          400,
        );
      }
      return await next();
    }

    const secretKey = c.env.TURNSTILE_SECRET_KEY;
    if (!secretKey) {
      console.error(
        'Turnstile シークレットキー未設定エラー: c.env.TURNSTILE_SECRET_KEY が存在しません。',
      );
      return c.json(
        {
          error: {
            message: 'ボット検証用シークレットキーが設定されていません。',
          },
        },
        500,
      );
    }

    const clientIp =
      c.req.header('cf-connecting-ip') ||
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim();

    const verifyResult = await verifyTurnstileToken({
      secretKey,
      token,
      remoteIp: clientIp,
    });

    if (!verifyResult.success) {
      return c.json(
        {
          error: {
            message: 'ボット検証に失敗しました。',
            details: verifyResult.errorCodes,
          },
        },
        403,
      );
    }

    return await next();
  };
}
