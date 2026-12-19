/** 編集を保護フォルダの中に限る設定で、保護フォルダの外の文書の操作を拒否するミドルウェア。 */

import { EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE } from '@patto-md/shared';
import type { Context, MiddlewareHandler } from 'hono';
import { isEditAllowedInFolder } from '../lib/edit-scope.ts';
import {
  INVALID_SITE_CONFIG_RESPONSE_MESSAGE,
  InvalidSiteConfigError,
} from '../lib/site-config.ts';
import type { AppEnv } from '../types.ts';

/**
 * 文書の作成と編集が、指定のフォルダで許されない場合の応答を返す。
 *
 * 編集をフォルダで制限していなければ、何もせず `null` を返す。
 * 制限している場合は、フォルダを持たない文書と保護フォルダの外を 403 で拒否する。
 * 設定の値が不正な場合は、許可に倒さず 500 を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param folderId - 文書が所属する (所属させる) フォルダの ID。所属しない場合は `null`。
 * @returns 拒否の応答。許される場合は `null`。
 */
export async function respondIfEditNotAllowedInFolder(
  c: Context<AppEnv>,
  folderId: string | null | undefined,
): Promise<Response | null> {
  let isAllowed: boolean;
  try {
    isAllowed = await isEditAllowedInFolder(c.env, folderId);
  } catch (error) {
    if (error instanceof InvalidSiteConfigError) {
      console.error('サイト設定の解決に失敗:', error);
      return c.json(
        { error: { message: INVALID_SITE_CONFIG_RESPONSE_MESSAGE } },
        500,
      );
    }
    console.error('D1フォルダ参照エラー:', error);
    return c.json(
      { error: { message: 'データベースの参照に失敗しました。' } },
      500,
    );
  }
  return isAllowed
    ? null
    : c.json(
        { error: { message: EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE } },
        403,
      );
}

/**
 * 文書の認可 (`createDocumentAuthMiddleware`) の後に置き、文書が保護フォルダの中にあるかを確かめる。
 *
 * 保護フォルダの外の文書は、本文の更新、再公開、整理、削除、同時編集のいずれも 403 で拒否する。
 * 設定の値が不正な場合は、許可に倒さず 500 を返す。編集をフォルダで制限していなければ、何もしない。
 *
 * @returns Hono ミドルウェアハンドラー。
 */
export function createEditScopeMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return next();
    }
    const doc = c.get('authDoc');
    if (!doc) {
      return c.json({ error: { message: '認可の情報がありません。' } }, 500);
    }
    return (await respondIfEditNotAllowedInFolder(c, doc.folder_id)) ?? next();
  };
}
