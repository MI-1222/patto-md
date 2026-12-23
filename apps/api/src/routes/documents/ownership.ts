/**
 * 所有者の照会 (`GET /:id/ownership`) のルーター。
 *
 * @module
 */

import {
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
  RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
  type DocumentOwnershipResponse,
  SLUG_PATTERN,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { hasCloudflareClientIp } from '../../lib/http/client-ip.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';
import { resolveSessionUser } from '../../lib/auth/request-user.ts';
import { respondDatabaseError, errorBody } from '../../lib/http/responses.ts';
import { isOwnedBy } from '../../lib/auth/ownership.ts';

/**
 * 所有者の照会 (`GET /api/documents/:id/ownership`) のルーター。
 *
 * 要求のセッション (Cookie) のユーザーが、文書の所有者であるかを返す。
 * トークンを持たない端末で、ログイン中の所有者に編集の権限を与えるかを、Web が決めるために使う。
 * 未ログイン、所有者の無い文書、所有者以外は `isOwner: false` を返す。
 * 所有者はプロバイダとプロバイダ側のユーザー ID の両方が一致する場合に限る。
 * セッションごとに結果が変わるため、共有キャッシュには保存させない。
 * 存在しない文書と削除済みの文書は 404 を返す。
 * IP 単位のレートリミット (閲覧とは別の枠) は、`cf-connecting-ip` を持つ要求だけを数える。
 */
export const ownershipRouter = new Hono<AppEnv>();

// 閲覧と同じく、`cf-connecting-ip` を持つ要求 (ブラウザからの呼び出し) だけを数える。
// 数える枠は閲覧とは分け、閲覧の回数を所有者の照会で使い切らないようにする。
ownershipRouter.get(
  '/:id/ownership',
  createRateLimitMiddleware({
    action: 'document-ownership',
    limit: RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

ownershipRouter.get('/:id/ownership', async (c) => {
  c.header('Cache-Control', 'private, no-cache, no-store');
  const id = c.req.param('id');
  if (!id || !SLUG_PATTERN.test(id)) {
    return c.json(errorBody('ドキュメントが見つかりません。'), 404);
  }

  const sessionUser = await resolveSessionUser(c);
  if (!sessionUser) {
    const body: DocumentOwnershipResponse = { isOwner: false };
    return c.json(body, 200);
  }

  let doc: {
    status: string;
    owner_user_id: string | null;
    owner_provider: string | null;
  } | null = null;
  try {
    doc = await c.env.DB.prepare(
      'SELECT status, owner_user_id, owner_provider FROM documents WHERE id = ? LIMIT 1',
    )
      .bind(id)
      .first();
  } catch (error) {
    console.error('D1所有者照会クエリエラー:', error);
    return respondDatabaseError(c);
  }

  if (!doc || doc.status === 'deleted') {
    return c.json(errorBody('ドキュメントが見つかりません。'), 404);
  }

  const body: DocumentOwnershipResponse = {
    isOwner:
      doc.owner_user_id !== null &&
      doc.owner_provider !== null &&
      isOwnedBy(doc, sessionUser),
  };
  return c.json(body, 200);
});
