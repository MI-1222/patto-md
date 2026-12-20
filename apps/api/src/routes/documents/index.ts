import {
  documentClaimRequestSchema,
  calculateGraceCutoff,
  documentReportRequestSchema,
  documentVerifyPasscodeRequestSchema,
  RATE_LIMIT_DOCUMENT_CLAIM_LIMIT,
  RATE_LIMIT_DOCUMENT_CLAIM_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_REPORT_LIMIT,
  RATE_LIMIT_DOCUMENT_REPORT_WINDOW_SECONDS,
  RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
  RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
  verifyTokenHash,
  type DocumentClaimResponse,
  type DocumentRecord,
  type DocumentReportResponse,
  type DocumentVerifyPasscodeResponse,
  SLUG_PATTERN,
  z,
} from '@patto-md/shared';

import { Hono } from 'hono';
import { extractBearerToken } from '../../lib/auth/bearer.ts';
import { canAccessExpiredDocument } from '../../lib/documents/grace-access.ts';
import { verifyPasscode } from '../../lib/auth/passcode.ts';
import { getClientIp, getRateLimitIpKey } from '../../lib/http/client-ip.ts';
import { hashClientIp } from '../../lib/http/ip-hash.ts';
import {
  buildPasscodeSetCookieHeader,
  createViewToken,
  resolveJwtSecret,
  resolveViewTokenSecret,
} from '../../lib/auth/view-token.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import { createTurnstileMiddleware } from '../../middlewares/turnstile.ts';
import type { AppEnv } from '../../types.ts';
import { resolveSessionUser } from '../../lib/auth/request-user.ts';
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

/**
 * パスコード照合エンドポイント(`POST /api/documents/:id/verify-passcode`)。
 *
 * 入力されたパスコードを保存済み `PBKDF2` ハッシュと定数時間比較で照合し、
 * 成功時に短期署名付き閲覧 `Cookie`(`JWT`) およびトークンを返却する。
 * 総当たりを抑えるため、IP(IPv6 は /64)とドキュメント ID の組ごとにレートリミットを適用する。
 * カウンタは `CacheRateLimitStore` の制約を持ち、試行回数の上限は保証しない。
 */
documentsRouter.post(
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
documentsRouter.post(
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
