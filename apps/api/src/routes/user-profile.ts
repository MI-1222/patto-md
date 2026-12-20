/** ユーザーのプロフィール (同時編集で他の参加者に見せる表示名) 管理サブルーター。 */

import {
  RATE_LIMIT_PROFILE_UPDATE_LIMIT,
  RATE_LIMIT_PROFILE_UPDATE_WINDOW_SECONDS,
  updateUserProfileRequestSchema,
  z,
  type UserProfileResponse,
} from '@patto-md/shared';
import { Hono, type Context } from 'hono';
import { buildUserId } from '../lib/auth/pat.ts';
import { requireFrontendOrigin } from '../middlewares/origin.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import {
  authSessionMiddleware,
  requireAuthMiddleware,
} from '../middlewares/session.ts';
import type { AppEnv } from '../types.ts';

/**
 * プロフィール関連のサブルーター。
 *
 * 全エンドポイントでセッション検証を行い、ログイン中ユーザー自身の情報だけを扱う。
 */
export const userProfileRouter = new Hono<AppEnv>();

userProfileRouter.use('*', authSessionMiddleware());
userProfileRouter.use('*', requireAuthMiddleware());

/** 表示名の更新のレート制限。IP を変えて回避できないように、ユーザー単位で数える。 */
const profileUpdateRateLimit = createRateLimitMiddleware<AppEnv>({
  action: 'profile-update',
  limit: RATE_LIMIT_PROFILE_UPDATE_LIMIT,
  windowSeconds: RATE_LIMIT_PROFILE_UPDATE_WINDOW_SECONDS,
  keyGenerator: (c) => {
    const user = (c as Context<AppEnv>).get('user')!;
    return buildUserId(user.provider, user.providerUserId);
  },
});

/**
 * 自分のプロフィールの取得エンドポイント(`GET /api/user/profile`)。
 *
 * 表示名が未設定の場合は `displayName` が `null` になる。
 */
userProfileRouter.get('/', async (c) => {
  const currentUser = c.get('user')!;
  const userId = buildUserId(currentUser.provider, currentUser.providerUserId);

  let row: { display_name: string } | null;
  try {
    row = await c.env.DB.prepare(
      'SELECT display_name FROM user_profiles WHERE user_id = ?',
    )
      .bind(userId)
      .first<{ display_name: string }>();
  } catch (error) {
    console.error('D1 からのプロフィール取得に失敗しました。', error);
    return c.json(
      { error: { message: 'プロフィールの取得に失敗しました。' } },
      500,
    );
  }

  const payload: UserProfileResponse = {
    displayName: row?.display_name ?? null,
  };
  c.header('Cache-Control', 'private, no-cache, no-store');
  return c.json(payload, 200);
});

/**
 * 自分のプロフィールの更新エンドポイント(`PUT /api/user/profile`)。
 *
 * 表示名を保存する。`displayName` が `null` の場合は、設定を消して未設定に戻す。
 * 自分のフロントエンド以外からの要求は `403`、レート制限の超過は `429`、
 * 入力の検証に失敗した場合は `400` を返す。
 */
userProfileRouter.put(
  '/',
  requireFrontendOrigin(),
  profileUpdateRateLimit,
  async (c) => {
    const currentUser = c.get('user')!;
    const userId = buildUserId(
      currentUser.provider,
      currentUser.providerUserId,
    );

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { error: { message: '不正なJSON形式のリクエスト。' } },
        400,
      );
    }

    const parseResult = updateUserProfileRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return c.json(
        {
          error: {
            message: 'リクエストパラメータの検証に失敗しました。',
            details: z.flattenError(parseResult.error),
          },
        },
        400,
      );
    }

    const { displayName } = parseResult.data;
    try {
      if (displayName === null) {
        await c.env.DB.prepare('DELETE FROM user_profiles WHERE user_id = ?')
          .bind(userId)
          .run();
      } else {
        await c.env.DB.prepare(
          `INSERT INTO user_profiles (user_id, display_name, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             display_name = excluded.display_name,
             updated_at = excluded.updated_at`,
        )
          .bind(userId, displayName, new Date().toISOString())
          .run();
      }
    } catch (error) {
      console.error('D1 へのプロフィール保存に失敗しました。', error);
      return c.json(
        { error: { message: 'プロフィールの保存に失敗しました。' } },
        500,
      );
    }

    const payload: UserProfileResponse = { displayName };
    c.header('Cache-Control', 'no-store');
    return c.json(payload, 200);
  },
);
