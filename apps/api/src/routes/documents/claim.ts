/**
 * 文書の所有権の取得 (`POST /:id/claim`) のルーター。
 */

import {
  documentClaimRequestSchema,
  RATE_LIMIT_DOCUMENT_CLAIM_LIMIT,
  RATE_LIMIT_DOCUMENT_CLAIM_WINDOW_SECONDS,
  verifyTokenHash,
  type DocumentClaimResponse,
  type DocumentRecord,
  SLUG_PATTERN,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { extractBearerToken } from '../../lib/auth/bearer.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';
import { resolveSessionUser } from '../../lib/auth/request-user.ts';

export const claimRouter = new Hono<AppEnv>();

/**
 * 匿名ドキュメント所有権移譲(`POST /api/documents/:id/claim`)エンドポイント。
 *
 * ログイン中ユーザーが特権管理トークン(`editToken`)を提示し、ドキュメントの所有権を自アカウントへ紐付ける。
 *
 * 処理手順:
 * 1. セッション検証: 未ログイン時は 401 を返却する。
 * 2. 識別子検証: `id` の形式が不正な場合は 400 を返却する。
 * 3. 管理トークン抽出: リクエスト本文または `Authorization` ヘッダーから `editToken` を抽出する。
 * 4. ドキュメント参照: 対象が存在しない・論理削除済みの場合は 404、凍結中は 403 を返却する。
 * 5. トークン照合: `edit_token_hash` に対する定数時間照合を行い、権限のないトークン(`modifyToken` 等)を遮断する。
 * 6. 所有者競合検証: 既に他者が所有している場合は 409 Conflict、同一ユーザーが再実行した場合は冪等に 200 OK を返却する。
 * 7. 条件付きアトミック更新: D1 データベース内のレコードを更新し、所有権を確定する。
 *
 * 1分あたり最大5リクエストのレートリミットを適用する。
 */
claimRouter.post(
  '/:id/claim',
  createRateLimitMiddleware({
    action: 'document-claim',
    limit: RATE_LIMIT_DOCUMENT_CLAIM_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_CLAIM_WINDOW_SECONDS,
  }),
  async (c) => {
    const currentUser = await resolveSessionUser(c);

    if (!currentUser) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'ドキュメントの所有権を移譲するにはログインが必要です。',
          },
        },
        401,
      );
    }

    const id = c.req.param('id');
    if (!id || !SLUG_PATTERN.test(id)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '無効なドキュメント識別子です。',
          },
        },
        400,
      );
    }

    let editToken: string | null = null;
    try {
      const rawBody = await c.req.json();
      const parseResult = documentClaimRequestSchema.safeParse(rawBody);
      if (parseResult.success) {
        editToken = parseResult.data.editToken;
      }
    } catch {
      // JSON形式不正時はフォールバックとして Authorization ヘッダーを照合。
    }

    if (!editToken) {
      const authHeader = c.req.header('Authorization');
      const bearer = extractBearerToken(authHeader);
      if (bearer) {
        const parseResult = documentClaimRequestSchema.safeParse({
          editToken: bearer,
        });
        if (parseResult.success) {
          editToken = parseResult.data.editToken;
        }
      }
    }

    if (!editToken) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '有効な特権管理トークン(editToken)が指定されていません。',
          },
        },
        400,
      );
    }

    let doc: Pick<
      DocumentRecord,
      | 'id'
      | 'status'
      | 'expires_at'
      | 'edit_token_hash'
      | 'owner_user_id'
      | 'owner_provider'
    > | null = null;

    try {
      doc = await c.env.DB.prepare(
        `SELECT
          id,
          status,
          expires_at,
          edit_token_hash,
          owner_user_id,
          owner_provider
        FROM documents
        WHERE id = ?
        LIMIT 1`,
      )
        .bind(id)
        .first();
    } catch (error) {
      console.error('D1ドキュメントClaim参照エラー:', error);
      c.header('Cache-Control', 'no-store');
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
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'ドキュメントが見つかりません。',
          },
        },
        404,
      );
    }

    if (doc.status === 'suspended') {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '規約違反の通報により凍結されています。',
          },
        },
        403,
      );
    }

    const isEditMatched = await verifyTokenHash(editToken, doc.edit_token_hash);
    if (!isEditMatched) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '操作を行う権限がありません。',
          },
        },
        403,
      );
    }

    if (
      doc.owner_user_id &&
      (doc.owner_user_id !== currentUser.providerUserId ||
        doc.owner_provider !== currentUser.provider)
    ) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'このドキュメントは既に別のアカウントに所有されています。',
          },
        },
        409,
      );
    }

    const nowIso = new Date().toISOString();

    if (
      doc.owner_user_id === currentUser.providerUserId &&
      doc.owner_provider === currentUser.provider
    ) {
      c.header('Cache-Control', 'no-store');
      const responsePayload: DocumentClaimResponse = {
        success: true,
        id: doc.id,
        ownerUserId: currentUser.providerUserId,
        ownerProvider: currentUser.provider,
        updatedAt: nowIso,
      };
      return c.json(responsePayload, 200);
    }

    try {
      const updateResult = await c.env.DB.prepare(
        `UPDATE documents
        SET owner_user_id = ?,
            owner_provider = ?,
            updated_at = ?
        WHERE id = ?
          AND status != 'deleted'
          AND status != 'suspended'
          AND (owner_user_id IS NULL OR (owner_user_id = ? AND owner_provider = ?))`,
      )
        .bind(
          currentUser.providerUserId,
          currentUser.provider,
          nowIso,
          doc.id,
          currentUser.providerUserId,
          currentUser.provider,
        )
        .run();

      const changes = updateResult.meta?.changes ?? 0;
      if (changes === 0) {
        c.header('Cache-Control', 'no-store');
        return c.json(
          {
            error: {
              message:
                'このドキュメントは既に別のアカウントに所有されています。',
            },
          },
          409,
        );
      }
    } catch (error) {
      console.error('D1ドキュメントClaim更新エラー:', error);
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '所有権の移譲処理に失敗しました。',
          },
        },
        500,
      );
    }

    c.header('Cache-Control', 'no-store');
    const responsePayload: DocumentClaimResponse = {
      success: true,
      id: doc.id,
      ownerUserId: currentUser.providerUserId,
      ownerProvider: currentUser.provider,
      updatedAt: nowIso,
    };
    return c.json(responsePayload, 200);
  },
);
