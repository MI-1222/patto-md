/**
 * 自分の文書 (`mine`) を読む要求の、利用者の確認。
 *
 * 一覧 (`GET /api/documents`) が使う。同じ認証を使う処理が増えても、応答を揃えられるよう取り出した。
 */

import type { AuthUser, FolderRecord } from '@patto-md/shared';
import type { Context } from 'hono';
import { resolvePatAuth } from '../../middlewares/pat-auth.ts';
import { resolveSessionUser } from '../../middlewares/session.ts';
import type { AppEnv } from '../../types.ts';
import { extractBearerToken } from '../auth/bearer.ts';
import {
  authorizeFolderAdmin,
  hasFolderViewAccess,
} from '../folders/folder-access.ts';
import { findFolderBySlug } from '../folders/read.ts';
import { isPat, parseUserId } from '../auth/pat.ts';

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

/** フォルダの解決の結果。失敗したときは、そのまま返す応答を持つ。 */
export type ListFolderResult =
  | {
      ok: true;
      /** 解決したフォルダ。存在しなければ `null`。 */
      folder: FolderRecord | null;
      /** 要求がフォルダの管理者によるものか。`mine` を指定した要求では確かめず、常に `false`。 */
      isFolderAdmin: boolean;
      /** 要求がフォルダの所有者 (セッションまたは PAT) によるものか。管理用トークンだけの要求は `false`。 */
      isFolderOwner: boolean;
      /** 要求が、フォルダを保護する境界のパスコードの閲覧認証を持つか。 */
      hasViewAccess: boolean;
    }
  | { ok: false; response: Response };

/**
 * 一覧の絞り込みに指定されたフォルダ (slug または別名) を解決し、読む権限を確かめる。
 *
 * - 存在しないフォルダは、エラーにせず `folder: null` を返す (呼び出し側が空の結果を返す)
 * - `mine` を指定した要求は、自分の文書だけを読むため、フォルダの権限を確かめない
 * - パスコード保護のフォルダは、フォルダの管理者かフォルダの閲覧認証が無ければ 401 の応答を返す。
 *   応答には、パスコードの入力画面へ誘導するためのフォルダの要約を含める
 *
 * @param c - Hono のコンテキスト。
 * @param slug - フォルダの slug または別名。
 * @param isMine - `mine` を指定した要求か。
 * @returns 解決したフォルダと、管理者、所有者、閲覧認証の判定、または返す応答。
 */
export async function resolveListFolder(
  c: Context<AppEnv>,
  slug: string,
  isMine: boolean,
): Promise<ListFolderResult> {
  const lookup = await findFolderBySlug(c.env.DB, slug);
  const folder = lookup?.folder ?? null;
  let isFolderAdmin = false;
  let isFolderOwner = false;
  let hasViewAccess = false;
  if (folder && !isMine) {
    const admin = await authorizeFolderAdmin(c, folder, 'documents:read');
    isFolderAdmin = admin.ok;
    isFolderOwner = admin.ok && admin.via === 'owner';
    hasViewAccess =
      folder.effective_visibility === 'protected' &&
      (await hasFolderViewAccess(c, folder));
    if (
      folder.effective_visibility === 'protected' &&
      !isFolderAdmin &&
      !hasViewAccess
    ) {
      c.header('Cache-Control', 'private, no-cache, no-store');
      return {
        ok: false,
        response: c.json(
          {
            error: {
              message:
                'このフォルダはパスコードで保護されています。パスコードの照合が必要です。',
            },
            folder: { id: folder.id, slug: folder.slug, title: folder.title },
          },
          401,
        ),
      };
    }
  }
  return { ok: true, folder, isFolderAdmin, isFolderOwner, hasViewAccess };
}
