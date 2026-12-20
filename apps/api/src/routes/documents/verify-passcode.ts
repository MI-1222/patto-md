/**
 * パスコードの照合 (`POST /:id/verify-passcode`) のルーター。
 */

import {
  calculateGraceCutoff,
  documentVerifyPasscodeRequestSchema,
  RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
  RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
  type DocumentRecord,
  type DocumentVerifyPasscodeResponse,
  SLUG_PATTERN,
  z,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { canAccessExpiredDocument } from '../../lib/documents/grace-access.ts';
import { verifyPasscode } from '../../lib/auth/passcode.ts';
import { getRateLimitIpKey } from '../../lib/http/client-ip.ts';
import {
  buildPasscodeSetCookieHeader,
  createViewToken,
  resolveViewTokenSecret,
} from '../../lib/auth/view-token.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';

export const verifyPasscodeRouter = new Hono<AppEnv>();

/**
 * パスコード照合エンドポイント(`POST /api/documents/:id/verify-passcode`)。
 *
 * 入力されたパスコードを保存済み `PBKDF2` ハッシュと定数時間比較で照合し、
 * 成功時に短期署名付き閲覧 `Cookie`(`JWT`) およびトークンを返却する。
 * 総当たりを抑えるため、IP(IPv6 は /64)とドキュメント ID の組ごとにレートリミットを適用する。
 * カウンタは `CacheRateLimitStore` の制約を持ち、試行回数の上限は保証しない。
 */
verifyPasscodeRouter.post(
  '/:id/verify-passcode',
  createRateLimitMiddleware({
    action: 'verify-passcode',
    limit: RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
    windowSeconds: RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
    keyGenerator: (c) => {
      const ip = getRateLimitIpKey(c);
      const id = c.req.param('id') || 'unknown';
      return `verify-passcode:${ip}:${id}`;
    },
  }),
  async (c) => {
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

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            message: '不正なJSON形式のリクエスト。',
          },
        },
        400,
      );
    }

    const parseResult = documentVerifyPasscodeRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return c.json(
        {
          error: {
            message: 'パスコードが入力されていません。',
            details: z.flattenError(parseResult.error),
          },
        },
        400,
      );
    }

    const { passcode } = parseResult.data;
    const nowIso = new Date().toISOString();

    type VerifyTarget = Pick<
      DocumentRecord,
      | 'id'
      | 'status'
      | 'expires_at'
      | 'visibility'
      | 'passcode_hash'
      | 'owner_user_id'
      | 'owner_provider'
      | 'folder_id'
    >;
    let doc: VerifyTarget | null = null;
    try {
      doc = await c.env.DB.prepare(
        `SELECT id, status, expires_at, visibility, passcode_hash,
                owner_user_id, owner_provider, folder_id
         FROM documents
         WHERE id = ?
         LIMIT 1`,
      )
        .bind(id)
        .first<VerifyTarget>();
    } catch (error) {
      console.error('D1パスコード照合クエリエラー:', error);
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

    if (doc.status === 'suspended') {
      return c.json(
        {
          error: {
            message: '規約違反の通報により凍結されています。',
          },
        },
        403,
      );
    }

    // 有効期限を過ぎた文書は、猶予の期間内に限り、所有者とフォルダ管理者にだけ照合を許す。
    // 取得 (`GET /:id`) と同じく、ほかの要求には、存在しない文書と同じ 404 を返す。
    if (doc.expires_at && doc.expires_at <= nowIso) {
      let isPermitted = false;
      if (doc.expires_at > calculateGraceCutoff(new Date(nowIso))) {
        try {
          isPermitted = await canAccessExpiredDocument(c, {
            ownerUserId: doc.owner_user_id,
            ownerProvider: doc.owner_provider,
            folderId: doc.folder_id ?? null,
          });
        } catch (error) {
          console.error('D1ドキュメント権限確認エラー:', error);
          return c.json(
            { error: { message: 'データベースの参照に失敗しました。' } },
            500,
          );
        }
      }
      if (!isPermitted) {
        return c.json(
          {
            error: {
              message: 'ドキュメントが見つかりません。',
            },
          },
          404,
        );
      }
    }

    if (doc.visibility !== 'protected' || !doc.passcode_hash) {
      return c.json(
        {
          error: {
            message: 'このドキュメントはパスコードで保護されていません。',
          },
        },
        400,
      );
    }

    const isMatched = await verifyPasscode(passcode, doc.passcode_hash);
    if (!isMatched) {
      return c.json(
        {
          error: {
            message: 'パスコードが一致しません。',
          },
        },
        401,
      );
    }

    const secret = resolveViewTokenSecret(c.env, doc.passcode_hash);
    const { token, expiresAt } = await createViewToken(doc.id, secret);

    c.header('Set-Cookie', buildPasscodeSetCookieHeader(doc.id, token));
    c.header('Cache-Control', 'no-store');

    const responsePayload: DocumentVerifyPasscodeResponse = {
      success: true,
      token,
      expiresAt,
    };

    return c.json(responsePayload, 200);
  },
);
