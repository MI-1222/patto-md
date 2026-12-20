/** リクエストの送信元オリジンを照合する Hono ミドルウェア。 */
import type { MiddlewareHandler } from 'hono';
import { resolveAllowedOrigin } from '../lib/http/cors.ts';
import type { AppEnv } from '../types.ts';

/**
 * 自分のフロントエンドから送られたリクエストに限るガードミドルウェア。
 *
 * Cookie で認証する操作に使う。許可するオリジンは CORS と同じ `resolveAllowedOrigin` で判定し、
 * `Origin` ヘッダーが無いか一致しない場合は `403` を返す。
 * ブラウザ以外のクライアントから呼ぶ経路には使えない。
 *
 * @returns Hono ミドルウェアハンドラー。
 */
export function requireFrontendOrigin(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const origin = c.req.header('Origin');
    if (
      !origin ||
      !resolveAllowedOrigin(origin, c.req.url, c.env.FRONTEND_ORIGIN)
    ) {
      return c.json(
        {
          error: {
            message: '許可されていない送信元からのリクエストです。',
          },
        },
        403,
      );
    }

    return next();
  };
}
