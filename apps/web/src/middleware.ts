import { defineMiddleware } from 'astro:middleware';
import {
  createCanonicalRedirectResponse,
  resolveCanonicalRedirect,
} from './lib/site/canonical-redirect';

/**
 * すべての SSR の要求に先立って動くミドルウェア。
 *
 * `workers.dev` で受けた要求は、環境変数 `FRONTEND_ORIGIN` (正規のオリジン) が設定されていれば、
 * 同じパスとクエリで転送する。未設定なら何もしない。
 * 静的なファイル (`dist` の資産) は Worker を通らずに返るため、転送の対象にならない。
 */
export const onRequest = defineMiddleware((context, next) => {
  const runtimeEnv = (
    context.locals as
      { runtime?: { env?: { FRONTEND_ORIGIN?: string } } } | undefined
  )?.runtime?.env;
  const redirect = resolveCanonicalRedirect(
    context.request.url,
    context.request.method,
    runtimeEnv?.FRONTEND_ORIGIN,
  );
  if (!redirect) {
    return next();
  }
  return createCanonicalRedirectResponse(redirect);
});
