/**
 * 登録 (`POST /api/documents`) の、フォルダへの所属とタグの検査。
 *
 * フォルダの管理者は常に投稿でき、それ以外はフォルダが投稿を受け付けている場合に限る。
 * パスコード保護のフォルダは、管理者以外にフォルダの閲覧認証も要る。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  type DocumentCommitResponse,
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
  MAX_TAGS_PER_DOCUMENT,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE } from '../src/lib/policy/expiration-policy.ts';
import { hashPasscode } from '../src/lib/auth/passcode.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import {
  buildFolderPasscodeSetCookieHeader,
  createViewToken,
  getFolderViewSubject,
  resolveViewTokenSecret,
} from '../src/lib/auth/view-token.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';
import { insertTopLevelFolder } from './helpers/folder-rows.ts';

const JWT_SECRET = 'test-jwt-secret-for-commit-folder';

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

type FolderVisibility = 'public' | 'unlisted' | 'protected';

/** 全マイグレーションを適用した SQLite を D1 の形で包み、登録を要求する手段を返す。 */
function createApi() {
  const { db, sqlite } = createSqliteD1();
  const state = { headCount: 0 };
  const bucket = {
    head: async () => {
      state.headCount++;
      return { size: 100, httpMetadata: { contentType: 'text/markdown' } };
    },
  };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET };

  /** フォルダを登録して、パスコードのハッシュと管理用トークンを返す。 */
  const seedFolder = async (
    id: string,
    visibility: FolderVisibility,
    acceptSubmissions: boolean,
  ) => {
    const passcodeHash =
      visibility === 'protected'
        ? await hashPasscode('folder-pass-1234')
        : null;
    const editToken = generateCapabilityToken('edit');
    insertTopLevelFolder(sqlite, {
      id,
      slug: `slug-${id}`,
      title: 'フォルダ',
      visibility,
      passcodeHash,
      acceptSubmissions,
      ownerUserId: 'folder-owner',
      ownerProvider: 'github',
      editTokenHash: await hashToken(editToken),
    });
    return { passcodeHash: passcodeHash ?? '', editToken };
  };

  /** 指定のフォルダとタグで、本文だけの文書を登録する。 */
  const commit = (
    extra: Record<string, unknown>,
    headers: Record<string, string> = {},
  ) => {
    clientNumber++;
    return app.request(
      '/api/documents',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `198.18.${(clientNumber >> 8) & 255}.${clientNumber & 255}`,
          ...headers,
        },
        body: JSON.stringify({
          title: 'フォルダの検査',
          contentR2Key: `exp-7d/uploads/${crypto.randomUUID()}/content.md`,
          attachments: [],
          expiration: '7days',
          ...extra,
        }),
      },
      env,
    );
  };

  /** 登録した文書のフォルダ ID を返す。 */
  const folderOf = (id: string) =>
    (
      sqlite
        .prepare('SELECT folder_id FROM documents WHERE id = ?')
        .get(id) as {
        folder_id: string | null;
      }
    ).folder_id;

  /** 登録した文書のタグを返す。 */
  const tagsOf = (id: string) =>
    sqlite
      .prepare(
        'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
      )
      .all(id)
      .map((row) => String(row.tag));

  /** 登録した文書の所有者のユーザー識別子を返す。 */
  const ownerOf = (id: string) =>
    (
      sqlite
        .prepare('SELECT owner_user_id FROM documents WHERE id = ?')
        .get(id) as { owner_user_id: string | null }
    ).owner_user_id;

  /** 登録した文書の有効期限を返す。 */
  const expiresAtOf = (id: string) =>
    (
      sqlite
        .prepare('SELECT expires_at FROM documents WHERE id = ?')
        .get(id) as { expires_at: string | null }
    ).expires_at;

  const setTagLimit = (folderId: string, tagLimit: number | null) =>
    sqlite
      .prepare('UPDATE folders SET tag_limit = ? WHERE id = ?')
      .run(tagLimit, folderId);

  const documentCount = () =>
    Number(sqlite.prepare('SELECT COUNT(*) AS n FROM documents').get()?.n);

  /** 指定の利用者の PAT を発行して返す。 */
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

  return {
    commit,
    seedFolder,
    folderOf,
    tagsOf,
    ownerOf,
    expiresAtOf,
    documentCount,
    state,
    issuePat,
    setTagLimit,
  };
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

describe('登録のタグ', () => {
  test('タグを付けた文書の登録に成功。正規化して重複を除く。', async () => {
    const api = createApi();
    const res = await api.commit({ tags: ['Memo', 'memo', '設計'] });
    assert.equal(res.status, 201);
    const body = (await res.json()) as DocumentCommitResponse;
    assert.deepEqual(api.tagsOf(body.id), ['memo', '設計']);
    assert.equal(api.folderOf(body.id), null);
  });

  test('上限の件数のタグを付けた文書の登録に成功。', async () => {
    const api = createApi();
    const tags = Array.from(
      { length: MAX_TAGS_PER_DOCUMENT },
      (_, i) => `tag${i}`,
    );
    const res = await api.commit({ tags });
    assert.equal(res.status, 201);
    const body = (await res.json()) as DocumentCommitResponse;
    assert.equal(api.tagsOf(body.id).length, MAX_TAGS_PER_DOCUMENT);
  });

  test('不正なタグと、件数を超えるタグの登録に失敗。', async () => {
    const api = createApi();
    assert.equal((await api.commit({ tags: ['a b'] })).status, 400);
    assert.equal((await api.commit({ tags: ['(draft)'] })).status, 400);
    assert.equal((await api.commit({ tags: ['a|b'] })).status, 400);
    assert.equal((await api.commit({ tags: ['-draft'] })).status, 400);
    const many = Array.from(
      { length: MAX_TAGS_PER_DOCUMENT + 1 },
      (_, i) => `tag${i}`,
    );
    assert.equal((await api.commit({ tags: many })).status, 400);
    assert.equal(api.documentCount(), 0);
  });
});

describe('登録のフォルダ', () => {
  test('投稿を受け付ける公開のフォルダへ、匿名で登録に成功。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public', true);
    const res = await api.commit({ folderId: 'pub' });
    assert.equal(res.status, 201);
    const body = (await res.json()) as DocumentCommitResponse;
    assert.equal(api.folderOf(body.id), 'pub');
  });

  test('存在しないフォルダへの登録は 404。R2 を確認しない。', async () => {
    const api = createApi();
    const res = await api.commit({ folderId: 'missing' });
    assert.equal(res.status, 404);
    assert.equal(api.state.headCount, 0);
    assert.equal(api.documentCount(), 0);
  });

  test('投稿を受け付けないフォルダへの、管理者以外の登録に失敗。R2 を確認しない。', async () => {
    const api = createApi();
    await api.seedFolder('closed', 'public', false);
    const strangerHeaders = await sessionCookie('stranger');
    for (const headers of [{}, strangerHeaders]) {
      const res = await api.commit({ folderId: 'closed' }, headers);
      assert.equal(res.status, 403);
    }
    assert.equal(api.state.headCount, 0);
    assert.equal(api.documentCount(), 0);
  });

  test('投稿を受け付けないフォルダへも、管理者は登録に成功。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('closed', 'public', false);
    for (const headers of [
      await sessionCookie('folder-owner'),
      { Authorization: `Bearer ${folder.editToken}` },
    ]) {
      const res = await api.commit({ folderId: 'closed' }, headers);
      assert.equal(res.status, 201);
    }
    assert.equal(api.documentCount(), 2);
  });

  test('投稿を受け付けないフォルダへ、ログイン済みの管理者が無期限で登録に成功。所有者は管理者になる。', async () => {
    const api = createApi();
    await api.seedFolder('closed', 'public', false);
    const pat = await api.issuePat('github:folder-owner', ['documents:write']);
    for (const headers of [
      await sessionCookie('folder-owner'),
      { Authorization: `Bearer ${pat}` },
    ]) {
      const res = await api.commit(
        {
          folderId: 'closed',
          expiration: 'never',
          contentR2Key: `permanent/uploads/${crypto.randomUUID()}/content.md`,
        },
        headers,
      );
      assert.equal(res.status, 201);
      const body = (await res.json()) as { id: string };
      assert.equal(api.ownerOf(body.id), 'folder-owner');
      assert.equal(api.expiresAtOf(body.id), null);
      assert.equal(api.folderOf(body.id), 'closed');
    }
  });

  test('管理用トークンだけの匿名の要求は、無期限での登録に失敗。R2 を確認しない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('closed', 'public', false);
    const never = {
      folderId: 'closed',
      expiration: 'never',
      contentR2Key: `permanent/uploads/${crypto.randomUUID()}/content.md`,
    };
    const res = await api.commit(never, {
      Authorization: `Bearer ${folder.editToken}`,
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as { error: { message: string } };
    assert.equal(body.error.message, NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE);
    assert.equal(api.state.headCount, 0);
    assert.equal(api.documentCount(), 0);
  });

  test('パスコード保護のフォルダへは、閲覧認証が無いと登録に失敗。', async () => {
    const api = createApi();
    await api.seedFolder('prt', 'protected', true);
    const res = await api.commit({ folderId: 'prt' });
    assert.equal(res.status, 401);
    assert.equal(api.state.headCount, 0);
  });

  test('パスコード保護のフォルダへ、閲覧トークンの Cookie で登録に成功。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('prt', 'protected', true);
    const { token } = await createViewToken(
      getFolderViewSubject('prt'),
      resolveViewTokenSecret({ JWT_SECRET }, folder.passcodeHash),
    );
    const cookie = buildFolderPasscodeSetCookieHeader('prt', token).split(
      ';',
    )[0];
    const res = await api.commit({ folderId: 'prt' }, { Cookie: cookie });
    assert.equal(res.status, 201);
  });

  test('パスコード保護で投稿を受け付けないフォルダへは、閲覧認証があっても管理者以外は登録に失敗。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('prt', 'protected', false);
    const { token } = await createViewToken(
      getFolderViewSubject('prt'),
      resolveViewTokenSecret({ JWT_SECRET }, folder.passcodeHash),
    );
    const cookie = buildFolderPasscodeSetCookieHeader('prt', token).split(
      ';',
    )[0];
    const res = await api.commit({ folderId: 'prt' }, { Cookie: cookie });
    assert.equal(res.status, 403);
  });

  test('フォルダとタグを同時に指定した登録に成功。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public', true);
    const res = await api.commit({ folderId: 'pub', tags: ['a', 'b'] });
    assert.equal(res.status, 201);
    const body = (await res.json()) as DocumentCommitResponse;
    assert.equal(api.folderOf(body.id), 'pub');
    assert.deepEqual(api.tagsOf(body.id), ['a', 'b']);
  });

  test('フォルダのタグの種類の上限を超える登録に失敗し、文書を残さない。使われている種類のタグの登録に成功。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public', true);
    api.setTagLimit('pub', 2);
    assert.equal(
      (await api.commit({ folderId: 'pub', tags: ['a', 'b'] })).status,
      201,
    );

    const rejected = await api.commit({ folderId: 'pub', tags: ['a', 'c'] });
    assert.equal(rejected.status, 409);
    assert.equal(api.documentCount(), 1);

    const accepted = await api.commit({ folderId: 'pub', tags: ['b', 'a'] });
    assert.equal(accepted.status, 201);
  });

  test('フォルダに属さない登録は、タグの種類の上限の対象外。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public', true);
    api.setTagLimit('pub', 0);
    assert.equal((await api.commit({ tags: ['a', 'b', 'c'] })).status, 201);
  });

  test('フォルダ所有者の PAT は、投稿を受け付けないフォルダへも登録に成功。他の利用者の PAT は失敗。', async () => {
    const api = createApi();
    await api.seedFolder('closed', 'public', false);
    const ownerPat = await api.issuePat('github:folder-owner', [
      'documents:write',
    ]);
    const strangerPat = await api.issuePat('github:stranger', [
      'documents:write',
    ]);
    const ok = await api.commit(
      { folderId: 'closed' },
      { Authorization: `Bearer ${ownerPat}` },
    );
    assert.equal(ok.status, 201);
    const denied = await api.commit(
      { folderId: 'closed' },
      { Authorization: `Bearer ${strangerPat}` },
    );
    assert.equal(denied.status, 403);
  });

  test('投稿を受け付けるフォルダへ、他の利用者の PAT で登録に成功。', async () => {
    const api = createApi();
    await api.seedFolder('open', 'public', true);
    const strangerPat = await api.issuePat('github:stranger', [
      'documents:write',
    ]);
    const res = await api.commit(
      { folderId: 'open' },
      { Authorization: `Bearer ${strangerPat}` },
    );
    assert.equal(res.status, 201);
  });

  test('パスコード保護のフォルダへ、管理者は閲覧認証なしで登録に成功。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('prt', 'protected', false);
    for (const headers of [
      await sessionCookie('folder-owner'),
      { Authorization: `Bearer ${folder.editToken}` },
    ]) {
      assert.equal(
        (await api.commit({ folderId: 'prt' }, headers)).status,
        201,
      );
    }
  });

  test('パスコード保護のフォルダへ、Bearer の閲覧トークンで登録に成功。他のフォルダのトークンでは失敗。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('prt', 'protected', true);
    const other = await api.seedFolder('prt2', 'protected', true);
    const tokenFor = async (id: string, hash: string) =>
      (
        await createViewToken(
          getFolderViewSubject(id),
          resolveViewTokenSecret({ JWT_SECRET }, hash),
        )
      ).token;
    const own = await tokenFor('prt', folder.passcodeHash);
    const foreign = await tokenFor('prt2', other.passcodeHash);
    assert.equal(
      (
        await api.commit(
          { folderId: 'prt' },
          { Authorization: `Bearer ${own}` },
        )
      ).status,
      201,
    );
    assert.equal(
      (
        await api.commit(
          { folderId: 'prt' },
          { Authorization: `Bearer ${foreign}` },
        )
      ).status,
      401,
    );
    assert.equal(
      (
        await api.commit(
          { folderId: 'prt' },
          { Cookie: 'patto_doc_auth_folder_prt=%E0%A4%A' },
        )
      ).status,
      401,
    );
  });
});
