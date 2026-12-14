/**
 * 自分の文書 (`mine`) を読む要求の、利用者の確認。
 *
 * 一覧 (`GET /api/documents`) が使う。同じ認証を使う処理が増えても、応答を揃えられるよう取り出した。
 */

import type { AuthUser } from '@patto-md/shared';
import type { Context } from 'hono';
import { resolvePatAuth } from '../middlewares/pat-auth.ts';
import { resolveSessionUser } from '../middlewares/session.ts';
import type { AppEnv } from '../types.ts';
import { extractBearerToken } from './auth.ts';
import { isPat, parseUserId } from './pat.ts';

/** 利用者の確認の結果。失敗したときは、そのまま返す応答を持つ。 */
export type ListReaderResult =
  { ok: true; user: AuthUser } | { ok: false; response: Response };

/**
 * ログイン中の利用者を、セッションか PAT (`documents:read`) から確かめる。
 *
 * セッションがあればそれを使う。なければ、`Authorization` の PAT を使う。
 * どちらでも確かめられなければ、401 (PAT が無効なら 401、スコープ不足なら 403) の応答を返す。
 * 応答は共有キャッシュに保存させない。
 *
 * @param c - Hono のコンテキスト。
 * @returns 利用者、または返す応答。
 */
export async function resolveListReader(
  c: Context<AppEnv>,
): Promise<ListReaderResult> {
  let user: AuthUser | null = await resolveSessionUser(c);
  if (!user) {
    const bearer = extractBearerToken(c.req.header('Authorization'));
    if (bearer && isPat(bearer)) {
      const patUser = await resolvePatAuth(c);

      if (!patUser) {
        c.header('Cache-Control', 'no-store');
        return {
          ok: false,
          response: c.json(
            { error: { message: '無効または有効期限切れのPATトークンです。' } },
            401,
          ),
        };
      }

      if (!patUser.scopes.includes('documents:read')) {
        c.header('Cache-Control', 'no-store');
        return {
          ok: false,
          response: c.json(
            {
              error: {
                message:
                  '操作に必要な権限(スコープ: documents:read)がありません。',
              },
            },
            403,
          ),
        };
      }

      const parsed = parseUserId(patUser.userId);
      if (parsed) {
        user = {
          provider: parsed.provider,
          providerUserId: parsed.providerUserId,
          username: patUser.name,
          avatarUrl: null,
        };
      }
    }
  }

  if (!user) {
    c.header('Cache-Control', 'no-store');
    return {
      ok: false,
      response: c.json({ error: { message: 'ログインが必要です。' } }, 401),
    };
  }
  return { ok: true, user };
}
