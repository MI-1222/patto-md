/**
 * 有効期限を過ぎ、猶予の期間内にある文書を扱える要求かの判定。
 *
 * 一般の閲覧は有効期限を過ぎた時点で遮断する。猶予の期間内は、文書の所有者 (セッション、
 * `documents:read` を持つ PAT) と、文書が所属するフォルダの管理者 (オーナーのセッション、
 * フォルダの `edit` トークン、オーナーの PAT) に限って、取得を許可する。
 * 文書自身の特権トークンの持ち主は、所有者のいない一時の共有を含むため、許可しない。
 *
 * @module
 */

import type { Context } from 'hono';
import { extractBearerToken } from '../auth/bearer.ts';
import { authorizeFolderAdmin } from '../folders/folder-access.ts';
import { findFolderById } from '../folders/read.ts';
import { isPat } from '../auth/pat.ts';
import type { AppEnv } from '../../types.ts';
import { resolvePatAuth, resolveSessionUser } from '../auth/request-user.ts';

/** 文書の所有者と所属するフォルダ。 */
export interface DocumentOwnership {
  /** 所有者のユーザー識別子。所有者がいない場合は `null`。 */
  ownerUserId: string | null;
  /** 所有者の認証プロバイダ。所有者がいない場合は `null`。 */
  ownerProvider: string | null;
  /** 所属するフォルダの ID。所属しない場合は `null`。 */
  folderId: string | null;
}

/**
 * 要求が、文書の所有者の PAT (`documents:read` を持つもの) によるものかを確かめる。
 *
 * @param c - 要求のコンテキスト。
 * @param owner - 文書の所有者の情報。
 * @returns 所有者の PAT なら `true`。
 */
export async function isDocumentOwnerPat(
  c: Context<AppEnv>,
  owner: Pick<DocumentOwnership, 'ownerUserId' | 'ownerProvider'>,
): Promise<boolean> {
  const bearer = extractBearerToken(c.req.header('Authorization'));
  if (!bearer || !isPat(bearer) || !owner.ownerUserId || !owner.ownerProvider) {
    return false;
  }
  const patUser = await resolvePatAuth(c);
  return Boolean(
    patUser &&
    patUser.scopes.includes('documents:read') &&
    patUser.userId === `${owner.ownerProvider}:${owner.ownerUserId}`,
  );
}

/**
 * 猶予の期間内の文書を、要求が取得してよいかを確かめる。
 *
 * この関数は、要求の送り主だけを確かめる。文書が猶予の期間内にあるかは、呼び出し側が確かめる。
 * 有効期限の状態は、`@patto-md/shared` の `resolveExpiryState` を参照。
 *
 * セッションの利用者は、PAT の解決より前に引く (PAT の解決が同じ場所に結果を保存し、
 * スコープの足りない PAT がログイン中の所有者として扱われるのを避けるため)。
 *
 * @param c - 要求のコンテキスト。
 * @param ownership - 文書の所有者と所属するフォルダ。
 * @param getSessionUser - セッションの利用者を引く関数。呼び出し側で結果を使い回せるよう、関数で受け取る。
 * @returns 取得してよい場合は `true`。
 */
export async function canAccessExpiredDocument(
  c: Context<AppEnv>,
  ownership: DocumentOwnership,
  getSessionUser: () => ReturnType<typeof resolveSessionUser> = () =>
    resolveSessionUser(c),
): Promise<boolean> {
  const sessionUser = await getSessionUser();
  if (
    sessionUser &&
    ownership.ownerUserId === sessionUser.providerUserId &&
    ownership.ownerProvider === sessionUser.provider
  ) {
    return true;
  }
  if (await isDocumentOwnerPat(c, ownership)) {
    return true;
  }
  if (ownership.folderId) {
    const folder = await findFolderById(c.env.DB, ownership.folderId);
    if (
      folder &&
      (await authorizeFolderAdmin(c, folder, 'documents:read')).ok
    ) {
      return true;
    }
  }
  return false;
}
