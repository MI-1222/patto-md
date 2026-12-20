/**
 * レートリミットの Hono ミドルウェア。
 *
 * 判定の本体は `lib/http/rate-limit.ts`、集計単位の IP は `lib/http/client-ip.ts` にある。
 */

import { RATE_LIMIT_EXCEEDED_MESSAGE } from '@patto-md/shared/constants/limits';
import type { Context, Env, MiddlewareHandler } from 'hono';
import { getRateLimitIpKey } from '../lib/http/client-ip.ts';
import {
  checkRateLimit,
  defaultCacheStore,
  type RateLimitResult,
  type RateLimitStore,
} from '../lib/http/rate-limit.ts';

/** レートリミットミドルウェアのオプション設定。 */
export interface RateLimitMiddlewareOptions {
  /** 1ウィンドウあたりの最大許容リクエスト数。 */
  limit: number;
  /** ウィンドウ時間(秒)。既定値は60秒。 */
  windowSeconds?: number;
  /** エンドポイント識別名(キー競合を防ぐためのプレフィックス)。 */
  action: string;
  /** レートリミット状態の保持ストア。未指定時はデフォルトの `defaultCacheStore` を使用。 */
  store?: RateLimitStore;
  /** 現在時刻(ミリ秒)を返却する関数。テスト時の時刻モック用。 */
  now?: () => number;
  /** 制限する単位のキーを返す関数。未指定時は `getRateLimitIpKey` を使用。 */
  keyGenerator?: (c: Context) => string;
  /** `true` を返した要求は数えず、そのまま通す。未指定時はすべて数える。 */
  skip?: (c: Context) => boolean;
}

/**
 * エッジ環境で高速にリクエスト数を制限する Hono ミドルウェアを生成する。
 *
 * CORS プリフライト(`OPTIONS`)リクエストと、`skip` が `true` を返す要求はカウント対象外とする。
 * 制限上限内であれば残枠数ヘッダー(`X-RateLimit-*`, `RateLimit-*`)を付与して後続処理へ進め、
 * 制限超過時は `429 Too Many Requests` レスポンスおよび `Retry-After` ヘッダーを即時返却する。
 * `RateLimit-Reset` はリセットまでの残り秒数、`X-RateLimit-Reset` はリセット時刻(UNIX エポック秒)。
 *
 * @param options - レートリミット設定オプション。
 * @returns Hono ミドルウェアハンドラー。
 */
export function createRateLimitMiddleware<E extends Env = Env>(
  options: RateLimitMiddlewareOptions,
): MiddlewareHandler<E> {
  const {
    limit,
    windowSeconds = 60,
    action,
    store = defaultCacheStore,
    now = Date.now,
    keyGenerator = getRateLimitIpKey,
    skip,
  } = options;

  return async (c, next) => {
    if (c.req.method === 'OPTIONS' || skip?.(c as unknown as Context)) {
      return await next();
    }

    const key = keyGenerator(c as unknown as Context);

    let executionCtx: ExecutionContext | undefined;
    try {
      executionCtx = c.executionCtx as unknown as ExecutionContext;
    } catch {
      // テスト環境など実行コンテキストが存在しない環境では undefined として扱う。
    }

    const result: RateLimitResult = await checkRateLimit({
      action,
      key,
      limit,
      windowSeconds,
      store,
      now,
      executionCtx,
    });

    c.header('X-RateLimit-Limit', String(result.limit));
    c.header('X-RateLimit-Remaining', String(result.remaining));
    c.header('X-RateLimit-Reset', String(result.resetAt));
    c.header('RateLimit-Limit', String(result.limit));
    c.header('RateLimit-Remaining', String(result.remaining));
    c.header('RateLimit-Reset', String(result.resetAfter));

    if (!result.allowed) {
      c.header('Retry-After', String(result.retryAfter));
      return c.json(
        {
          error: {
            message: RATE_LIMIT_EXCEEDED_MESSAGE,
          },
        },
        429,
      );
    }

    return await next();
  };
}
