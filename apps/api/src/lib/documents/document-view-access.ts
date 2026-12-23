/**
 * 文書の本文を閲覧できる要求かの判定。
 *
 * 文書の詳細の取得、リビジョンの取得、同時編集のチケットの発行が、同じ規則で閲覧を許可するための共通処理。
 * 有効期限を過ぎた文書 (猶予の期間内に限る)、パスコード保護のフォルダの継承、
 * 文書自身のパスコード保護の順に確かめる。
 * 応答の組み立てと `Cache-Control` の設定は、呼び出し側が結果に応じて行う。
 *
 * @module
 */

import {
  verifyTokenHash,
  type DocumentRecord,
  type FolderRecord,
} from '@patto-md/shared';
import type { Context } from 'hono';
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
import { resolvePatAuth, resolveSessionUser } from '../auth/request-user.ts';
import { isOwnedBy } from '../auth/ownership.ts';

/** 閲覧の判定に使う、文書の列。 */
export type DocumentViewTarget = {
  /**
   * 文書が所属するフォルダの実効の公開範囲。文書の取得と同じ問い合わせで引いた場合に渡す。
   * フォルダに所属しない文書と、所属するフォルダの行が無い文書は `null`。省略した場合は、フォルダを引いて確かめる。
   */
  folder_visibility?: FolderRecord['effective_visibility'] | null;
} & Pick<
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

/** セッションの利用者を、最初の呼び出しだけで解決して使い回す関数。 */
type SessionUserGetter = () => ReturnType<typeof resolveSessionUser>;

/**
 * 有効期限を過ぎた文書を、要求が閲覧できるかを確かめる。
 *
 * 有効期限を過ぎた文書は、猶予の期間内に限り、所有者とフォルダ管理者にだけ返す。
 * 存在を知らせないよう、ほかの要求には、期限切れや存在しない文書と同じ扱いにする。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 判定する文書。
 * @param getSessionUser - セッションの利用者を解決する関数。
 * @returns 閲覧を拒否する場合はその結果。確認を続ける場合は `null`。
 */
async function rejectUnpermittedExpiredAccess(
  c: Context<AppEnv>,
  doc: DocumentViewTarget,
  getSessionUser: SessionUserGetter,
): Promise<DocumentViewAccess | null> {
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
  return permitted ? null : { status: 'not-found' };
}

/**
 * 文書が継承する、パスコード保護のフォルダを探す。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 判定する文書。
 * @returns 継承するフォルダ。継承しない場合は `null`。フォルダが無い場合と参照に失敗した場合は、その結果。
 */
async function findProtectedFolder(
  c: Context<AppEnv>,
  doc: DocumentViewTarget,
): Promise<
  | { ok: true; folder: FolderRecord | null }
  | { ok: false; access: DocumentViewAccess }
> {
  if (!doc.folder_id) {
    return { ok: true, folder: null };
  }
  // 公開範囲を文書の取得と同時に引いている場合は、保護のフォルダだけを全列で引き直す。
  if (doc.folder_visibility === null) {
    return { ok: false, access: { status: 'not-found' } };
  }
  if (
    doc.folder_visibility !== undefined &&
    doc.folder_visibility !== 'protected'
  ) {
    return { ok: true, folder: null };
  }
  try {
    const folder = await findFolderById(c.env.DB, doc.folder_id);
    if (!folder) {
      return { ok: false, access: { status: 'not-found' } };
    }
    return {
      ok: true,
      folder: folder.effective_visibility === 'protected' ? folder : null,
    };
  } catch (error) {
    console.error('D1フォルダ参照エラー:', error);
    return { ok: false, access: { status: 'lookup-error' } };
  }
}

/**
 * ベアラートークンが、文書の特権トークンか更新トークンに一致するかを確かめる。
 *
 * @param bearerToken - `Authorization` から取り出したトークン。
 * @param doc - 判定する文書。
 * @returns どちらかに一致する場合は `true`。
 */
async function matchesDocumentToken(
  bearerToken: string,
  doc: DocumentViewTarget,
): Promise<boolean> {
  const [isEditMatched, isModifyMatched] = await Promise.all([
    verifyTokenHash(bearerToken, doc.edit_token_hash),
    verifyTokenHash(bearerToken, doc.modify_token_hash),
  ]);
  return isEditMatched || isModifyMatched;
}

/**
 * ログイン中のセッションが、文書の所有者のものかを確かめる。
 *
 * @param doc - 判定する文書。
 * @param getSessionUser - セッションの利用者を解決する関数。所有者のいない文書では呼ばない。
 * @returns 所有者のプロバイダと利用者 ID が両方一致する場合は `true`。
 */
async function isOwnerSession(
  doc: DocumentViewTarget,
  getSessionUser: SessionUserGetter,
): Promise<boolean> {
  if (!doc.owner_user_id || !doc.owner_provider) {
    return false;
  }
  const currentUser = await getSessionUser();
  return Boolean(currentUser && isOwnedBy(doc, currentUser));
}

/**
 * PAT が、文書の所有者のもので、読み取りのスコープを持つかを確かめる。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 判定する文書。
 * @returns 所有者の PAT で `documents:read` を持つ場合は `true`。
 */
async function isOwnerPatWithReadScope(
  c: Context<AppEnv>,
  doc: DocumentViewTarget,
): Promise<boolean> {
  const patUser = await resolvePatAuth(c);
  return Boolean(
    patUser &&
    patUser.scopes.includes('documents:read') &&
    doc.owner_user_id &&
    doc.owner_provider &&
    `${doc.owner_provider}:${doc.owner_user_id}` === patUser.userId,
  );
}

/**
 * 継承したフォルダの保護を、要求が満たすかを確かめる。
 *
 * フォルダの閲覧認証、フォルダ管理者、文書の特権トークンか更新トークン、文書の所有者、
 * 所有者の PAT の順に確かめる。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 判定する文書。
 * @param folder - 文書が継承する、パスコード保護のフォルダ。
 * @param bearerToken - 要求のトークン。無い場合は `null`。
 * @param getSessionUser - セッションの利用者を解決する関数。
 * @returns 満たす場合は `true`。
 */
async function satisfiesFolderProtection(
  c: Context<AppEnv>,
  doc: DocumentViewTarget,
  folder: FolderRecord,
  bearerToken: string | null,
  getSessionUser: SessionUserGetter,
): Promise<boolean> {
  // PAT の解決より前に、セッションの利用者を引いておく。
  await getSessionUser();
  if (
    (await hasFolderViewAccess(c, folder)) ||
    (await authorizeFolderAdmin(c, folder, 'documents:read')).ok
  ) {
    return true;
  }
  if (bearerToken && (await matchesDocumentToken(bearerToken, doc))) {
    return true;
  }
  if (await isOwnerSession(doc, getSessionUser)) {
    return true;
  }
  return Boolean(
    bearerToken &&
    isPat(bearerToken) &&
    (await isOwnerPatWithReadScope(c, doc)),
  );
}

/**
 * 文書自身のパスコード保護を、要求が満たすかを確かめる。
 *
 * 文書の特権トークンか更新トークン、閲覧トークン (Cookie、次にベアラー)、文書の所有者、
 * 所有者の PAT の順に確かめる。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 判定する文書。
 * @param bearerToken - 要求のトークン。無い場合は `null`。
 * @param getSessionUser - セッションの利用者を解決する関数。
 * @returns 満たす場合は `true`。
 */
async function satisfiesDocumentProtection(
  c: Context<AppEnv>,
  doc: DocumentViewTarget,
  bearerToken: string | null,
  getSessionUser: SessionUserGetter,
): Promise<boolean> {
  if (bearerToken && (await matchesDocumentToken(bearerToken, doc))) {
    return true;
  }
  if (doc.passcode_hash) {
    const secret = resolveViewTokenSecret(c.env, doc.passcode_hash);
    const cookieHeader = c.req.header('Cookie');
    const cookieToken = extractViewTokenFromCookie(cookieHeader, doc.id);
    if (cookieToken && (await verifyViewToken(cookieToken, doc.id, secret))) {
      return true;
    }
    if (bearerToken && (await verifyViewToken(bearerToken, doc.id, secret))) {
      return true;
    }
  }
  if (await isOwnerSession(doc, getSessionUser)) {
    return true;
  }
  return Boolean(
    bearerToken &&
    isPat(bearerToken) &&
    (await isOwnerPatWithReadScope(c, doc)),
  );
}

/**
 * 要求が、文書の本文を閲覧できるかを判定する。
 *
 * 有効期限を過ぎた文書は、猶予の期間内に限り、所有者とフォルダ管理者にだけ許可する。
 * パスコード保護のフォルダに所属する文書は、フォルダの閲覧認証、フォルダ管理者、文書の特権トークンか更新トークン、
 * 文書の所有者 (セッション、または `documents:read` を持つ PAT) のいずれかを要求する。
 * 文書自身がパスコード保護の場合は、文書の特権トークンか更新トークン、閲覧認証、
 * 文書の所有者 (セッション、または `documents:read` を持つ PAT) のいずれかを要求する。
 *
 * 有効期限、フォルダの保護、文書の保護を判定する順序と、それぞれで返す `status` を次の図に示す。
 * フォルダと文書の両方が保護されている場合は、両方の条件を満たす必要がある。
 *
 * ```mermaid
 * flowchart TD
 *   Expired{"有効期限を過ぎた"} -->|"はい"| Grace{"猶予の期間内の文書を<br>取得できる要求"}
 *   Grace -->|"確認で例外"| LookupError["lookup-error"]
 *   Grace -->|"いいえ"| NotFound["not-found"]
 *   Grace -->|"はい"| Find{"パスコード保護の<br>フォルダを継承"}
 *   Expired -->|"いいえ"| Find
 *   Find -->|"フォルダが無い"| NotFound
 *   Find -->|"フォルダの取得に失敗"| LookupError
 *   Find -->|"継承する"| FolderAuth{"フォルダの保護を満たす"}
 *   FolderAuth -->|"いいえ"| FolderProtected["folder-protected"]
 *   FolderAuth -->|"はい"| Visibility{"文書の公開範囲が<br>protected"}
 *   Find -->|"継承しない"| Visibility
 *   Visibility -->|"いいえ"| Granted["granted"]
 *   Visibility -->|"はい"| DocumentAuth{"文書の保護を満たす"}
 *   DocumentAuth -->|"いいえ"| DocumentProtected["document-protected"]
 *   DocumentAuth -->|"はい"| Granted
 * ```
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 判定する文書。公開中で、猶予の期間も過ぎていないものを渡す。
 * @param now - 有効期限の判定に使う現在日時。
 * @returns 判定の結果。期限切れの文書の権限の確認と、所属するフォルダの取得で、D1 の参照に失敗した場合は `lookup-error`。
 * @throws {Error} フォルダの閲覧認証の確認で、パスコードの境界のフォルダの取得に失敗した場合。
 * @throws {Error} 保護の確認で、署名用の秘密鍵を解決できない場合 (`resolveJwtSecret`)。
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
  const getSessionUser: SessionUserGetter = () =>
    (sessionUserPromise ??= resolveSessionUser(c));

  const isExpired =
    doc.expires_at !== null && doc.expires_at <= now.toISOString();
  if (isExpired) {
    const rejection = await rejectUnpermittedExpiredAccess(
      c,
      doc,
      getSessionUser,
    );
    if (rejection) {
      return rejection;
    }
  }

  // パスコード保護のフォルダに所属する文書は、フォルダの保護を継承する。
  // 文書自身の保護とは別に、フォルダの閲覧認証かフォルダ管理者の認証も要る。
  // 文書の所有者と、文書の特権トークンか更新トークンの持ち主は、フォルダのパスコードなしで読める。
  const folderLookup = await findProtectedFolder(c, doc);
  if (!folderLookup.ok) {
    return folderLookup.access;
  }
  const protectedFolder = folderLookup.folder;

  if (
    protectedFolder &&
    !(await satisfiesFolderProtection(
      c,
      doc,
      protectedFolder,
      bearerToken,
      getSessionUser,
    ))
  ) {
    return { status: 'folder-protected', folder: protectedFolder };
  }

  if (
    doc.visibility === 'protected' &&
    !(await satisfiesDocumentProtection(c, doc, bearerToken, getSessionUser))
  ) {
    return { status: 'document-protected' };
  }

  return { status: 'granted', isExpired, protectedFolder, bearerToken };
}
