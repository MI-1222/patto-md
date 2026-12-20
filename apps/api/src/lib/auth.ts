/** ケイパビリティトークンおよびOAuthセッションによるドキュメント認可処理およびミドルウェア。 */

import type { MiddlewareHandler } from 'hono';
import {
  CAPABILITY_TOKEN_PATTERN,
  SLUG_PATTERN,
  verifyTokenHash,
  type CapabilityTokenType,
} from '@patto-md/shared';
import { extractBearerToken } from './bearer.ts';
import { authorizeFolderAdmin } from './folders/folder-access.ts';
import { findFolderById } from './folders/folder-store.ts';
import { isPat } from './pat.ts';
import { resolvePatAuth } from '../middlewares/pat-auth.ts';
import { resolveSessionUser } from '../middlewares/session.ts';
import type { AppEnv, AuthenticatedDocument } from '../types.ts';

/**
 * ドキュメント操作に必要な権限を検証する Hono ミドルウェアを生成する。
 *
 * `Authorization: Bearer <token>` ヘッダー(ケイパビリティトークンまたは PAT)、
 * またはログイン中 OAuth セッションによる所有者照合を行い、D1 データベース内のレコードと照合して認可を判定する。
 *
 * 対象レコードが存在しない場合や論理削除済み(`status = 'deleted'`)の場合は 404、
 * 規約違反通報により凍結済み(`status = 'suspended'`)の場合は 403 を返却して処理を遮断する。
 *
 * 特権トークン(`edit`)およびドキュメント所有者セッションはすべての操作を認可し、
 * 更新トークン(`modify`)は本文更新権限要求時のみ認可する。
 * トークンが一致した場合はその役割を使い、所有者のセッションがあっても `edit` へ引き上げない。
 * PAT の場合は、トークン所有者とドキュメント所有者の一致に加え、操作に応じたスコープ(`documents:write` または `documents:delete`)を要求し、
 * 認可した場合の役割は `edit` とする。
 * 認可成功時はコンテキスト変数へ `authDoc` と `tokenRole`(PAT 認可時は `patUser` も含む)を格納する。
 *
 * `allowFolderAdmin` を指定した場合は、上の認可に失敗した要求でも、文書が所属するフォルダの管理者
 * (オーナーのセッション、フォルダの `edit` トークン、オーナーの PAT) であれば、`edit` として認可する。
 * フォルダの管理者に認めるのは、投稿された文書の整理 (移動、タグ、削除) だけである。本文の更新には使わない。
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

    const authHeader = c.req.header('Authorization');
    const token = extractBearerToken(authHeader);

    const isPatToken = token ? isPat(token) : false;
    const isCapabilityToken = token
      ? CAPABILITY_TOKEN_PATTERN.test(token)
      : false;

    if (token && !isPatToken && !isCapabilityToken) {
      return c.json(
        {
          error: {
            message: '無効な認証トークン形式です。',
          },
        },
        401,
      );
    }

    const id = c.req.param('id');
    if (!id || !SLUG_PATTERN.test(id)) {
      return c.json(
        {
          error: {
            message: '無効なドキュメント識別子です。',
          },
        },
        400,
      );
    }

    const currentUser = !token ? await resolveSessionUser(c) : null;
    if (!token && !currentUser) {
      return c.json(
        {
          error: {
            message: '認証トークンが指定されていません。',
          },
        },
        401,
      );
    }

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
      return c.json(
        {
          error: {
            message: 'データベースの参照に失敗しました。',
          },
        },
        500,
      );
    }

    if (!doc || doc.status === 'deleted') {
      return c.json(
        {
          error: {
            message: 'ドキュメントが見つかりません。',
          },
        },
        404,
      );
    }

    let matchedRole: CapabilityTokenType | null = null;

    if (token) {
      if (isPatToken) {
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

        const isDelete = c.req.method === 'DELETE';
        if (requiredRole === 'modify') {
          if (!patUser.scopes.includes('documents:write')) {
            return c.json(
              {
                error: {
                  message:
                    '操作に必要な権限(スコープ: documents:write)がありません。',
                },
              },
              403,
            );
          }
        } else if (requiredRole === 'edit') {
          const neededScope = isDelete ? 'documents:delete' : 'documents:write';
          if (!patUser.scopes.includes(neededScope)) {
            return c.json(
              {
                error: {
                  message: `操作に必要な権限(スコープ: ${neededScope})がありません。`,
                },
              },
              403,
            );
          }
        }

        const docOwnerId =
          doc.owner_provider && doc.owner_user_id
            ? `${doc.owner_provider}:${doc.owner_user_id}`
            : null;

        if (docOwnerId && docOwnerId === patUser.userId) {
          matchedRole = 'edit';
          c.set('patUser', patUser);
        } else if (options.allowFolderAdmin && doc.folder_id) {
          // 文書の所有者ではない PAT は、フォルダの管理者かどうかを後で確かめる。
          c.set('patUser', patUser);
        } else {
          return c.json(
            {
              error: {
                message: '操作を行う権限がありません。',
              },
            },
            403,
          );
        }
      } else {
        const isEditMatched = await verifyTokenHash(token, doc.edit_token_hash);
        if (isEditMatched) {
          matchedRole = 'edit';
        } else if (requiredRole === 'modify') {
          const isModifyMatched = await verifyTokenHash(
            token,
            doc.modify_token_hash,
          );
          if (isModifyMatched) {
            matchedRole = 'modify';
          }
        }
      }
    }

    if (!matchedRole && doc.owner_user_id && doc.owner_provider) {
      const sessionUser = currentUser ?? (await resolveSessionUser(c));
      if (
        sessionUser &&
        sessionUser.providerUserId === doc.owner_user_id &&
        sessionUser.provider === doc.owner_provider
      ) {
        matchedRole = 'edit';
      }
    }

    if (!matchedRole && options.allowFolderAdmin && doc.folder_id) {
      try {
        const folder = await findFolderById(c.env.DB, doc.folder_id);
        if (folder) {
          const scope =
            c.req.method === 'DELETE' ? 'documents:delete' : 'documents:write';
          if ((await authorizeFolderAdmin(c, folder, scope)).ok) {
            matchedRole = 'edit';
          }
        }
      } catch (error) {
        console.error('D1フォルダ認証クエリエラー:', error);
        return c.json(
          { error: { message: 'データベースの参照に失敗しました。' } },
          500,
        );
      }
    }

    if (!matchedRole) {
      if (!token) {
        return c.json(
          {
            error: {
              message: '認証トークンが指定されていません。',
            },
          },
          401,
        );
      }
      return c.json(
        {
          error: {
            message: '操作を行う権限がありません。',
          },
        },
        403,
      );
    }

    // 凍結ドキュメントに対するアクセス制御。
    // 自主取り下げを可能にするため、特権 edit 保持者による DELETE 操作のみ許可し、PUT や renew 等は 403 で遮断する。
    if (doc.status === 'suspended') {
      const isDelete = c.req.method === 'DELETE';
      if (!isDelete || matchedRole !== 'edit') {
        return c.json(
          {
            error: {
              message: '規約違反の通報により凍結されています。',
            },
          },
          403,
        );
      }
    }

    c.set('authDoc', doc);
    c.set('tokenRole', matchedRole);

    return next();
  };
}

export { extractBearerToken };
