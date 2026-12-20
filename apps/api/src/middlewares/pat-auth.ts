/** パーソナルアクセストークン(PAT)認可ミドルウェアおよびスコープ検証。 */

import { CAPABILITY_TOKEN_PATTERN, type TokenScope } from '@patto-md/shared';
import type { Context, MiddlewareHandler } from 'hono';
import { extractBearerToken } from '../lib/auth/bearer.ts';
import { isPat } from '../lib/auth/pat.ts';
import { resolvePatAuth } from '../lib/auth/request-user.ts';
import {
  createRateLimitMiddleware,
  type RateLimitMiddlewareOptions,
} from './rate-limit.ts';
import { createTurnstileMiddleware } from './turnstile.ts';
import type { AppEnv } from '../types.ts';

/** PAT認可ミドルウェアのオプション設定。 */
export interface PatAuthMiddlewareOptions {
  /**
   * トークンの提供を必須とするかどうか。
   * 既定値は `true`。`false` の場合、トークンがヘッダーに存在するときのみ検証を行う。
   */
  required?: boolean;

  /** 要求される最小限の認可スコープ。 */
  scope?: TokenScope;
}

/**
 * パーソナルアクセストークン(PAT)による API 認可を行う Hono ミドルウェアを生成する。
 *
 * リクエストヘッダー `Authorization: Bearer pmd_pat_...` を検知・検証し、
 * 正当な PAT であることおよび要求スコープを保有しているかを判定する。
 *
 * @param options - ミドルウェアの挙動オプション。
 * @returns Hono ミドルウェアハンドラー。
 */
export function createPatAuthMiddleware(
  options: PatAuthMiddlewareOptions = {},
): MiddlewareHandler<AppEnv> {
  const { required = true, scope } = options;

  return async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return next();
    }

    const authHeader = c.req.header('Authorization');
    const token = extractBearerToken(authHeader);

    if (!token) {
      if (required) {
        return c.json(
          {
            error: {
              message: 'PATトークンが指定されていません。',
            },
          },
          401,
        );
      }
      return next();
    }

    if (!isPat(token)) {
      return c.json(
        {
          error: {
            message: '無効な認証トークン形式です。',
          },
        },
        401,
      );
    }

    const patUser = await resolvePatAuth(c);
    if (!patUser) {
      return c.json(
        {
          error: {
            message: '無効または有効期限切れのPATトークンです。',
          },
        },
        401,
      );
    }

    if (scope && !patUser.scopes.includes(scope)) {
      return c.json(
        {
          error: {
            message: `操作に必要な権限(スコープ: ${scope})がありません。`,
          },
        },
        403,
      );
    }

    return next();
  };
}

/**
 * 特定の認可スコープを必須とする PAT ガードミドルウェア。
 *
 * @param requiredScope - 要求するスコープ名(`documents:read`, `documents:write`, `documents:delete`)。
 * @returns Hono ミドルウェアハンドラー。
 */
export function requirePatScope(
  requiredScope: TokenScope,
): MiddlewareHandler<AppEnv> {
  return createPatAuthMiddleware({ required: true, scope: requiredScope });
}

/**
 * PAT による認可または Turnstile によるボット検証を行うミドルウェアを生成する。
 *
 * リクエストヘッダー `Authorization` に正当な PAT(要求スコープ保有)が指定されている場合は、
 * CLI 等の外部連携クライアントと判定して Turnstile ボット検証をバイパスする。
 * トークン未指定時と、文書の編集用・更新用のトークン (能力トークン) の指定時は、
 * Web ブラウザからのアクセスとして Turnstile ボット検証を実行する。
 * 能力トークンは、無期限の署名に限り後続の処理が照合し、それ以外では使わない。
 *
 * @param requiredScope - PAT 指定時に要求されるスコープ名(既定値: `documents:write`)。
 * @returns Hono ミドルウェアハンドラー。
 */
export function createOptionalPatOrTurnstileMiddleware(
  requiredScope: TokenScope = 'documents:write',
): MiddlewareHandler<AppEnv> {
  const turnstileMiddleware = createTurnstileMiddleware<AppEnv>();

  return async (c, next) => {
    const authHeader = c.req.header('Authorization');
    const token = extractBearerToken(authHeader);

    if (token && !CAPABILITY_TOKEN_PATTERN.test(token)) {
      if (!isPat(token)) {
        return c.json(
          {
            error: {
              message: '無効な認証トークン形式です。',
            },
          },
          401,
        );
      }

      const patUser = await resolvePatAuth(c);
      if (!patUser) {
        return c.json(
          {
            error: {
              message: '無効または有効期限切れのPATトークンです。',
            },
          },
          401,
        );
      }

      if (!patUser.scopes.includes(requiredScope)) {
        return c.json(
          {
            error: {
              message: `操作に必要な権限(スコープ: ${requiredScope})がありません。`,
            },
          },
          403,
        );
      }

      return next();
    }

    return turnstileMiddleware(c, next);
  };
}

/**
 * PAT の要求に限り、PAT の利用者の単位で回数を制限するミドルウェアを生成する。
 *
 * IP の単位の制限は、複数の IP から送れば回避できる。PAT を発行し直しても回避できないように、
 * トークンではなく利用者の単位で数える。IP の単位の制限と併せて使う。
 * PAT の無い要求と、無効な PAT の要求は数えずに後続へ渡す (無効な PAT は後続が拒否する)。
 *
 * @param options - 制限の設定。キーは PAT の利用者 ID で、`keyGenerator` は指定できない。
 * @returns Hono ミドルウェアハンドラー。
 */
export function createPatUserRateLimitMiddleware(
  options: Omit<RateLimitMiddlewareOptions, 'keyGenerator'>,
): MiddlewareHandler<AppEnv> {
  const limiter = createRateLimitMiddleware<AppEnv>({
    ...options,
    keyGenerator: (c) => (c as Context<AppEnv>).get('patUser')!.userId,
  });

  return async (c, next) => {
    const token = extractBearerToken(c.req.header('Authorization'));
    if (!token || !isPat(token)) {
      return next();
    }
    const patUser = await resolvePatAuth(c);
    if (!patUser) {
      return next();
    }
    return limiter(c, next);
  };
}
