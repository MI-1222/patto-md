/**
 * フォルダ API のテストで使う、環境の準備と認証ヘッダーの組み立て。
 *
 * 全マイグレーションを適用した SQLite を D1 の形で包んで使う。
 */

import assert from 'node:assert/strict';
import {
  AUTH_SESSION_COOKIE_NAME,
  folderCreateResponseSchema,
  generatePat,
  hashPat,
  type OwnerProvider,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createSessionToken } from '../../src/lib/auth/session.ts';
import { foldersRouter } from '../../src/routes/folders.ts';
import type { AppEnv } from '../../src/types.ts';
import { createRoomRecorder } from './collab-room-recorder.ts';
import { createSqliteD1 } from './sqlite-d1.ts';
import { nextClientIp } from './request.ts';

/** セッションの署名に使う秘密鍵。 */
export const JWT_SECRET = 'test-jwt-secret';

/** 所有者のユーザー情報。 */
export const OWNER = { provider: 'github', providerUserId: 'owner-a' } as const;

/** 所有者以外のユーザー情報。 */
export const STRANGER = {
  provider: 'github',
  providerUserId: 'stranger',
} as const;

/** 要求の送り方の指定。 */
export interface SendOptions {
  /** 追加するヘッダー。 */
  headers?: Record<string, string>;
  /** 送信元の IP。省くと、要求ごとに別の IP を使う。 */
  ip?: string;
  /** `JSON.stringify` を通さずに送る本文。 */
  rawBody?: string;
}

/** 全マイグレーションを適用した D1 の代用品と、API を呼ぶ手段を返す。 */
export function createApi(extraEnv: Record<string, string> = {}) {
  const { db, sqlite } = createSqliteD1();
  const app = new Hono<AppEnv>();
  app.route('/api/folders', foldersRouter);
  const room = createRoomRecorder();
  const env = {
    DB: db,
    JWT_SECRET,
    COLLAB_ROOM: room.namespace,
    ...extraEnv,
  };

  const send = (
    method: string,
    path: string,
    body?: unknown,
    options: SendOptions = {},
  ) => {
    return app.request(
      path,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': options.ip ?? nextClientIp(),
          ...options.headers,
        },
        body:
          options.rawBody ??
          (body === undefined ? undefined : JSON.stringify(body)),
      },
      env,
    );
  };

  /** 指定の利用者の PAT を発行して返す。 */
  const issuePat = async (userId: string, scopes: string[]) => {
    const token = generatePat();
    sqlite
      .prepare(
        `INSERT INTO user_api_tokens
           (id, user_id, name, token_hash, token_last4, scopes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        userId,
        'テスト',
        await hashPat(token),
        token.slice(-4),
        JSON.stringify(scopes),
        new Date().toISOString(),
      );
    return token;
  };

  return { send, issuePat, sqlite, db, roomCalls: room.calls };
}

/** 指定のユーザーのセッションの Cookie ヘッダーを返す。 */
export async function sessionHeaders(user: {
  readonly provider: OwnerProvider;
  readonly providerUserId: string;
}): Promise<Record<string, string>> {
  const { token } = await createSessionToken(
    { ...user, username: user.providerUserId, avatarUrl: null },
    JWT_SECRET,
  );
  return { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` };
}

/** 所有者として、フォルダを作成して応答の本文を返す。 */
export async function createOwnedFolder(
  api: ReturnType<typeof createApi>,
  body: Record<string, unknown> = {},
) {
  const response = await api.send(
    'POST',
    '/api/folders',
    { title: '資料', slug: 'team-notes', ...body },
    { headers: await sessionHeaders(OWNER) },
  );
  assert.equal(response.status, 201);
  return folderCreateResponseSchema.parse(await response.json());
}

/** 匿名で、ランダムな URL のフォルダを作成して応答の本文を返す。 */
export async function createOwnedAnonymousFolder(
  api: ReturnType<typeof createApi>,
) {
  const response = await api.send('POST', '/api/folders', { title: '匿名' });
  assert.equal(response.status, 201);
  return folderCreateResponseSchema.parse(await response.json());
}

/** 管理用トークンの認証ヘッダーを返す。 */
export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}
