/**
 * 文書の削除 (`DELETE /:id`) のルーター。
 */

import {
  RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
  RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS,
  type DocumentDeleteResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { revokeCollabSessions } from '../../collab/collab-revoke.ts';
import { createDocumentAuthMiddleware } from '../../middlewares/auth.ts';
import { createEditScopeMiddleware } from '../../middlewares/edit-scope.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';

export const deleteRouter = new Hono<AppEnv>();

/**
 * ドキュメント削除エンドポイント(`DELETE /api/documents/:id`)。
 *
 * 特権 `edit` 権限の持ち主に加え、文書が所属するフォルダの管理者も、投稿された文書を削除できる。
 * 対象レコードを `status = 'deleted'` に更新する論理削除を行い、以降の閲覧・更新を遮断する。
 * 認可の後に文書の所属が変わった場合は、削除せずに 409 を返す。
 */
deleteRouter.delete(
  '/:id',
  createRateLimitMiddleware({
    action: 'document-delete',
    limit: RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('edit', { allowFolderAdmin: true }),
  createEditScopeMiddleware(),
  async (c) => {
    const authDoc = c.get('authDoc')!;
    const id = authDoc.id;
    const updatedAt = new Date().toISOString();

    try {
      // 認可の根拠にした所属が変わっていないことを条件にする。
      // 認可の後に別の要求が文書を移した場合に、元のフォルダの管理者が削除できないようにするためである。
      const result = await c.env.DB.prepare(
        `UPDATE documents
        SET status = 'deleted',
            updated_at = ?
        WHERE id = ? AND folder_id IS ?`,
      )
        .bind(updatedAt, id, authDoc.folder_id ?? null)
        .run();
      if (result.meta.changes === 0) {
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
      console.error('D1ドキュメント削除エラー:', error);
      return c.json(
        {
          error: {
            message: 'データベースの更新に失敗しました。',
          },
        },
        500,
      );
    }

    // 接続中の参加者を切る。削除された文書へは、確定できない。
    await revokeCollabSessions(c.env, authDoc, 'gone');

    c.header('Cache-Control', 'no-store');

    const responsePayload: DocumentDeleteResponse = {
      success: true,
      id,
    };

    return c.json(responsePayload, 200);
  },
);
