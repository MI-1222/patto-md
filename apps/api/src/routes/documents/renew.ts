/**
 * 文書の再公開 (`POST /:id/renew`) のルーター。
 */

import {
  documentRenewRequestSchema,
  MAX_SINGLE_FILE_SIZE,
  RATE_LIMIT_DOCUMENT_RENEW_LIMIT,
  RATE_LIMIT_DOCUMENT_RENEW_WINDOW_SECONDS,
  type DocumentRenewResponse,
  z,
} from '@patto-md/shared';
import { Hono } from 'hono';
import {
  COLLAB_ACTIVE_MESSAGE,
  isCollabLeaseActive,
} from '../../collab/collab-lease.ts';
import { NEVER_EXPIRATION_OWNER_REQUIRED_MESSAGE } from '../../lib/policy/expiration-policy.ts';
import { renewDocument } from '../../lib/documents/renew.ts';
import { createDocumentAuthMiddleware } from '../../middlewares/auth.ts';
import { createEditScopeMiddleware } from '../../middlewares/edit-scope.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';
import { respondIfStorageQuotaExceeded } from './shared.ts';

export const renewRouter = new Hono<AppEnv>();

/**
 * ドキュメント再公開および有効期限延長エンドポイント(`POST /api/documents/:id/renew`)。
 *
 * 特権 `edit` トークン保持者のみ実行可能。
 * 現在時刻を起点に指定プリセットから有効期限を再計算し、`status = 'published'` に復帰させる。
 * R2 上の Markdown 本文および添付アセットをコピーして起算日(Creation Time)を更新する。
 * 有効期限のプレフィックスが変わるオブジェクトは新しいキーへコピーし(添付が移る場合は本文も移す)、
 * 本文中の画像参照 URL (`/api/assets/...`) を新キーへ一括置換した上で、D1 のドキュメント情報および添付キーをアトミックに更新する。
 * 旧キーの実体は D1 の更新後に削除し、いずれかの文書が参照するキーは残す。削除の失敗は応答に影響しない。
 *
 * 本文か添付の実体が無い場合は 410、処理中に文書が変更された場合は 409 を返す。
 * OGP 画像は本文から再生成できる派生物のため、実体が無い場合は再公開を止めず、画像だけを外す。
 * 本文が上限を超える場合 (画像の URL の置換で超える場合を含む) は、何も書き込まずに 413 を返す。
 * 所有者のいない文書を無期限 (`never`) へ再公開する要求は、何も書き込まずに 403 を返す。
 * いずれの場合も D1 は変更せず、旧キーを削除しない。中止した場合は、この要求が作ったコピー先を削除する。
 * `permanent/` に置かれたままの添付は書き直さず、キーが変わらない添付の D1 の行も更新しない。
 * リビジョンの本文も、添付と同じ規則で新しいプレフィックスへ移す。実体の無いリビジョンは、再公開を止めずに、そのまま残す。
 * 過去のリビジョンの本文中の画像の URL は、書き換えない。
 */
renewRouter.post(
  '/:id/renew',
  createRateLimitMiddleware({
    action: 'document-renew',
    limit: RATE_LIMIT_DOCUMENT_RENEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_RENEW_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('edit'),
  createEditScopeMiddleware(),
  async (c) => {
    const authDoc = c.get('authDoc')!;
    const id = authDoc.id;

    // 再公開は、有効期限の変更で本文のキーを付け替えるため、同時編集中は断る。
    if (isCollabLeaseActive(authDoc.collab_until)) {
      return c.json({ error: { message: COLLAB_ACTIVE_MESSAGE } }, 409);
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

    const parsed = documentRenewRequestSchema.safeParse(rawBody);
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

    const { expiration } = parsed.data;

    // 匿名の文書を無期限にすると、R2 のライフサイクルで消えなくなる。
    // 編集用トークンを持っていても、文書をアカウントに保存してからに限る。
    if (expiration === 'never' && !authDoc.owner_user_id) {
      return c.json(
        { error: { message: NEVER_EXPIRATION_OWNER_REQUIRED_MESSAGE } },
        403,
      );
    }

    const outcome = await renewDocument(
      c.env,
      authDoc,
      expiration,
      (owner, addition, excludeDocumentId) =>
        respondIfStorageQuotaExceeded(c, owner, addition, excludeDocumentId),
    );
    switch (outcome.kind) {
      case 'source-missing':
        return c.json(
          {
            error: {
              message: '再公開に必要なファイルがストレージに存在しません。',
            },
          },
          410,
        );
      case 'conflict':
        return c.json(
          {
            error: {
              message:
                '他の操作と競合したため、再公開を中止しました。再度お試しください。',
            },
          },
          409,
        );
      case 'content-too-large':
        return c.json(
          {
            error: {
              message: `本文が上限 (${MAX_SINGLE_FILE_SIZE / (1024 * 1024)}MB) を超えるため、再公開できません。`,
            },
          },
          413,
        );
      case 'quota-rejected':
        return outcome.response;
      case 'failed':
        return c.json(
          {
            error: {
              message: 'データベースまたはストレージの更新に失敗しました。',
            },
          },
          500,
        );
      case 'renewed':
        break;
    }

    c.header('Cache-Control', 'no-store');

    const responsePayload: DocumentRenewResponse = {
      id,
      url: `/p/${id}`,
      expiresAt: outcome.expiresAt,
      updatedAt: outcome.updatedAt,
    };

    return c.json(responsePayload, 200);
  },
);
