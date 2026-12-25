/**
 * 文書の所有者の照会 (`GET /api/documents/:id/ownership`) の検査。
 *
 * Web が、トークンを持たないログイン中の所有者に、編集の権限を与えるかを決める口である。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
  documentOwnershipResponseSchema,
  type AuthUser,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { documentsRouter } from '../src/routes/documents/index.ts';
import type { AppEnv } from '../src/types.ts';
import { freezeDateNow } from './helpers/clock.ts';

/** 存在する文書の ID。 */
const DOCUMENT_ID = 'AbCdEf123456';

/** テスト用の署名鍵。 */
const SECRET = 'test-jwt-secret-key-32-chars-long!!';

/** 文書の所有者。 */
const OWNER: AuthUser = {
  provider: 'github',
  providerUserId: 'gh-owner-1',
  username: 'owner',
  avatarUrl: null,
};

/** 所有者と同じ ID で、プロバイダだけが異なるユーザー。 */
const SAME_ID_OTHER_PROVIDER: AuthUser = {
  ...OWNER,
  provider: 'discord',
};

/** 所有者とは別のユーザー。 */
const OTHER_USER: AuthUser = {
  provider: 'github',
  providerUserId: 'gh-other-2',
  username: 'other',
  avatarUrl: null,
};

/** 試験ごとに IP が重ならないようにするための連番。 */
let testNumber = 0;

/** 文書の行の一部。 */
interface DocumentRow {
  status: string;
  owner_user_id: string | null;
  owner_provider: string | null;
}

/** 所有者の GitHub ユーザーが持つ、公開中の文書の行。 */
const OWNED_ROW: DocumentRow = {
  status: 'published',
  owner_user_id: OWNER.providerUserId,
  owner_provider: OWNER.provider,
};

/**
 * 文書の行を返す D1 で、所有者の照会を呼ぶ手段を返す。
 *
 * @param row - D1 が返す文書の行。`null` は文書が無いことを表す。
 * @returns 要求を送る関数と、D1 に渡った SQL の一覧。
 */
function createClient(row: DocumentRow | null) {
  testNumber += 1;
  const ip = `203.0.113.${testNumber}`;
  const queries: string[] = [];
  const db = {
    prepare: (query: string) => {
      queries.push(query);
      const statement = {
        bind: () => statement,
        first: async () => row,
      };
      return statement;
    },
  } as unknown as D1Database;

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);

  const get = async (user: AuthUser | null, id: string = DOCUMENT_ID) => {
    const headers: Record<string, string> = { 'cf-connecting-ip': ip };
    if (user) {
      const { token } = await createSessionToken(user, SECRET);
      headers.Cookie = `${AUTH_SESSION_COOKIE_NAME}=${token}`;
    }
    return app.request(`/api/documents/${id}/ownership`, { headers }, {
      DB: db,
      JWT_SECRET: SECRET,
    } as unknown as AppEnv['Bindings']);
  };

  return { get, queries };
}

describe('文書の所有者の照会', () => {
  test('所有者のセッションには、isOwner が true の応答を、共有キャッシュへ保存させずに返す。', async () => {
    const { get } = createClient(OWNED_ROW);

    const res = await get(OWNER);

    assert.strictEqual(res.status, 200);
    assert.match(res.headers.get('Cache-Control') ?? '', /no-store/);
    const body = documentOwnershipResponseSchema.parse(await res.json());
    assert.deepStrictEqual(body, { isOwner: true });
  });

  test('所有者以外のログイン中のユーザーと、同じ ID で異なるプロバイダのユーザーには、isOwner が false。', async () => {
    const { get } = createClient(OWNED_ROW);

    for (const user of [OTHER_USER, SAME_ID_OTHER_PROVIDER]) {
      const res = await get(user);
      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(await res.json(), { isOwner: false });
    }
  });

  test('未ログインには、isOwner が false。D1 は参照しない。', async () => {
    const { get, queries } = createClient(OWNED_ROW);

    const res = await get(null);

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(await res.json(), { isOwner: false });
    assert.strictEqual(queries.length, 0);
  });

  test('所有者の無い文書には、ログイン中のユーザーでも isOwner が false。', async () => {
    const { get } = createClient({
      status: 'published',
      owner_user_id: null,
      owner_provider: null,
    });

    const res = await get(OWNER);

    assert.deepStrictEqual(await res.json(), { isOwner: false });
  });

  test('存在しない文書と、削除済みの文書は 404。', async () => {
    for (const row of [null, { ...OWNED_ROW, status: 'deleted' }]) {
      const { get } = createClient(row);
      const res = await get(OWNER);
      assert.strictEqual(res.status, 404);
    }
  });

  test('形式が不正な ID は、D1 を参照せずに 404。', async () => {
    const { get, queries } = createClient(OWNED_ROW);

    const res = await get(OWNER, 'bad-id');

    assert.strictEqual(res.status, 404);
    assert.strictEqual(queries.length, 0);
  });

  test('上限を超えた要求を 429 で拒否。', async (t) => {
    freezeDateNow(t);
    const { get } = createClient(OWNED_ROW);

    for (let count = 0; count < RATE_LIMIT_DOCUMENT_VIEW_LIMIT; count++) {
      assert.strictEqual((await get(OWNER)).status, 200, `${count + 1} 回目`);
    }

    assert.strictEqual((await get(OWNER)).status, 429);
  });
});
