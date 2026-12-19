/**
 * 文書の同時編集の入口。
 *
 * チケットの発行 (`POST /:id/collab/ticket`) で既存の認可を確かめ、WebSocket の昇格 (`GET /:id/collab`) では
 * チケットを検証して、文書ごとの Durable Object (`CollabRoom`) へ要求を渡す。
 */

import { SLUG_PATTERN } from '@patto-md/shared';
import { Hono } from 'hono';
import {
  COLLAB_BASE_UPDATED_AT_HEADER,
  COLLAB_CONTENT_KEY_HEADER,
  COLLAB_DOCUMENT_ID_HEADER,
  COLLAB_READ_ONLY_HEADER,
} from '../collab/durable-object.ts';
import { createCollabTicket, verifyCollabTicket } from '../lib/collab-ticket.ts';
import { resolveAllowedOrigin } from '../lib/cors.ts';
import { resolveDocumentViewAccess } from '../lib/document-view-access.ts';
import { createDocumentAuthMiddleware } from '../middlewares/auth.ts';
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
      return c.json(
        { error: { message: '閲覧の認証が必要です。' } },
        403,
      );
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

collabRouter.get('/:id/collab', async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
    return c.json(
      { error: { message: 'WebSocket の接続が必要です。' } },
      426,
    );
  }

  // 他のサイトのページからの接続を拒む。オリジンの無い要求 (CLI など) は、チケットで認可する。
  const origin = c.req.header('Origin');
  if (
    origin &&
    !resolveAllowedOrigin(origin, c.req.url, c.env.FRONTEND_ORIGIN)
  ) {
    return c.json({ error: { message: '許可されていないオリジンです。' } }, 403);
  }

  const id = c.req.param('id');
  const ticket = c.req.query('ticket');
  // D1 を引く前に、JWT の形でないチケットを弾く。
  if (!SLUG_PATTERN.test(id) || !ticket || ticket.split('.').length !== 3) {
    return c.json({ error: { message: 'チケットが指定されていません。' } }, 401);
  }

  let doc: Pick<
    AuthenticatedDocument,
    | 'id'
    | 'status'
    | 'expires_at'
    | 'passcode_hash'
    | 'content_r2_key'
    | 'updated_at'
  > | null;
  try {
    doc = await c.env.DB.prepare(
      `SELECT id, status, expires_at, passcode_hash, content_r2_key, updated_at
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
    return c.json({ error: { message: 'ドキュメントが見つかりません。' } }, 404);
  }

  try {
    const role = await verifyCollabTicket(
      c.env,
      ticket,
      doc.id,
      doc.passcode_hash,
    );
    if (!role) {
      return c.json(
        { error: { message: '無効なチケットです。' } },
        401,
      );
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
  headers.set(COLLAB_BASE_UPDATED_AT_HEADER, doc.updated_at);
  headers.set(COLLAB_CONTENT_KEY_HEADER, doc.content_r2_key);
  headers.set(COLLAB_READ_ONLY_HEADER, '0');
  const stub = c.env.COLLAB_ROOM.get(c.env.COLLAB_ROOM.idFromName(doc.id));
  return stub.fetch(new Request(c.req.raw, { headers }));
});
