/**
 * 文書の整理 (`PATCH /:id/organize`) のルーター。
 */

import {
  documentOrganizeRequestSchema,
  MAX_TAGS_PER_DOCUMENT,
  RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT,
  RATE_LIMIT_DOCUMENT_ORGANIZE_WINDOW_SECONDS,
  type DocumentOrganizeResponse,
  z,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { revokeCollabSessions } from '../../collab/collab-revoke.ts';
import { authorizeFolderPost } from '../../lib/folders/folder-access.ts';
import {
  FOLDER_TAG_LIMIT_MESSAGE,
  isFolderTagLimitError,
} from '../../lib/folders/errors.ts';
import { isForeignKeyError } from '../../lib/d1-errors.ts';
import { findFolderById } from '../../lib/folders/read.ts';
import { createPatUserRateLimitMiddleware } from '../../middlewares/pat-auth.ts';
import { createDocumentAuthMiddleware } from '../../middlewares/auth.ts';
import {
  createEditScopeMiddleware,
  respondIfEditNotAllowedInFolder,
} from '../../middlewares/edit-scope.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';

export const organizeRouter = new Hono<AppEnv>();

/**
 * 文書の整理エンドポイント(`PATCH /api/documents/:id/organize`)。
 *
 * フォルダへの移動 (`folderId`。`null` でフォルダから外す) と、タグの付け替え (`tags`。指定した内容で置き換える)
 * を、本文を送らずに行う。文書の `edit` 権限 (特権トークン、所有者のセッションと PAT) の持ち主に加え、
 * 文書が所属するフォルダの管理者 (オーナーのセッション、フォルダの `edit` トークン、オーナーの PAT) も実行できる。
 * 移動先のフォルダには、登録と同じく、投稿できる権限 (管理者、または投稿を受け付けるフォルダの閲覧認証) が要る。
 * 現在と同じフォルダを指定した場合は、投稿の権限を確かめない。
 * 認可の後に文書の所属が変わった場合は、何も書き込まずに 409 を返す。移動先のフォルダの祖先のタグの種類の上限
 * (`tag_limit`) を超える移動や、新しい種類のタグの付与も、何も書き込まずに 409 を返す。
 * 文書が削除された場合や、移動先のフォルダが無い場合は 404 を返す。
 * 回数は、IP と PAT の利用者の単位で制限する。
 */
organizeRouter.patch(
  '/:id/organize',
  createRateLimitMiddleware({
    action: 'document-organize',
    limit: RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_ORGANIZE_WINDOW_SECONDS,
  }),
  createPatUserRateLimitMiddleware({
    action: 'document-organize-pat-user',
    limit: RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_ORGANIZE_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('edit', { allowFolderAdmin: true }),
  createEditScopeMiddleware(),
  async (c) => {
    c.header('Cache-Control', 'no-store');
    const authDoc = c.get('authDoc')!;
    const id = authDoc.id;

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { error: { message: '不正なJSON形式のリクエスト。' } },
        400,
      );
    }
    const parseResult = documentOrganizeRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return c.json(
        {
          error: {
            message: '整理の指定の検証に失敗しました。',
            details: z.flattenError(parseResult.error),
          },
        },
        400,
      );
    }
    const { folderId: requestedFolderId, tags } = parseResult.data;

    const currentFolderId = authDoc.folder_id ?? null;
    let nextFolderId = currentFolderId;
    if (requestedFolderId !== undefined) {
      nextFolderId = requestedFolderId;
      // 編集を保護フォルダに限る設定では、保護フォルダの外へ文書を移さない。
      if (requestedFolderId !== currentFolderId) {
        const scopeRejection = await respondIfEditNotAllowedInFolder(
          c,
          requestedFolderId,
        );
        if (scopeRejection) {
          return scopeRejection;
        }
      }
      if (requestedFolderId !== null && requestedFolderId !== currentFolderId) {
        try {
          const target = await findFolderById(c.env.DB, requestedFolderId);
          if (!target) {
            return c.json(
              { error: { message: 'フォルダが見つかりません。' } },
              404,
            );
          }
          const postCheck = await authorizeFolderPost(c, target);
          if (!postCheck.ok) {
            return postCheck.response;
          }
        } catch (error) {
          console.error('D1フォルダ参照エラー:', error);
          return c.json(
            { error: { message: 'データベースの参照に失敗しました。' } },
            500,
          );
        }
      }
    }

    const updatedAt = new Date().toISOString();
    // 認可の根拠にした所属が、書き込みの時点でも変わっていないことを条件にする。
    // 認可の後に別の要求が文書を移した場合に、その移動を古い値で巻き戻したり、
    // 権限を失ったフォルダの管理者がタグを変えたりしないためである。
    const moving = requestedFolderId !== undefined;
    const guardSql = ' AND folder_id IS ?';
    const guardBinds = [currentFolderId];
    const existsGuard = `EXISTS (SELECT 1 FROM documents WHERE id = ? AND status != 'deleted'${guardSql})`;

    // 順序は、タグの削除、文書の更新、タグの追加とする。
    // 上限の検査は DB のトリガーが行い、文書の所属が変わった後の状態で新しい種類を数える。
    // 先に外すタグを消しておくことで、移動と同時に付け替える場合に、外すタグが移動先の種類に数えられない。
    // 指定に残るタグは消さず、すでに付いているタグは追加しない。上限を下げた後も、今のタグを保てるようにするためである。
    // 追加の条件は、文書が削除されておらず、更新後の所属と、この要求の更新日時になっていることとする。
    // 文書の更新が認可後の変更で失敗した場合は、この条件も満たさず、タグだけが書き換わらない。
    // 別の要求が同じミリ秒に同じ移動先へ移した場合は、更新日時で見分けられない。
    // その場合に備え、1 文書のタグの上限も条件に含める。
    const statements = [];
    if (tags !== undefined) {
      const keepSql =
        tags.length > 0
          ? ` AND tag NOT IN (${tags.map(() => '?').join(', ')})`
          : '';
      statements.push(
        c.env.DB.prepare(
          `DELETE FROM document_tags WHERE document_id = ?${keepSql} AND ${existsGuard}`,
        ).bind(id, ...tags, id, ...guardBinds),
      );
    }
    statements.push(
      moving
        ? c.env.DB.prepare(
            `UPDATE documents SET folder_id = ?, updated_at = ?
            WHERE id = ? AND status != 'deleted'${guardSql}`,
          ).bind(nextFolderId, updatedAt, id, ...guardBinds)
        : c.env.DB.prepare(
            `UPDATE documents SET updated_at = ?
            WHERE id = ? AND status != 'deleted'${guardSql}`,
          ).bind(updatedAt, id, ...guardBinds),
    );
    const updateIndex = statements.length - 1;
    if (tags !== undefined) {
      statements.push(
        ...tags.map((tag) =>
          c.env.DB.prepare(
            `INSERT INTO document_tags (document_id, tag, doc_created_at, created_at)
            SELECT ?, ?, (SELECT created_at FROM documents WHERE id = ?), ?
            WHERE EXISTS (
              SELECT 1 FROM documents
              WHERE id = ? AND status != 'deleted' AND folder_id IS ? AND updated_at = ?
            ) AND NOT EXISTS (
              SELECT 1 FROM document_tags WHERE document_id = ? AND tag = ?
            ) AND (
              SELECT COUNT(*) FROM document_tags WHERE document_id = ?
            ) < ?`,
          ).bind(
            id,
            tag,
            id,
            updatedAt,
            id,
            nextFolderId,
            updatedAt,
            id,
            tag,
            id,
            MAX_TAGS_PER_DOCUMENT,
          ),
        ),
      );
    }

    try {
      const results = await c.env.DB.batch(statements);
      if (results[updateIndex]?.meta.changes === 0) {
        // 削除済みか、認可の後に所属が変わったかを見分ける。
        const current = await c.env.DB.prepare(
          `SELECT 1 AS found FROM documents WHERE id = ? AND status != 'deleted'`,
        )
          .bind(id)
          .first<{ found: number }>();
        if (current) {
          return c.json(
            {
              error: {
                message:
                  '文書が同時に更新されました。内容を確認して、もう一度お試しください。',
              },
            },
            409,
          );
        }
        return c.json(
          { error: { message: 'ドキュメントが見つかりません。' } },
          404,
        );
      }
    } catch (error) {
      if (isForeignKeyError(error)) {
        return c.json(
          { error: { message: 'フォルダが見つかりません。' } },
          404,
        );
      }
      if (isFolderTagLimitError(error)) {
        return c.json({ error: { message: FOLDER_TAG_LIMIT_MESSAGE } }, 409);
      }
      console.error('D1ドキュメント整理エラー:', error);
      return c.json(
        { error: { message: 'データベースの更新に失敗しました。' } },
        500,
      );
    }

    let currentTags: string[];
    try {
      const { results } = await c.env.DB.prepare(
        'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
      )
        .bind(id)
        .all<{ tag: string }>();
      currentTags = (results ?? []).map((row) => row.tag);
    } catch (error) {
      console.error('D1タグ取得エラー:', error);
      return c.json(
        { error: { message: 'データベースの参照に失敗しました。' } },
        500,
      );
    }

    // フォルダを移すと、保護の継承が変わり、接続中の参加者の閲覧の条件が変わる。
    if (moving && nextFolderId !== (authDoc.folder_id ?? null)) {
      await revokeCollabSessions(c.env, authDoc, 'access');
    }

    const payload: DocumentOrganizeResponse = {
      id,
      folderId: nextFolderId,
      tags: currentTags,
      updatedAt,
    };
    return c.json(payload, 200);
  },
);
