import {
  documentReportRequestSchema,
  RATE_LIMIT_DOCUMENT_REPORT_LIMIT,
  RATE_LIMIT_DOCUMENT_REPORT_WINDOW_SECONDS,
  type DocumentReportResponse,
  SLUG_PATTERN,
} from '@patto-md/shared';

import { Hono } from 'hono';
import { getClientIp } from '../../lib/http/client-ip.ts';
import { hashClientIp } from '../../lib/http/ip-hash.ts';
import { resolveJwtSecret } from '../../lib/auth/view-token.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import { createTurnstileMiddleware } from '../../middlewares/turnstile.ts';
import type { AppEnv } from '../../types.ts';
import { createRouter } from './create.ts';
import { listRouter } from './list.ts';
import { ownershipRouter } from './ownership.ts';
import { detailRouter } from './detail.ts';
import { revisionsRouter } from './revisions.ts';
import { revisionSettingsRouter } from './revision-settings.ts';
import { updateRouter } from './update.ts';
import { organizeRouter } from './organize.ts';
import { deleteRouter } from './delete.ts';
import { renewRouter } from './renew.ts';
import { verifyPasscodeRouter } from './verify-passcode.ts';
import { claimRouter } from './claim.ts';

/** ドキュメント管理関連のサブルーター。 */
export const documentsRouter = new Hono<AppEnv>();

documentsRouter.route('/', createRouter);

documentsRouter.route('/', listRouter);

documentsRouter.route('/', ownershipRouter);

documentsRouter.route('/', detailRouter);

documentsRouter.route('/', revisionsRouter);

documentsRouter.route('/', revisionSettingsRouter);

documentsRouter.route('/', updateRouter);

documentsRouter.route('/', organizeRouter);

documentsRouter.route('/', deleteRouter);

documentsRouter.route('/', renewRouter);

documentsRouter.route('/', verifyPasscodeRouter);

documentsRouter.route('/', claimRouter);

/**
 * ドキュメント通報受付エンドポイント。
 *
 * 閲覧者からのスパム・規約違反等の通報を受け付け、D1 `abuse_reports` テーブルに記録する。
 * ボットによるスクリプト通報を防ぐため Turnstile 検証を必須とし、
 * エッジレートリミット(1分間3回)で連続した送信を抑える。
 * カウンタは `CacheRateLimitStore` の制約を持ち、上限は保証しない。
 * 通報元の IP アドレスは、プライバシー保護のためソルト付きの不可逆ハッシュにして保存する。
 * 同一IPからの多重通報は水増しを防ぐため再登録せず冪等に受付完了を返却する。
 *
 * 通報は記録するだけで、件数による自動の凍結は行わない。
 * 凍結と解除は、運用者が通報を確かめてから、
 * `scripts/suspend-document.ts` (`db:suspend:*`) と `scripts/unsuspend-document.ts` (`db:unsuspend:*`) で手動で行う。
 * マイグレーション `0003_security_and_auth.sql` の `idx_abuse_doc` のコメントは自動の凍結に触れるが、
 * その処理は実装していない。
 */
documentsRouter.post(
  '/:id/report',
  createRateLimitMiddleware({
    limit: RATE_LIMIT_DOCUMENT_REPORT_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_REPORT_WINDOW_SECONDS,
    action: 'document-report',
  }),
  createTurnstileMiddleware({ required: true }),
  async (c) => {
    const id = c.req.param('id');

    // Slug形式の事前検証。
    if (!id || !SLUG_PATTERN.test(id)) {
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

    // リクエストボディのパース。
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'リクエストボディが不正なJSON形式です。',
          },
        },
        400,
      );
    }

    // Zodスキーマによる入力検証。
    const parseResult = documentReportRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '入力内容に誤りがあります。',
            details: parseResult.error.flatten(),
          },
        },
        400,
      );
    }

    const { reason, details } = parseResult.data;

    // 対象ドキュメントの存在確認。
    let doc: { id: string; status: string } | null = null;
    try {
      doc = await c.env.DB.prepare(
        `SELECT id, status FROM documents WHERE id = ? LIMIT 1`,
      )
        .bind(id)
        .first<{ id: string; status: string }>();
    } catch (error) {
      console.error('D1ドキュメント存在確認クエリエラー:', error);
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

    // 既に凍結済みの場合は不要な書き込みを避け、200 OKを返却する。
    if (doc.status === 'suspended') {
      c.header('Cache-Control', 'no-store');
      const responsePayload: DocumentReportResponse = {
        success: true,
        message: '通報を受け付けました。',
      };
      return c.json(responsePayload, 200);
    }

    // クライアントIPのペッパー付きSHA-256ハッシュ化。
    const clientIp = getClientIp(c);
    const jwtSecret = resolveJwtSecret(c.env);
    const reporterIpHash = await hashClientIp(clientIp, jwtSecret);

    // 通報レコードの登録(複合ユニーク制約により同一IPの重複通報は INSERT OR IGNORE で自動スキップ)。
    try {
      const reasonText =
        details && details.trim().length > 0
          ? `${reason}: ${details.trim()}`
          : reason;
      const nowIso = new Date().toISOString();

      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO abuse_reports (
          document_id,
          reporter_ip_hash,
          reason,
          created_at
        ) VALUES (?, ?, ?, ?)`,
      )
        .bind(id, reporterIpHash, reasonText, nowIso)
        .run();
    } catch (error) {
      console.error('D1通報登録エラー:', error);
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '通報の処理に失敗しました。',
          },
        },
        500,
      );
    }

    c.header('Cache-Control', 'no-store');
    const responsePayload: DocumentReportResponse = {
      success: true,
      message: '通報を受け付けました。',
    };
    return c.json(responsePayload, 200);
  },
);
