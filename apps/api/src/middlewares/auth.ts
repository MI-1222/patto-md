/**
 * ケイパビリティトークン、PAT、OAuth セッションによるドキュメント認可処理およびミドルウェア。
 *
 * @module
 */

import type { Context, MiddlewareHandler } from 'hono';
import {
  CAPABILITY_TOKEN_PATTERN,
  SLUG_PATTERN,
  TOKEN_REJECTED_REASON,
  verifyTokenHash,
  type CapabilityTokenType,
} from '@patto-md/shared';
import { extractBearerToken } from '../lib/auth/bearer.ts';
import { authorizeFolderAdmin } from '../lib/folders/folder-access.ts';
import { findFolderById } from '../lib/folders/read.ts';
import { isPat } from '../lib/auth/pat.ts';
import type { AppEnv, AuthenticatedDocument } from '../types.ts';
import {
  resolvePatAuth,
  resolveSessionUser,
} from '../lib/auth/request-user.ts';
import { isOwnedBy } from '../lib/auth/ownership.ts';

/** 認可の段の結果。失敗した場合は、そのまま返せる応答を持つ。 */
type AuthStage<T> = { ok: true; value: T } | { ok: false; response: Response };

/** 認可の失敗の応答を、段の結果として作る。 */
function authFailure(
  c: Context<AppEnv>,
  message: string,
  status: 400 | 401 | 403 | 404 | 500,
  details?: { reason: string },
): { ok: false; response: Response } {
  return {
    ok: false,
    response: c.json(
      { error: { message, ...(details && { details }) } },
      status,
    ),
  };
}

/** 送られたトークンの無効を示す、エラーの詳細。 */
const TOKEN_REJECTED_DETAILS = { reason: TOKEN_REJECTED_REASON } as const;

/** 認可の要求の解析結果。 */
interface DocumentAuthRequest {
  /** `Authorization` から取り出したトークン。無い場合は `null`。 */
  token: string | null;
  /** トークンが PAT の形式か。 */
  isPatToken: boolean;
  /** 対象の文書の識別子。 */
  id: string;
  /** トークンが無い場合のセッションの利用者。トークンがある場合は `null`。 */
  currentUser: Awaited<ReturnType<typeof resolveSessionUser>>;
}

/**
 * 認可の要求から、トークン、文書の識別子、セッションの利用者を取り出す。
 *
 * トークンの形式、識別子の形式、認証情報の有無を、この順に確かめる。
 *
 * @param c - 要求のコンテキスト。
 * @returns 解析結果。形式が不正な場合や認証情報が無い場合は、そのまま返せるエラーの応答。
 */
async function parseDocumentAuthRequest(
  c: Context<AppEnv>,
): Promise<AuthStage<DocumentAuthRequest>> {
  const authHeader = c.req.header('Authorization');
  const token = extractBearerToken(authHeader);

  const isPatToken = token ? isPat(token) : false;
  const isCapabilityToken = token
    ? CAPABILITY_TOKEN_PATTERN.test(token)
    : false;

  if (token && !isPatToken && !isCapabilityToken) {
    return authFailure(
      c,
      '無効な認証トークン形式です。',
      401,
      TOKEN_REJECTED_DETAILS,
    );
  }

  const id = c.req.param('id');
  if (!id || !SLUG_PATTERN.test(id)) {
    return authFailure(c, '無効なドキュメント識別子です。', 400);
  }

  const currentUser = !token ? await resolveSessionUser(c) : null;
  if (!token && !currentUser) {
    return authFailure(
      c,
      '認証トークンが指定されていません。',
      401,
      TOKEN_REJECTED_DETAILS,
    );
  }

  return { ok: true, value: { token, isPatToken, id, currentUser } };
}

/**
 * 認可の対象の文書を D1 から取得する。
 *
 * @param c - 要求のコンテキスト。
 * @param id - 文書の識別子。
 * @returns 文書の行。存在しない場合や論理削除済みの場合は 404、参照に失敗した場合は 500 の応答。
 */
async function loadAuthDocument(
  c: Context<AppEnv>,
  id: string,
): Promise<AuthStage<AuthenticatedDocument>> {
  let doc: AuthenticatedDocument | null = null;
  try {
    doc = await c.env.DB.prepare(
      `SELECT
        id,
        title,
        description,
        content_r2_key,
        status,
        expires_at,
        edit_token_hash,
        modify_token_hash,
        owner_user_id,
        owner_provider,
        visibility,
        passcode_hash,
        folder_id,
        revisions_enabled,
        content_size,
        ogp_image_key,
        ogp_image_size,
        collab_until,
        created_at,
        updated_at
      FROM documents
      WHERE id = ?
      LIMIT 1`,
    )
      .bind(id)
      .first<AuthenticatedDocument>();
  } catch (error) {
    console.error('D1ドキュメント認証クエリエラー:', error);
    return authFailure(c, 'データベースの参照に失敗しました。', 500);
  }

  if (!doc || doc.status === 'deleted') {
    return authFailure(c, 'ドキュメントが見つかりません。', 404);
  }

  return { ok: true, value: doc };
}

/**
 * PAT で認可できるかを確かめる。
 *
 * 操作に応じたスコープを要求する。文書の所有者の PAT なら `edit` として認可し、`patUser` を保存する。
 * 所有者ではない PAT は、フォルダの管理者を認める場合に限り、`patUser` だけ保存して `null` を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 認可の対象の文書。
 * @param requiredRole - 必要な最小権限ロール。
 * @param options - フォルダの管理者を認めるかどうか。
 * @returns 認可したロール。後続の確認へ回す場合は `null`。拒否する場合は、そのまま返せる応答。
 */
async function matchPatToken(
  c: Context<AppEnv>,
  doc: AuthenticatedDocument,
  requiredRole: CapabilityTokenType,
  options: { allowFolderAdmin?: boolean },
): Promise<AuthStage<CapabilityTokenType | null>> {
  const patUser = await resolvePatAuth(c);

  if (!patUser) {
    return authFailure(c, '無効または有効期限切れのPATトークンです。', 401);
  }

  const isDelete = c.req.method === 'DELETE';
  if (requiredRole === 'modify') {
    if (!patUser.scopes.includes('documents:write')) {
      return authFailure(
        c,
        '操作に必要な権限(スコープ: documents:write)がありません。',
        403,
      );
    }
  } else if (requiredRole === 'edit') {
    const neededScope = isDelete ? 'documents:delete' : 'documents:write';
    if (!patUser.scopes.includes(neededScope)) {
      return authFailure(
        c,
        `操作に必要な権限(スコープ: ${neededScope})がありません。`,
        403,
      );
    }
  }

  const docOwnerId =
    doc.owner_provider && doc.owner_user_id
      ? `${doc.owner_provider}:${doc.owner_user_id}`
      : null;

  if (docOwnerId && docOwnerId === patUser.userId) {
    c.set('patUser', patUser);
    return { ok: true, value: 'edit' };
  }
  if (options.allowFolderAdmin && doc.folder_id) {
    // 文書の所有者ではない PAT は、フォルダの管理者かどうかを後で確かめる。
    c.set('patUser', patUser);
    return { ok: true, value: null };
  }
  return authFailure(
    c,
    '操作を行う権限がありません。',
    403,
    TOKEN_REJECTED_DETAILS,
  );
}

/**
 * ケイパビリティトークンで認可できるかを確かめる。
 *
 * 特権トークン (`edit`) は常に認可する。更新トークン (`modify`) は、必要なロールが `modify` の場合に限る。
 *
 * @param token - `Authorization` から取り出したトークン。
 * @param doc - 認可の対象の文書。
 * @param requiredRole - 必要な最小権限ロール。
 * @returns 一致したロール。一致しない場合は `null`。
 */
async function matchCapabilityToken(
  token: string,
  doc: AuthenticatedDocument,
  requiredRole: CapabilityTokenType,
): Promise<CapabilityTokenType | null> {
  const isEditMatched = await verifyTokenHash(token, doc.edit_token_hash);
  if (isEditMatched) {
    return 'edit';
  }
  if (requiredRole === 'modify') {
    const isModifyMatched = await verifyTokenHash(token, doc.modify_token_hash);
    if (isModifyMatched) {
      return 'modify';
    }
  }
  return null;
}

/**
 * ログイン中のセッションが、文書の所有者のものかを確かめる。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 認可の対象の文書。
 * @param currentUser - すでに解決したセッションの利用者。未解決なら `null`。
 * @returns 文書に所有者がいて、プロバイダと利用者 ID の両方が一致する場合は `true`。
 */
async function isDocumentOwnerSession(
  c: Context<AppEnv>,
  doc: AuthenticatedDocument,
  currentUser: DocumentAuthRequest['currentUser'],
): Promise<boolean> {
  if (!doc.owner_user_id || !doc.owner_provider) {
    return false;
  }
  const sessionUser = currentUser ?? (await resolveSessionUser(c));
  return Boolean(sessionUser && isOwnedBy(doc, sessionUser));
}

/**
 * 要求が、文書が所属するフォルダの管理者かを確かめる。
 *
 * @param c - 要求のコンテキスト。
 * @param folderId - 文書が所属するフォルダの ID。
 * @returns 管理者かどうか。参照に失敗した場合は、500 の応答。
 */
async function isFolderAdmin(
  c: Context<AppEnv>,
  folderId: string,
): Promise<AuthStage<boolean>> {
  try {
    const folder = await findFolderById(c.env.DB, folderId);
    if (folder) {
      const scope =
        c.req.method === 'DELETE' ? 'documents:delete' : 'documents:write';
      if ((await authorizeFolderAdmin(c, folder, scope)).ok) {
        return { ok: true, value: true };
      }
    }
  } catch (error) {
    console.error('D1フォルダ認証クエリエラー:', error);
    return authFailure(c, 'データベースの参照に失敗しました。', 500);
  }
  return { ok: true, value: false };
}

/**
 * ドキュメント操作に必要な権限を検証する Hono ミドルウェアを生成する。
 *
 * `Authorization: Bearer <token>` ヘッダー(ケイパビリティトークンまたは PAT)、
 * またはログイン中 OAuth セッションによる所有者照合を行い、D1 データベース内のレコードと照合して認可を判定する。
 *
 * 対象レコードが存在しない場合や論理削除済み(`status = 'deleted'`)の場合は 404、
 * 規約違反通報により凍結済み(`status = 'suspended'`)の場合は 403 を返却して処理を遮断する。
 * ただし、自主取り下げのため、`edit` として認可した `DELETE` は通す。
 *
 * 特権トークン(`edit`)およびドキュメント所有者セッションはすべての操作を認可し、
 * 更新トークン(`modify`)は本文更新権限要求時のみ認可する。
 * トークンが一致した場合はその役割を使い、所有者のセッションがあっても `edit` へ引き上げない。
 * PAT の場合は、トークン所有者とドキュメント所有者の一致に加え、操作に応じたスコープ(`documents:write` または `documents:delete`)を要求し、
 * 認可した場合の役割は `edit` とする。
 * 認可成功時はコンテキスト変数へ `authDoc` と `tokenRole`(PAT 認可時は `patUser` も含む)を格納する。
 *
 * `allowFolderAdmin` を指定した場合は、上の認可に失敗した要求でも、文書が所属するフォルダの管理者、
 * (オーナーのセッション、フォルダの `edit` トークン、オーナーの PAT) であれば、`edit` として認可する。
 * フォルダの管理者に認めるのは、投稿された文書の整理 (移動、タグ、削除) だけである。本文の更新には使わない。
 *
 * ミドルウェアが認可を判定する順序と、拒否する場合のステータスコードを次の図に示す。
 * `OPTIONS` の要求は、判定せずに次の処理へ渡す。
 *
 * ```mermaid
 * flowchart TD
 *   Parse{"トークンの形式、<br>文書の識別子、<br>認証情報の有無"} -->|"不備"| Invalid["401 または 400"]
 *   Parse -->|"問題なし"| Load{"D1 から文書を取得"}
 *   Load -->|"参照に失敗"| ServerError["500"]
 *   Load -->|"無い、または削除済み"| NotFound["404"]
 *   Load -->|"取得に成功"| Kind{"トークンの種類"}
 *   Kind -->|"PAT"| Pat{"PAT の有効性、<br>スコープ、所有者"}
 *   Pat -->|"無効"| Unauthorized["401"]
 *   Pat -->|"スコープ不足"| Forbidden["403"]
 *   Pat -->|"所有者ではなく、フォルダ管理者を<br>認めないか、文書が未所属"| Forbidden
 *   Pat -->|"所有者（edit）"| Matched["ロールが決定"]
 *   Kind -->|"ケイパビリティトークン"| Capability{"edit のハッシュと照合<br>（要求が modify なら modify も照合）"}
 *   Capability -->|"一致"| Matched
 *   Capability -->|"不一致"| Owner{"所有者のセッション"}
 *   Kind -->|"トークンなし"| Owner
 *   Pat -->|"所有者ではないが、<br>フォルダ管理者の確認が残る"| Owner
 *   Owner -->|"はい（edit）"| Matched
 *   Owner -->|"いいえ"| Folder{"allowFolderAdmin の指定があり、<br>所属フォルダの管理者"}
 *   Folder -->|"参照に失敗"| ServerError
 *   Folder -->|"はい（edit）"| Matched
 *   Folder -->|"いいえ"| Deny["401（トークンなし）<br>または 403"]
 *   Matched --> Suspended{"凍結済みの文書で、<br>edit の DELETE 以外"}
 *   Suspended -->|"はい"| Forbidden
 *   Suspended -->|"いいえ"| Next["authDoc と tokenRole を<br>保存して次の処理へ"]
 * ```
 *
 * @param requiredRole - 必要な最小権限ロール(`edit`: 特権操作 / `modify`: 本文更新)。
 * @param options.allowFolderAdmin - `true` の場合、所属するフォルダの管理者も認可する。
 * @returns Hono ミドルウェアハンドラー。
 */
export function createDocumentAuthMiddleware(
  requiredRole: CapabilityTokenType,
  options: { allowFolderAdmin?: boolean } = {},
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return next();
    }

    const parsed = await parseDocumentAuthRequest(c);
    if (!parsed.ok) {
      return parsed.response;
    }
    const { token, isPatToken, id, currentUser } = parsed.value;

    const loaded = await loadAuthDocument(c, id);
    if (!loaded.ok) {
      return loaded.response;
    }
    const doc = loaded.value;

    let matchedRole: CapabilityTokenType | null = null;

    if (token) {
      if (isPatToken) {
        const pat = await matchPatToken(c, doc, requiredRole, options);
        if (!pat.ok) {
          return pat.response;
        }
        matchedRole = pat.value;
      } else {
        matchedRole = await matchCapabilityToken(token, doc, requiredRole);
      }
    }

    if (!matchedRole && (await isDocumentOwnerSession(c, doc, currentUser))) {
      matchedRole = 'edit';
    }

    if (!matchedRole && options.allowFolderAdmin && doc.folder_id) {
      const admin = await isFolderAdmin(c, doc.folder_id);
      if (!admin.ok) {
        return admin.response;
      }
      if (admin.value) {
        matchedRole = 'edit';
      }
    }

    if (!matchedRole) {
      if (!token) {
        return authFailure(
          c,
          '認証トークンが指定されていません。',
          401,
          TOKEN_REJECTED_DETAILS,
        ).response;
      }
      return authFailure(
        c,
        '操作を行う権限がありません。',
        403,
        TOKEN_REJECTED_DETAILS,
      ).response;
    }

    // 凍結ドキュメントに対するアクセス制御。
    // 自主取り下げを可能にするため、特権 edit 保持者による DELETE 操作のみ許可し、PUT や renew 等は 403 で遮断する。
    if (doc.status === 'suspended') {
      const isDelete = c.req.method === 'DELETE';
      if (!isDelete || matchedRole !== 'edit') {
        return authFailure(c, '規約違反の通報により凍結されています。', 403)
          .response;
      }
    }

    c.set('authDoc', doc);
    c.set('tokenRole', matchedRole);

    return next();
  };
}
