/**
 * 文書の本文を閲覧できる要求かの判定。
 *
 * 文書の詳細の取得と、リビジョンの取得が、同じ規則で閲覧を許可するための共通処理。
 * 有効期限を過ぎた文書 (猶予の期間内に限る)、パスコード保護のフォルダの継承、
 * 文書自身のパスコード保護の順に確かめる。
 * 応答の組み立てと `Cache-Control` の設定は、呼び出し側が結果に応じて行う。
 */

import {
  verifyTokenHash,
  type DocumentRecord,
  type FolderRecord,
} from '@patto-md/shared';
import type { Context } from 'hono';
import { resolvePatAuth } from '../../middlewares/pat-auth.ts';
import { resolveSessionUser } from '../../middlewares/session.ts';
import type { AppEnv } from '../../types.ts';
import { extractBearerToken } from '../auth/bearer.ts';
import {
  authorizeFolderAdmin,
  hasFolderViewAccess,
} from '../folders/folder-access.ts';
import { findFolderById } from '../folders/read.ts';
import { canAccessExpiredDocument } from './grace-access.ts';
import { isPat } from '../auth/pat.ts';
import {
  extractViewTokenFromCookie,
  resolveViewTokenSecret,
  verifyViewToken,
} from '../auth/view-token.ts';

/** 閲覧の判定に使う、文書の列。 */
export type DocumentViewTarget = Pick<
  DocumentRecord,
  | 'id'
  | 'visibility'
  | 'passcode_hash'
  | 'edit_token_hash'
  | 'modify_token_hash'
  | 'owner_user_id'
  | 'owner_provider'
  | 'folder_id'
  | 'expires_at'
>;

/** 閲覧の判定の結果。 */
export type DocumentViewAccess =
  /** 閲覧を許可する。 */
  | {
      status: 'granted';
      /** 有効期限を過ぎ、猶予の期間内にある。 */
      isExpired: boolean;
      /** 文書が継承する、パスコード保護のフォルダ。継承しない場合は `null`。 */
      protectedFolder: FolderRecord | null;
      /** 要求の `Authorization` から取り出したトークン。無い場合は `null`。 */
      bearerToken: string | null;
    }
  /** 存在を知らせない。猶予の期間の外、権限の無い期限切れの文書、フォルダが無い場合。 */
  | { status: 'not-found' }
  /** D1 の参照に失敗した。 */
  | { status: 'lookup-error' }
  /** パスコード保護のフォルダの認証が要る。 */
  | { status: 'folder-protected'; folder: FolderRecord }
  /** 文書自身のパスコードの認証が要る。 */
  | { status: 'document-protected' };

/**
 * 要求が、文書の本文を閲覧できるかを判定する。
 *
 * 有効期限を過ぎた文書は、猶予の期間内に限り、所有者とフォルダ管理者にだけ許可する。
 * パスコード保護のフォルダに所属する文書は、フォルダの閲覧認証、フォルダ管理者、文書の特権トークン、
 * 文書の所有者のいずれかを要求する。文書自身がパスコード保護の場合は、特権トークン、閲覧認証、
 * 所有者のいずれかを要求する。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 判定する文書。公開中で、猶予の期間も過ぎていないものを渡す。
 * @param now - 有効期限の判定に使う現在日時。
 * @returns 判定の結果。D1 の参照に失敗した場合は `lookup-error`。
 */
export async function resolveDocumentViewAccess(
  c: Context<AppEnv>,
  doc: DocumentViewTarget,
  now: Date,
): Promise<DocumentViewAccess> {
  const bearerToken = extractBearerToken(c.req.header('Authorization'));

  // セッションの利用者は、PAT の解決より前に 1 回だけ引く。
  // PAT の解決 (`resolvePatAuth`) は、結果をセッションの利用者と同じ場所に保存するため、後から引くと、
  // スコープの足りない PAT の利用者がログイン中の所有者として扱われる。
  let sessionUserPromise: ReturnType<typeof resolveSessionUser> | undefined;
  const getSessionUser = () => (sessionUserPromise ??= resolveSessionUser(c));

  // 有効期限を過ぎた文書は、猶予の期間内に限り、所有者とフォルダ管理者にだけ返す。
  // 存在を知らせないよう、ほかの要求には、期限切れや存在しない文書と同じ扱いにする。
  const isExpired =
    doc.expires_at !== null && doc.expires_at <= now.toISOString();
  if (isExpired) {
    let permitted = false;
    try {
      permitted = await canAccessExpiredDocument(
        c,
        {
          ownerUserId: doc.owner_user_id,
          ownerProvider: doc.owner_provider,
          folderId: doc.folder_id ?? null,
        },
        getSessionUser,
      );
    } catch (error) {
      console.error('D1ドキュメント権限確認エラー:', error);
      return { status: 'lookup-error' };
    }
    if (!permitted) {
      return { status: 'not-found' };
    }
  }

  // パスコード保護のフォルダに所属する文書は、フォルダの保護を継承する。
  // 文書自身の保護とは別に、フォルダの閲覧認証かフォルダ管理者の認証も要る。
  // 文書の所有者と、文書の特権トークンの持ち主は、フォルダのパスコードなしで読める。
  let protectedFolder: FolderRecord | null = null;
  if (doc.folder_id) {
    try {
      const folder = await findFolderById(c.env.DB, doc.folder_id);
      if (!folder) {
        return { status: 'not-found' };
      }
      if (folder.effective_visibility === 'protected') {
        protectedFolder = folder;
      }
    } catch (error) {
      console.error('D1フォルダ参照エラー:', error);
      return { status: 'lookup-error' };
    }
  }

  if (protectedFolder) {
    await getSessionUser();
    let isFolderAuthorized =
      (await hasFolderViewAccess(c, protectedFolder)) ||
      (await authorizeFolderAdmin(c, protectedFolder, 'documents:read')).ok;

    if (!isFolderAuthorized && bearerToken) {
      const [isEditMatched, isModifyMatched] = await Promise.all([
        verifyTokenHash(bearerToken, doc.edit_token_hash),
        verifyTokenHash(bearerToken, doc.modify_token_hash),
      ]);
      isFolderAuthorized = isEditMatched || isModifyMatched;
    }

    if (!isFolderAuthorized && doc.owner_user_id && doc.owner_provider) {
      const currentUser = await getSessionUser();
      isFolderAuthorized = Boolean(
        currentUser &&
        currentUser.providerUserId === doc.owner_user_id &&
        currentUser.provider === doc.owner_provider,
      );
    }

    if (!isFolderAuthorized && bearerToken && isPat(bearerToken)) {
      const patUser = await resolvePatAuth(c);
      isFolderAuthorized = Boolean(
        patUser &&
        patUser.scopes.includes('documents:read') &&
        doc.owner_user_id &&
        doc.owner_provider &&
        `${doc.owner_provider}:${doc.owner_user_id}` === patUser.userId,
      );
    }

    if (!isFolderAuthorized) {
      return { status: 'folder-protected', folder: protectedFolder };
    }
  }

  if (doc.visibility === 'protected') {
    let isAuthorized = false;

    if (bearerToken) {
      const [isEditMatched, isModifyMatched] = await Promise.all([
        verifyTokenHash(bearerToken, doc.edit_token_hash),
        verifyTokenHash(bearerToken, doc.modify_token_hash),
      ]);
      if (isEditMatched || isModifyMatched) {
        isAuthorized = true;
      }
    }

    if (!isAuthorized && doc.passcode_hash) {
      const secret = resolveViewTokenSecret(c.env, doc.passcode_hash);
      const cookieHeader = c.req.header('Cookie');
      const cookieToken = extractViewTokenFromCookie(cookieHeader, doc.id);
      if (cookieToken && (await verifyViewToken(cookieToken, doc.id, secret))) {
        isAuthorized = true;
      } else if (
        bearerToken &&
        (await verifyViewToken(bearerToken, doc.id, secret))
      ) {
        isAuthorized = true;
      }
    }

    if (!isAuthorized && doc.owner_user_id && doc.owner_provider) {
      const currentUser = await getSessionUser();
      if (
        currentUser &&
        currentUser.providerUserId === doc.owner_user_id &&
        currentUser.provider === doc.owner_provider
      ) {
        isAuthorized = true;
      }
    }

    if (!isAuthorized && bearerToken && isPat(bearerToken)) {
      const patUser = await resolvePatAuth(c);
      if (
        patUser &&
        patUser.scopes.includes('documents:read') &&
        doc.owner_user_id &&
        doc.owner_provider &&
        `${doc.owner_provider}:${doc.owner_user_id}` === patUser.userId
      ) {
        isAuthorized = true;
      }
    }

    if (!isAuthorized) {
      return { status: 'document-protected' };
    }
  }

  return { status: 'granted', isExpired, protectedFolder, bearerToken };
}
