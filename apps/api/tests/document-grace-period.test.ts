/**
 * 有効期限を過ぎた文書の、猶予の期間の検査。
 *
 * 有効期限を過ぎた文書は、一般の閲覧を即座に遮断する。猶予の期間内は、所有者と
 * フォルダ管理者に限って、文書の取得と添付の配信を許可する。猶予も過ぎた文書は、全員に遮断する。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  EXPIRATION_GRACE_PERIOD_DAYS,
  type DocumentResponse,
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { hashPasscode } from '../src/lib/passcode.ts';
import { createSessionToken } from '../src/lib/session.ts';
import { assetsRouter } from '../src/routes/assets.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

const JWT_SECRET = 'test-jwt-secret-for-grace';
const DAY_MS = 24 * 60 * 60 * 1000;

/** 現在から指定の日数だけずらした日時 (ISO 8601) を返す。 */
const daysFromNow = (days: number) =>
  new Date(Date.now() + days * DAY_MS).toISOString();

/** 文書の登録の指定。 */
interface SeedDocument {
  id: string;
  /** 有効期限までの日数。負の値は期限切れ。 */
  expiresInDays: number | null;
  folderId?: string | null;
  ownerless?: boolean;
  visibility?: 'public' | 'protected';
  imageKey?: string;
}

/** 全マイグレーションを適用した SQLite を D1 の形で包み、API と準備の手段を返す。 */
function createApi() {
  const { db, sqlite } = createSqliteD1();
  const bucket = {
    get: async () => ({
      body: 'binary',
      httpMetadata: { contentType: 'image/png' },
      httpEtag: '"etag"',
      text: async () => '# 本文',
    }),
  };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  app.route('/api/assets', assetsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET };

  const seedFolder = async (id: string, visibility: 'public' | 'protected') => {
    const editToken = generateCapabilityToken('edit');
    sqlite
      .prepare(
        `INSERT INTO folders
           (id, slug, title, visibility, passcode_hash, owner_user_id, owner_provider, edit_token_hash)
         VALUES (?, ?, ?, ?, ?, 'folder-owner', 'github', ?)`,
      )
      .run(
        id,
        `slug-${id}`,
        `フォルダ ${id}`,
        visibility,
        visibility === 'protected'
          ? await hashPasscode('folder-pass-1234')
          : null,
        await hashToken(editToken),
      );
    return { editToken };
  };

  const seedDocument = async (document: SeedDocument) => {
    const editToken = generateCapabilityToken('edit');
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, visibility, passcode_hash, content_r2_key, expires_at,
            owner_user_id, owner_provider, edit_token_hash, folder_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        document.id,
        `題名 ${document.id}`,
        document.visibility ?? 'public',
        document.visibility === 'protected'
          ? await hashPasscode('doc-pass-1234')
          : null,
        `exp-7d/uploads/${document.id}/content.md`,
        document.expiresInDays === null
          ? null
          : daysFromNow(document.expiresInDays),
        document.ownerless ? null : 'doc-owner',
        document.ownerless ? null : 'github',
        await hashToken(editToken),
        document.folderId ?? null,
      );
    if (document.imageKey) {
      sqlite
        .prepare(
          `INSERT INTO attachments (id, document_id, file_name, file_size, mime_type, r2_key)
           VALUES (?, ?, 'image.png', 10, 'image/png', ?)`,
        )
        .run(crypto.randomUUID(), document.id, document.imageKey);
    }
    return { editToken };
  };

  const issuePat = async (userId: string, scopes: string[]) => {
    const pat = generatePat();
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
        await hashPat(pat),
        pat.slice(-4),
        JSON.stringify(scopes),
        new Date().toISOString(),
      );
    return pat;
  };

  const get = (id: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents/${id}`, { headers }, env);
  const verifyPasscode = (
    id: string,
    passcode: string,
    headers: Record<string, string> = {},
  ) =>
    app.request(
      `/api/documents/${id}/verify-passcode`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ passcode }),
      },
      env,
    );
  const asset = (key: string, headers: Record<string, string> = {}) =>
    app.request(`/api/assets/${key}`, { headers }, env);

  return { seedFolder, seedDocument, issuePat, get, asset, verifyPasscode };
}

/** 指定の利用者のセッションの Cookie ヘッダーを返す。 */
async function sessionCookie(providerUserId: string) {
  const { token } = await createSessionToken(
    {
      provider: 'github',
      providerUserId,
      username: providerUserId,
      avatarUrl: null,
    },
    JWT_SECRET,
  );
  return { Cookie: `${AUTH_SESSION_COOKIE_NAME}=${token}` };
}

describe('猶予の期間内の文書の取得 (GET /api/documents/:id)', () => {
  test('一般の閲覧と文書の特権トークンの取得は、有効期限を過ぎた時点で 404 に失敗。', async () => {
    const api = createApi();
    const doc = await api.seedDocument({
      id: 'docGrace0001',
      expiresInDays: -1,
    });
    assert.equal((await api.get('docGrace0001')).status, 404);
    assert.equal(
      (
        await api.get('docGrace0001', {
          Authorization: `Bearer ${doc.editToken}`,
        })
      ).status,
      404,
    );
    assert.equal(
      (await api.get('docGrace0001', await sessionCookie('stranger'))).status,
      404,
    );
  });

  test('所有者のセッションによる猶予内の文書の取得に成功。猶予の終わりを含め、共有キャッシュに残さない。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docGrace0001', expiresInDays: -1 });
    const res = await api.get('docGrace0001', await sessionCookie('doc-owner'));
    assert.equal(res.status, 200);
    assert.equal(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    const body = (await res.json()) as DocumentResponse;
    assert.equal(body.content, '# 本文');
    const graceEndsMs = new Date(body.graceEndsAt ?? '').getTime();
    const expectedMs =
      new Date(body.expiresAt ?? '').getTime() +
      EXPIRATION_GRACE_PERIOD_DAYS * DAY_MS;
    assert.equal(graceEndsMs, expectedMs);
  });

  test('有効期限内の文書の応答は、猶予の終わりを含まない。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docActive001', expiresInDays: 3 });
    const res = await api.get('docActive001', await sessionCookie('doc-owner'));
    assert.equal(res.status, 200);
    const body = (await res.json()) as DocumentResponse;
    assert.ok(!('graceEndsAt' in body));
  });

  test('所有者の PAT による猶予内の文書の取得は、documents:read があれば成功し、無ければ失敗。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docGrace0001', expiresInDays: -1 });
    const readPat = await api.issuePat('github:doc-owner', ['documents:read']);
    const writePat = await api.issuePat('github:doc-owner', [
      'documents:write',
    ]);
    assert.equal(
      (await api.get('docGrace0001', { Authorization: `Bearer ${readPat}` }))
        .status,
      200,
    );
    assert.equal(
      (await api.get('docGrace0001', { Authorization: `Bearer ${writePat}` }))
        .status,
      404,
    );
  });

  test('フォルダ管理者による猶予内の文書の取得に成功。管理者でなければ 404 に失敗。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public');
    await api.seedDocument({
      id: 'docInFolder1',
      expiresInDays: -2,
      folderId: 'f1',
      ownerless: true,
    });
    const ownerPat = await api.issuePat('github:folder-owner', [
      'documents:read',
    ]);
    for (const headers of [
      { Authorization: `Bearer ${folder.editToken}` },
      await sessionCookie('folder-owner'),
      { Authorization: `Bearer ${ownerPat}` },
    ]) {
      assert.equal((await api.get('docInFolder1', headers)).status, 200);
    }
    assert.equal(
      (await api.get('docInFolder1', await sessionCookie('stranger'))).status,
      404,
    );
    assert.equal((await api.get('docInFolder1')).status, 404);
  });

  test('猶予の終わりの前後の取得は、7 日の 1 分前に成功し、1 分後に 404 で失敗。', async () => {
    const api = createApi();
    const minuteDays = 1 / (24 * 60);
    await api.seedDocument({
      id: 'docBeforeEnd',
      expiresInDays: -(EXPIRATION_GRACE_PERIOD_DAYS - minuteDays),
    });
    await api.seedDocument({
      id: 'docAfterEnd1',
      expiresInDays: -(EXPIRATION_GRACE_PERIOD_DAYS + minuteDays),
    });
    const owner = await sessionCookie('doc-owner');
    assert.equal((await api.get('docBeforeEnd', owner)).status, 200);
    assert.equal((await api.get('docAfterEnd1', owner)).status, 404);
  });

  test('documents:read を持つ他人の PAT による猶予内の文書の取得は 404 で失敗。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docGrace0001', expiresInDays: -1 });
    const strangerPat = await api.issuePat('github:stranger', [
      'documents:read',
    ]);
    assert.equal(
      (
        await api.get('docGrace0001', {
          Authorization: `Bearer ${strangerPat}`,
        })
      ).status,
      404,
    );
  });

  test('猶予も過ぎた文書の取得は、所有者とフォルダ管理者でも 404 に失敗。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public');
    await api.seedDocument({
      id: 'docPurged001',
      expiresInDays: -(EXPIRATION_GRACE_PERIOD_DAYS + 1),
      folderId: 'f1',
    });
    for (const headers of [
      await sessionCookie('doc-owner'),
      { Authorization: `Bearer ${folder.editToken}` },
    ]) {
      assert.equal((await api.get('docPurged001', headers)).status, 404);
    }
  });

  test('パスコード保護のフォルダの猶予内の文書は、認証が無ければ 401 ではなく 404 で、存在を知らせない。', async () => {
    const api = createApi();
    await api.seedFolder('prt', 'protected');
    await api.seedDocument({
      id: 'docInProtect',
      expiresInDays: -1,
      folderId: 'prt',
    });
    const res = await api.get('docInProtect');
    assert.equal(res.status, 404);
    assert.ok(!(await res.text()).includes('フォルダ'));
  });
});

describe('猶予の期間内の保護された文書', () => {
  test('文書自身がパスコード保護なら、所有者の取得に成功し、フォルダ管理者は有効期限内と同じく 401 で失敗。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public');
    await api.seedDocument({
      id: 'docProtect01',
      expiresInDays: -1,
      folderId: 'f1',
      visibility: 'protected',
    });
    const owner = await api.get(
      'docProtect01',
      await sessionCookie('doc-owner'),
    );
    assert.equal(owner.status, 200);
    const admin = await api.get('docProtect01', {
      Authorization: `Bearer ${folder.editToken}`,
    });
    assert.equal(admin.status, 401);
  });

  test('猶予内のパスコード保護の文書は、フォルダ管理者がパスコードを照合すれば取得に成功。一般の照合は 404 で失敗。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public');
    await api.seedDocument({
      id: 'docProtect01',
      expiresInDays: -1,
      folderId: 'f1',
      visibility: 'protected',
    });
    const anonymous = await api.verifyPasscode('docProtect01', 'doc-pass-1234');
    assert.equal(anonymous.status, 404);
    const admin = { Authorization: `Bearer ${folder.editToken}` };
    const verified = await api.verifyPasscode(
      'docProtect01',
      'doc-pass-1234',
      admin,
    );
    assert.equal(verified.status, 200);
    const cookie = (verified.headers.get('Set-Cookie') ?? '').split(';')[0];
    const res = await api.get('docProtect01', { ...admin, Cookie: cookie });
    assert.equal(res.status, 200);
  });

  test('猶予も過ぎた文書のパスコードの照合は、所有者でも 404 で失敗。', async () => {
    const api = createApi();
    await api.seedDocument({
      id: 'docPurged001',
      expiresInDays: -(EXPIRATION_GRACE_PERIOD_DAYS + 1),
      visibility: 'protected',
    });
    const res = await api.verifyPasscode(
      'docPurged001',
      'doc-pass-1234',
      await sessionCookie('doc-owner'),
    );
    assert.equal(res.status, 404);
  });

  test('所有者のいない文書は、特権トークンの取得に失敗し、フォルダ管理者の取得に成功。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public');
    const doc = await api.seedDocument({
      id: 'docOwnerless',
      expiresInDays: -1,
      folderId: 'f1',
      ownerless: true,
    });
    assert.equal(
      (
        await api.get('docOwnerless', {
          Authorization: `Bearer ${doc.editToken}`,
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await api.get('docOwnerless', {
          Authorization: `Bearer ${folder.editToken}`,
        })
      ).status,
      200,
    );
  });
});

describe('猶予の期間内の文書の添付 (GET /api/assets/:key)', () => {
  const IMAGE_KEY = 'exp-7d/uploads/uuid-grace/image.png';

  test('所有者とフォルダ管理者への配信に成功し、共有キャッシュに残さない。一般には 404 に失敗。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public');
    await api.seedDocument({
      id: 'docGrace0001',
      expiresInDays: -1,
      folderId: 'f1',
      imageKey: IMAGE_KEY,
    });
    for (const headers of [
      await sessionCookie('doc-owner'),
      { Authorization: `Bearer ${folder.editToken}` },
    ]) {
      const res = await api.asset(IMAGE_KEY, headers);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
    }
    assert.equal((await api.asset(IMAGE_KEY)).status, 404);
    assert.equal(
      (await api.asset(IMAGE_KEY, await sessionCookie('stranger'))).status,
      404,
    );
  });

  test('所有者の PAT による添付の配信は、documents:read があれば成功し、無ければ失敗。', async () => {
    const api = createApi();
    await api.seedDocument({
      id: 'docGrace0001',
      expiresInDays: -1,
      imageKey: IMAGE_KEY,
    });
    const readPat = await api.issuePat('github:doc-owner', ['documents:read']);
    const writePat = await api.issuePat('github:doc-owner', [
      'documents:write',
    ]);
    assert.equal(
      (await api.asset(IMAGE_KEY, { Authorization: `Bearer ${readPat}` }))
        .status,
      200,
    );
    assert.equal(
      (await api.asset(IMAGE_KEY, { Authorization: `Bearer ${writePat}` }))
        .status,
      404,
    );
  });

  test('パスコード保護のフォルダの猶予内の添付は、一般には 401 ではなく 404 で失敗。', async () => {
    const api = createApi();
    await api.seedFolder('prt', 'protected');
    await api.seedDocument({
      id: 'docInProtect',
      expiresInDays: -1,
      folderId: 'prt',
      imageKey: IMAGE_KEY,
    });
    assert.equal((await api.asset(IMAGE_KEY)).status, 404);
    assert.equal(
      (await api.asset(IMAGE_KEY, await sessionCookie('doc-owner'))).status,
      200,
    );
  });

  test('猶予も過ぎた文書の添付は、所有者でも 404 に失敗。', async () => {
    const api = createApi();
    await api.seedDocument({
      id: 'docPurged001',
      expiresInDays: -(EXPIRATION_GRACE_PERIOD_DAYS + 1),
      imageKey: IMAGE_KEY,
    });
    assert.equal(
      (await api.asset(IMAGE_KEY, await sessionCookie('doc-owner'))).status,
      404,
    );
  });

  test('同じキーを持つ文書が猶予内と有効期限内にある場合、有効期限内の文書を選び、一般への配信に成功。', async () => {
    const api = createApi();
    await api.seedDocument({
      id: 'docGrace0001',
      expiresInDays: -1,
      imageKey: IMAGE_KEY,
    });
    await api.seedDocument({
      id: 'docActive001',
      expiresInDays: 3,
      imageKey: IMAGE_KEY,
    });
    assert.equal((await api.asset(IMAGE_KEY)).status, 200);
  });

  test('同じキーを持つ文書が猶予内と無期限にある場合、無期限の文書を選び、一般への配信に成功。', async () => {
    const api = createApi();
    await api.seedDocument({
      id: 'docGrace0001',
      expiresInDays: -1,
      imageKey: IMAGE_KEY,
    });
    await api.seedDocument({
      id: 'docPermanent',
      expiresInDays: null,
      imageKey: IMAGE_KEY,
    });
    assert.equal((await api.asset(IMAGE_KEY)).status, 200);
  });

  test('有効期限内の文書の添付の配信は、従来どおり誰にでも成功。', async () => {
    const api = createApi();
    await api.seedDocument({
      id: 'docActive001',
      expiresInDays: 3,
      imageKey: IMAGE_KEY,
    });
    assert.equal((await api.asset(IMAGE_KEY)).status, 200);
  });
});
