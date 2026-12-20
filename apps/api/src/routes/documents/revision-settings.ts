/**
 * 履歴の保存の設定変更 (`PATCH /:id/revisions`) のルーター。
 */

import {
  RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_LIMIT,
  RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_WINDOW_SECONDS,
  type DocumentRevisionSettingsResponse,
  documentRevisionSettingsRequestSchema,
  z,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { discardRevisionObjects } from '../../lib/documents/document-revisions.ts';
import { createPatUserRateLimitMiddleware } from '../../middlewares/pat-auth.ts';
import { createDocumentAuthMiddleware } from '../../middlewares/auth.ts';
import { createEditScopeMiddleware } from '../../middlewares/edit-scope.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';

export const revisionSettingsRouter = new Hono<AppEnv>();

/**
 * 履歴の保存の設定変更エンドポイント(`PATCH /api/documents/:id/revisions`)。
 *
 * 文書の更新で置き換えられる版を、リビジョンとして残すかどうかを切り替える。既定は無効。
 * 特権 `edit` 権限 (特権トークン、所有者のセッションと PAT) の持ち主だけが実行できる。
 * 有効から無効へ変えると、その文書の履歴の行と R2 の本文をすべて削除し、元には戻せない。
 * 無効の指定は、すでに無効の文書でも、残っている履歴を削除する (途中で止まった削除をやり直せるため)。
 * 削除した件数は `deletedCount` で返す。文書が削除された場合は 404 を返す。
 * 回数は、IP と PAT の利用者の単位で制限する。
 */
revisionSettingsRouter.patch(
  '/:id/revisions',
  createRateLimitMiddleware({
    action: 'document-revision-settings',
    limit: RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_WINDOW_SECONDS,
  }),
  createPatUserRateLimitMiddleware({
    action: 'document-revision-settings-pat-user',
    limit: RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('edit'),
  createEditScopeMiddleware(),
  async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = c.get('authDoc')!.id;

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { error: { message: '不正なJSON形式のリクエスト。' } },
        400,
      );
    }
    const parseResult =
      documentRevisionSettingsRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return c.json(
        {
          error: {
            message: '履歴の保存の指定の検証に失敗しました。',
            details: z.flattenError(parseResult.error),
          },
        },
        400,
      );
    }
    const { enabled } = parseResult.data;

    let deletedCount = 0;
    let deletedKeys: string[] = [];
    try {
      // 先に設定を切り替えてから、履歴を削除する。
      // 無効の設定を確定した後は、リビジョンが追加されないため、削除の対象にならない行が残らない。
      const switched = await c.env.DB.prepare(
        `UPDATE documents SET revisions_enabled = ?
        WHERE id = ? AND status != 'deleted'`,
      )
        .bind(enabled ? 1 : 0, id)
        .run();
      if (switched.meta.changes === 0) {
        return c.json(
          { error: { message: 'ドキュメントが見つかりません。' } },
          404,
        );
      }

      if (!enabled) {
        const { results } = await c.env.DB.prepare(
          'SELECT content_r2_key FROM document_revisions WHERE document_id = ?',
        )
          .bind(id)
          .all<{ content_r2_key: string }>();
        deletedKeys = results.map((row) => row.content_r2_key);
        if (deletedKeys.length > 0) {
          const deleted = await c.env.DB.prepare(
            'DELETE FROM document_revisions WHERE document_id = ?',
          )
            .bind(id)
            .run();
          deletedCount = deleted.meta.changes;
        }
      }
    } catch (error) {
      console.error('D1履歴の保存の設定変更エラー:', error);
      return c.json(
        { error: { message: 'データベースの更新に失敗しました。' } },
        500,
      );
    }

    // 行を削除した後に、どのリビジョンも参照しない本文だけを削除する。失敗は応答に影響しない。
    await discardRevisionObjects(c.env.DB, c.env.BUCKET, deletedKeys);

    const payload: DocumentRevisionSettingsResponse = { enabled, deletedCount };
    return c.json(payload, 200);
  },
);
