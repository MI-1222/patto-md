/**
 * 文書の同時編集の入口。
 *
 * チケットの発行 (`POST /:id/collab/ticket`) で既存の認可を確かめ、WebSocket の昇格 (`GET /:id/collab`) では
 * チケットを検証して、文書ごとの Durable Object (`CollabRoom`) へ要求を渡す。
 */

import {
  COLLAB_DAILY_LIMIT_MESSAGE,
  COLLAB_ERROR_DAILY_LIMIT,
  COLLAB_ERROR_ROOMS_FULL,
  COLLAB_ROOMS_FULL_MESSAGE,
  collabAttachmentRequestSchema,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_TOTAL_FILE_SIZE,
  RATE_LIMIT_COLLAB_ATTACHMENT_LIMIT,
  RATE_LIMIT_COLLAB_ATTACHMENT_WINDOW_SECONDS,
  SLUG_PATTERN,
  z,
  type CollabAttachmentResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import {
  COLLAB_CONTENT_KEY_HEADER,
  COLLAB_DOCUMENT_ID_HEADER,
  COLLAB_READ_ONLY_HEADER,
} from '../collab/protocol.ts';
import {
  canStartCollabRoom,
  countActiveCollabRooms,
} from '../collab/collab-capacity.ts';
import { isCollabLeaseActive } from '../collab/collab-lease.ts';
import {
  getCollabUsageSeconds,
  isCollabDailyLimitReached,
} from '../collab/collab-usage.ts';
import {
  createCollabTicket,
  verifyCollabTicket,
} from '../collab/collab-ticket.ts';
import { resolveAllowedOrigin } from '../lib/http/cors.ts';
import {
  buildR2KeysUnusedCondition,
  DuplicateAttachmentIdError,
} from '../lib/documents/document-store.ts';
import { resolveDocumentViewAccess } from '../lib/documents/document-view-access.ts';
import {
  headR2Object,
  isValidR2Key,
  matchesDeclaredAttachment,
  resolveDocumentExpectedPrefix,
  resolveR2FallbackCredentials,
} from '../lib/storage/r2.ts';
import { checkOwnerStorageQuota } from '../lib/storage/storage-quota.ts';
import { createDocumentAuthMiddleware } from '../middlewares/auth.ts';
import { createEditScopeMiddleware } from '../middlewares/edit-scope.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import type { AppEnv, AuthenticatedDocument } from '../types.ts';

/** 同時編集の入口のルーター。 */
export const collabRouter = new Hono<AppEnv>();

/** 接続を受け付ける文書か。公開中で、有効期限を過ぎていないこと。 */
function isCollaborative(
  doc: Pick<AuthenticatedDocument, 'status' | 'expires_at'>,
  now: Date,
): boolean {
  return (
    doc.status === 'published' &&
    (doc.expires_at === null || doc.expires_at > now.toISOString())
  );
}

collabRouter.post(
  '/:id/collab/ticket',
  createDocumentAuthMiddleware('modify'),
  createEditScopeMiddleware(),
  async (c) => {
    const doc = c.get('authDoc');
    const role = c.get('tokenRole');
    if (!doc || !role) {
      return c.json({ error: { message: '認可の情報がありません。' } }, 500);
    }
    c.header('Cache-Control', 'no-store');

    if (!isCollaborative(doc, new Date())) {
      return c.json(
        { error: { message: 'この文書は同時編集できません。' } },
        403,
      );
    }

    // 保護された文書やフォルダは、編集の権限に加えて、閲覧の認証も要る。
    const access = await resolveDocumentViewAccess(
      c,
      { ...doc, folder_id: doc.folder_id ?? null },
      new Date(),
    );
    if (access.status === 'lookup-error') {
      return c.json(
        { error: { message: 'データベースの参照に失敗しました。' } },
        500,
      );
    }
    if (access.status === 'not-found') {
      return c.json(
        { error: { message: 'ドキュメントが見つかりません。' } },
        404,
      );
    }
    if (access.status !== 'granted') {
      return c.json({ error: { message: '閲覧の認証が必要です。' } }, 403);
    }

    // 1 日の稼働時間の上限は、動いている部屋への参加も断る。動いている部屋は、上限に達すると閉じられるため。
    // 動いている部屋への参加は、部屋の数の上限に関係なく許可し、新しい部屋を始めるときだけ、部屋の数を確かめる。
    try {
      if (isCollabDailyLimitReached(await getCollabUsageSeconds(c.env.DB))) {
        return c.json(
          {
            error: {
              message: COLLAB_DAILY_LIMIT_MESSAGE,
              code: COLLAB_ERROR_DAILY_LIMIT,
            },
          },
          503,
        );
      }
    } catch (error) {
      console.error('同時編集の稼働時間の参照に失敗:', error);
      return c.json(
        { error: { message: 'データベースの参照に失敗しました。' } },
        500,
      );
    }
    if (!isCollabLeaseActive(doc.collab_until)) {
      try {
        const activeRooms = await countActiveCollabRooms(c.env.DB);
        if (!canStartCollabRoom(activeRooms)) {
          return c.json(
            {
              error: {
                message: COLLAB_ROOMS_FULL_MESSAGE,
                code: COLLAB_ERROR_ROOMS_FULL,
              },
            },
            503,
          );
        }
      } catch (error) {
        console.error('同時編集の部屋の数の参照に失敗:', error);
        return c.json(
          { error: { message: 'データベースの参照に失敗しました。' } },
          500,
        );
      }
    }

    try {
      const issued = await createCollabTicket(
        c.env,
        doc.id,
        doc.passcode_hash,
        role,
      );
      return c.json({ ...issued, role });
    } catch (error) {
      console.error('同時編集のチケットの発行に失敗:', error);
      return c.json(
        { error: { message: 'チケットの発行に失敗しました。' } },
        500,
      );
    }
  },
);

/**
 * 同時編集中の添付の登録 (`POST /:id/collab/attachments`)。
 *
 * 同時編集中は、本文のキーを変える更新 (`PUT`) を断るため、画像の添付は、この経路で 1 件ずつ登録する。
 * 署名付き URL で R2 へ置いた画像を、実体の大きさと型、キーの形式、件数と合計の上限、所有者の保存容量を確かめて、
 * `attachments` へ 1 行追加する。本文 (`documents`) は変えない。
 * `edit` と `modify` のどちらのトークン (所有者のセッションを含む) でも登録できる。
 * 文書が公開中で有効期限内であること、他の文書が参照する R2 キーでないことが条件で、満たさなければ何も書き込まない。
 */
collabRouter.post(
  '/:id/collab/attachments',
  createRateLimitMiddleware({
    action: 'collab-attachment',
    limit: RATE_LIMIT_COLLAB_ATTACHMENT_LIMIT,
    windowSeconds: RATE_LIMIT_COLLAB_ATTACHMENT_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('modify'),
  createEditScopeMiddleware(),
  async (c) => {
    const doc = c.get('authDoc');
    if (!doc) {
      return c.json({ error: { message: '認可の情報がありません。' } }, 500);
    }
    c.header('Cache-Control', 'no-store');

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { error: { message: '不正なJSON形式のリクエスト。' } },
        400,
      );
    }
    const parsed = collabAttachmentRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: 'リクエストパラメータの検証に失敗しました。',
            details: z.flattenError(parsed.error),
          },
        },
        400,
      );
    }
    const { attachment } = parsed.data;

    if (!isCollaborative(doc, new Date())) {
      return c.json(
        { error: { message: 'この文書は同時編集できません。' } },
        403,
      );
    }

    // 署名で発行された形式で、文書の有効期限に合うキーに限る。
    // 更新の API が受け付ける移行前のキー (`temp/uploads/`) は、期限の管理から外れるため、受け付けない。
    if (
      !isValidR2Key(attachment.r2Key) ||
      !attachment.r2Key.startsWith(resolveDocumentExpectedPrefix(doc))
    ) {
      return c.json(
        {
          error: {
            message: `添付ファイル「${attachment.fileName}」のストレージキーが無効です。`,
          },
        },
        400,
      );
    }

    // 件数と合計の上限は、登録済みの添付に足して確かめる。
    let existing: { count: number; total: number } | null;
    try {
      existing = await c.env.DB.prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(file_size), 0) AS total
         FROM attachments WHERE document_id = ?`,
      )
        .bind(doc.id)
        .first<{ count: number; total: number }>();
    } catch (error) {
      console.error('D1添付参照エラー:', error);
      return c.json(
        { error: { message: 'データベースの参照に失敗しました。' } },
        500,
      );
    }
    if (Number(existing?.count ?? 0) >= MAX_ATTACHMENTS_PER_DOCUMENT) {
      return c.json(
        {
          error: {
            message: `添付ファイルは${MAX_ATTACHMENTS_PER_DOCUMENT}件までです。`,
          },
        },
        400,
      );
    }
    if (
      Number(existing?.total ?? 0) + attachment.fileSize >
      MAX_TOTAL_FILE_SIZE
    ) {
      return c.json(
        {
          error: {
            message: '添付ファイルの合計サイズが上限を超過しています。',
          },
        },
        400,
      );
    }

    // 実体が、申告した大きさと型で置かれていること。
    const object = await headR2Object(
      c.env.BUCKET,
      attachment.r2Key,
      resolveR2FallbackCredentials(c.env),
    );
    if (!object) {
      return c.json(
        {
          error: {
            message: `指定された添付ファイルがストレージに存在しません: ${attachment.fileName}`,
          },
        },
        400,
      );
    }
    if (!matchesDeclaredAttachment(object, attachment)) {
      return c.json(
        {
          error: {
            message: `添付ファイルの大きさまたは形式が申告と一致しません: ${attachment.fileName}`,
          },
        },
        400,
      );
    }

    // 所有者のいる文書は、この文書の使用量を含めたまま、増える分を足して確かめる。
    if (doc.owner_user_id && doc.owner_provider) {
      try {
        const violation = await checkOwnerStorageQuota(
          c.env.DB,
          { ownerProvider: doc.owner_provider, ownerUserId: doc.owner_user_id },
          { documents: 0, bytes: attachment.fileSize },
        );
        if (violation) {
          return c.json({ error: { message: violation } }, 403);
        }
      } catch (error) {
        console.error('D1保存容量集計エラー:', error);
        return c.json(
          { error: { message: 'データベースの参照に失敗しました。' } },
          500,
        );
      }
    }

    // 文書が公開中のままで、他の文書が参照するキーでも登録済みのキーでもなく、件数と合計の上限を超えない場合に限って書き込む。
    // 上限は、確認から書き込みまでの間の並行する登録を見逃さないよう、書き込みの条件にも含める。
    const keysUnused = buildR2KeysUnusedCondition(doc.id, [attachment.r2Key]);
    try {
      const result = await c.env.DB.prepare(
        `INSERT INTO attachments (
          id, document_id, file_name, file_size, mime_type, r2_key, created_at
        ) SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE ${keysUnused.sql}
          AND EXISTS (SELECT 1 FROM documents WHERE id = ? AND status = 'published')
          AND NOT EXISTS (
            SELECT 1 FROM attachments WHERE document_id = ? AND r2_key = ?
          )
          AND (SELECT COUNT(*) FROM attachments WHERE document_id = ?) < ?
          AND (
            SELECT COALESCE(SUM(file_size), 0) FROM attachments WHERE document_id = ?
          ) + ? <= ?`,
      )
        .bind(
          attachment.id,
          doc.id,
          attachment.fileName,
          attachment.fileSize,
          attachment.mimeType,
          attachment.r2Key,
          new Date().toISOString(),
          ...keysUnused.params,
          doc.id,
          doc.id,
          attachment.r2Key,
          doc.id,
          MAX_ATTACHMENTS_PER_DOCUMENT,
          doc.id,
          attachment.fileSize,
          MAX_TOTAL_FILE_SIZE,
        )
        .run();
      if (result.meta.changes === 0) {
        return c.json(
          {
            error: {
              message:
                '他の操作と競合したため、添付の登録を中止しました。再度お試しください。',
            },
          },
          409,
        );
      }
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes('UNIQUE constraint failed: attachments.id')
      ) {
        return c.json(
          { error: { message: new DuplicateAttachmentIdError().message } },
          409,
        );
      }
      console.error('D1添付登録エラー:', error);
      return c.json(
        { error: { message: 'データベースの更新に失敗しました。' } },
        500,
      );
    }

    const payload: CollabAttachmentResponse = { attachment };
    return c.json(payload, 201);
  },
);

collabRouter.get('/:id/collab', async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
    return c.json({ error: { message: 'WebSocket の接続が必要です。' } }, 426);
  }

  // 他のサイトのページからの接続を拒む。オリジンの無い要求 (CLI など) は、チケットで認可する。
  const origin = c.req.header('Origin');
  if (
    origin &&
    !resolveAllowedOrigin(origin, c.req.url, c.env.FRONTEND_ORIGIN)
  ) {
    return c.json(
      { error: { message: '許可されていないオリジンです。' } },
      403,
    );
  }

  const id = c.req.param('id');
  const ticket = c.req.query('ticket');
  // D1 を引く前に、JWT の形でないチケットを弾く。
  if (!SLUG_PATTERN.test(id) || !ticket || ticket.split('.').length !== 3) {
    return c.json(
      { error: { message: 'チケットが指定されていません。' } },
      401,
    );
  }

  let doc: Pick<
    AuthenticatedDocument,
    'id' | 'status' | 'expires_at' | 'passcode_hash' | 'content_r2_key'
  > | null;
  try {
    doc = await c.env.DB.prepare(
      `SELECT id, status, expires_at, passcode_hash, content_r2_key
       FROM documents WHERE id = ? LIMIT 1`,
    )
      .bind(id)
      .first();
  } catch (error) {
    console.error('D1ドキュメント参照エラー:', error);
    return c.json(
      { error: { message: 'データベースの参照に失敗しました。' } },
      500,
    );
  }
  if (!doc || !isCollaborative(doc, new Date())) {
    return c.json(
      { error: { message: 'ドキュメントが見つかりません。' } },
      404,
    );
  }

  try {
    const role = await verifyCollabTicket(
      c.env,
      ticket,
      doc.id,
      doc.passcode_hash,
    );
    if (!role) {
      return c.json({ error: { message: '無効なチケットです。' } }, 401);
    }
  } catch (error) {
    console.error('同時編集のチケットの検証に失敗:', error);
    return c.json(
      { error: { message: 'チケットの検証に失敗しました。' } },
      500,
    );
  }

  // 部屋が信頼する情報は、クライアントの値ではなく、ここで確かめた値で上書きする。
  // チケットを持つ接続は、`edit` と `modify` のどちらも書き込める。読み取り専用の接続は、人数の上限などの
  // 運用の判断で、ここで `1` を付ける。
  const headers = new Headers(c.req.raw.headers);
  headers.set(COLLAB_DOCUMENT_ID_HEADER, doc.id);
  headers.set(COLLAB_CONTENT_KEY_HEADER, doc.content_r2_key);
  headers.set(COLLAB_READ_ONLY_HEADER, '0');
  const stub = c.env.COLLAB_ROOM.get(c.env.COLLAB_ROOM.idFromName(doc.id));
  return stub.fetch(new Request(c.req.raw, { headers }));
});
