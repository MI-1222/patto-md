/**
 * 文書の整理 (`PATCH /api/documents/:id/organize`) と、フォルダ管理者による削除の検査。
 *
 * 文書の `edit` 権限の持ち主と、文書が所属するフォルダの管理者が、移動、タグの付け替え、削除を行える。
 * 移動先のフォルダには、登録と同じ投稿の権限が要る。
 */

import assert from 'node:assert/strict';
import test, { describe, mock } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  type DocumentOrganizeResponse,
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
  RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT,
  RATE_LIMIT_DOCUMENT_ORGANIZE_WINDOW_SECONDS,
} from '@patto-md/shared';
import { Hono } from 'hono';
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

const JWT_SECRET = 'test-jwt-secret-for-organize';

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

type FolderVisibility = 'public' | 'unlisted' | 'protected';

/** 全マイグレーションを適用した SQLite を D1 の形で包み、整理を要求する手段を返す。 */
function createApi() {
  const { db, sqlite } = createSqliteD1();
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  /** `batch` の直前に 1 度だけ実行する処理。認可の後に起きる別の要求を再現する。 */
  const hooks: {
    beforeBatch: (() => void) | null;
    beforeRun: (() => void) | null;
  } = { beforeBatch: null, beforeRun: null };
  const racingDb = new Proxy(db, {
    get(target, property, receiver) {
      if (property === 'prepare') {
        // 論理削除の文を作る時点で、認可の後に起きる別の要求を再現する。
        return (query: string) => {
          if (hooks.beforeRun && query.includes("SET status = 'deleted'")) {
            const hook = hooks.beforeRun;
            hooks.beforeRun = null;
            hook();
          }
          return target.prepare(query);
        };
      }
      if (property === 'batch') {
        return (...args: Parameters<typeof db.batch>) => {
          const hook = hooks.beforeBatch;
          hooks.beforeBatch = null;
          hook?.();
          return target.batch(...args);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const env = { DB: racingDb, BUCKET: {}, JWT_SECRET };

  /** 要求を送る。 */
  const send = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    clientNumber++;
    return app.request(
      path,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `198.19.${(clientNumber >> 8) & 255}.${clientNumber & 255}`,
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    );
  };
  const organize = (
    id: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) => send('PATCH', `/api/documents/${id}/organize`, body, headers);

  /** フォルダを登録して、管理用トークンを返す。 */
  const seedFolder = async (
    id: string,
    visibility: FolderVisibility,
    acceptSubmissions: boolean,
    ownerUserId = 'folder-owner',
  ) => {
    const editToken = generateCapabilityToken('edit');
    const passcodeHash =
      visibility === 'protected'
        ? await hashPasscode('folder-pass-1234')
        : null;
    insertTopLevelFolder(sqlite, {
      id,
      slug: `slug-${id}`,
      title: 'フォルダ',
      visibility,
      passcodeHash,
      acceptSubmissions,
      ownerUserId,
      ownerProvider: 'github',
      editTokenHash: await hashToken(editToken),
    });
    return { editToken, passcodeHash };
  };

  /** 文書を登録して、特権トークンを返す。 */
  const seedDocument = async (
    id: string,
    folderId: string | null = null,
    ownerless = false,
  ) => {
    const editToken = generateCapabilityToken('edit');
    const modifyToken = generateCapabilityToken('modify');
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, content_r2_key, owner_user_id, owner_provider,
            edit_token_hash, modify_token_hash, folder_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        `題名 ${id}`,
        `exp-7d/uploads/${id}/content.md`,
        ownerless ? null : 'doc-owner',
        ownerless ? null : 'github',
        await hashToken(editToken),
        await hashToken(modifyToken),
        folderId,
      );
    return { editToken, modifyToken };
  };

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

  /** 保護のフォルダの閲覧認証を済ませた Cookie ヘッダーを返す。 */
  const folderViewCookie = async (
    folderId: string,
    passcodeHash: string | null,
  ) => {
    assert.ok(passcodeHash, '保護のフォルダのパスコードハッシュが未設定です。');
    const { token } = await createViewToken(
      getFolderViewSubject(folderId),
      resolveViewTokenSecret({ JWT_SECRET }, passcodeHash),
    );
    return {
      Cookie: buildFolderPasscodeSetCookieHeader(folderId, token).split(';')[0],
    };
  };

  const deleteFolder = (id: string) =>
    sqlite.prepare('DELETE FROM folders WHERE id = ?').run(id);
  const seedTag = (id: string, tag: string) =>
    sqlite
      .prepare(
        `INSERT INTO document_tags (document_id, tag, doc_created_at)
           SELECT ?, ?, created_at FROM documents WHERE id = ?`,
      )
      .run(id, tag, id);
  const setTagLimit = (folderId: string, tagLimit: number | null) =>
    sqlite
      .prepare('UPDATE folders SET tag_limit = ? WHERE id = ?')
      .run(tagLimit, folderId);
  const setStatus = (id: string, status: string) =>
    sqlite
      .prepare('UPDATE documents SET status = ? WHERE id = ?')
      .run(status, id);
  const moveDirectly = (id: string, folderId: string | null) =>
    sqlite
      .prepare('UPDATE documents SET folder_id = ? WHERE id = ?')
      .run(folderId, id);

  const folderOf = (id: string) =>
    (
      sqlite
        .prepare('SELECT folder_id FROM documents WHERE id = ?')
        .get(id) as { folder_id: string | null }
    ).folder_id;
  const statusOf = (id: string) =>
    (
      sqlite.prepare('SELECT status FROM documents WHERE id = ?').get(id) as {
        status: string;
      }
    ).status;
  const tagsOf = (id: string) =>
    sqlite
      .prepare(
        'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
      )
      .all(id)
      .map((row) => String(row.tag));

  return {
    send,
    organize,
    seedFolder,
    seedDocument,
    issuePat,
    hooks,
    folderViewCookie,
    seedTag,
    setTagLimit,
    deleteFolder,
    setStatus,
    moveDirectly,
    folderOf,
    statusOf,
    tagsOf,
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

/** 整理のレスポンスを読む。 */
async function readOrganized(res: Response) {
  assert.equal(res.status, 200);
  return (await res.json()) as DocumentOrganizeResponse;
}

describe('文書の所有者による整理', () => {
  test('タグの付け替えに成功。指定した内容で置き換え、空の配列ですべて外す。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    const headers = { Authorization: `Bearer ${doc.editToken}` };
    const first = await readOrganized(
      await api.organize('docAaaaaaa01', { tags: ['Memo', '設計'] }, headers),
    );
    assert.deepEqual(first.tags, ['memo', '設計']);
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), ['memo', '設計']);
    const second = await readOrganized(
      await api.organize('docAaaaaaa01', { tags: ['draft'] }, headers),
    );
    assert.deepEqual(second.tags, ['draft']);
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), ['draft']);
    await readOrganized(
      await api.organize('docAaaaaaa01', { tags: [] }, headers),
    );
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), []);
  });

  test('タグを指定しない整理は、既存のタグを変えず、そのタグを返す。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    const headers = { Authorization: `Bearer ${doc.editToken}` };
    await api.organize('docAaaaaaa01', { tags: ['keep'] }, headers);
    await api.seedFolder('open', 'public', true);
    const body = await readOrganized(
      await api.organize('docAaaaaaa01', { folderId: 'open' }, headers),
    );
    assert.equal(body.folderId, 'open');
    assert.deepEqual(body.tags, ['keep']);
  });

  test('投稿を受け付けるフォルダへの移動と、フォルダから外す整理に成功。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    const headers = { Authorization: `Bearer ${doc.editToken}` };
    await api.seedFolder('open', 'public', true);
    await readOrganized(
      await api.organize('docAaaaaaa01', { folderId: 'open' }, headers),
    );
    assert.equal(api.folderOf('docAaaaaaa01'), 'open');
    const out = await readOrganized(
      await api.organize('docAaaaaaa01', { folderId: null }, headers),
    );
    assert.equal(out.folderId, null);
    assert.equal(api.folderOf('docAaaaaaa01'), null);
  });

  test('投稿を受け付けないフォルダへの移動と、存在しないフォルダへの移動に失敗。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    const headers = { Authorization: `Bearer ${doc.editToken}` };
    await api.seedFolder('closed', 'public', false);
    assert.equal(
      (await api.organize('docAaaaaaa01', { folderId: 'closed' }, headers))
        .status,
      403,
    );
    assert.equal(
      (await api.organize('docAaaaaaa01', { folderId: 'missing' }, headers))
        .status,
      404,
    );
    assert.equal(api.folderOf('docAaaaaaa01'), null);
  });

  test('パスコード保護のフォルダへは、閲覧認証が無いと移動できない。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    await api.seedFolder('prt', 'protected', true);
    const res = await api.organize(
      'docAaaaaaa01',
      { folderId: 'prt' },
      { Authorization: `Bearer ${doc.editToken}` },
    );
    assert.equal(res.status, 401);
    assert.equal(api.folderOf('docAaaaaaa01'), null);
  });

  test('同じフォルダの指定は、投稿を受け付けなくなっていても成功。', async () => {
    const api = createApi();
    await api.seedFolder('closed', 'public', false);
    const doc = await api.seedDocument('docAaaaaaa01', 'closed');
    const res = await api.organize(
      'docAaaaaaa01',
      { folderId: 'closed', tags: ['a'] },
      { Authorization: `Bearer ${doc.editToken}` },
    );
    assert.equal(res.status, 200);
  });

  test('所有者のセッションと PAT による整理に成功。', async () => {
    const api = createApi();
    await api.seedDocument('docAaaaaaa01');
    const pat = await api.issuePat('github:doc-owner', ['documents:write']);
    for (const [headers, tag] of [
      [await sessionCookie('doc-owner'), 'session'],
      [{ Authorization: `Bearer ${pat}` }, 'pat'],
    ] as const) {
      const body = await readOrganized(
        await api.organize('docAaaaaaa01', { tags: [tag] }, headers),
      );
      assert.deepEqual(body.tags, [tag]);
    }
  });

  test('凍結された文書の整理は 403、削除済みの文書の整理は 404。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    const headers = { Authorization: `Bearer ${doc.editToken}` };
    api.setStatus('docAaaaaaa01', 'suspended');
    assert.equal(
      (await api.organize('docAaaaaaa01', { tags: ['x'] }, headers)).status,
      403,
    );
    api.setStatus('docAaaaaaa01', 'deleted');
    assert.equal(
      (await api.organize('docAaaaaaa01', { tags: ['x'] }, headers)).status,
      404,
    );
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), []);
  });

  test('閲覧認証の Cookie があれば、パスコード保護のフォルダへ移動できる。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    const folder = await api.seedFolder('prt', 'protected', true);
    const cookie = await api.folderViewCookie('prt', folder.passcodeHash);
    const res = await api.organize(
      'docAaaaaaa01',
      { folderId: 'prt' },
      { Authorization: `Bearer ${doc.editToken}`, ...cookie },
    );
    assert.equal(res.status, 200);
    assert.equal(api.folderOf('docAaaaaaa01'), 'prt');
  });

  test('移動先の管理者は、投稿を受け付けないフォルダへも移動できる。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    await api.seedFolder('closed', 'public', false);
    const asDocHolder = { Authorization: `Bearer ${doc.editToken}` };
    assert.equal(
      (await api.organize('docAaaaaaa01', { folderId: 'closed' }, asDocHolder))
        .status,
      403,
    );
    const res = await api.organize(
      'docAaaaaaa01',
      { folderId: 'closed' },
      {
        ...asDocHolder,
        ...(await sessionCookie('folder-owner')),
      },
    );
    assert.equal(res.status, 200);
    assert.equal(api.folderOf('docAaaaaaa01'), 'closed');
  });

  test('modify トークンと無関係の利用者の整理に失敗。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    for (const headers of [
      { Authorization: `Bearer ${doc.modifyToken}` },
      await sessionCookie('stranger'),
      {
        Authorization: `Bearer ${await api.issuePat('github:stranger', ['documents:write'])}`,
      },
      {},
    ] as Array<Record<string, string>>) {
      const res = await api.organize('docAaaaaaa01', { tags: ['x'] }, headers);
      assert.ok([401, 403].includes(res.status), String(res.status));
      assert.notEqual(res.status, 200);
    }
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), []);
  });

  test('空の指定と不正なタグの整理は 400。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    const headers = { Authorization: `Bearer ${doc.editToken}` };
    assert.equal((await api.organize('docAaaaaaa01', {}, headers)).status, 400);
    assert.equal(
      (await api.organize('docAaaaaaa01', { tags: ['a b'] }, headers)).status,
      400,
    );
  });
});

describe('フォルダの管理者による整理と削除', () => {
  test('フォルダの管理者は、投稿された文書の移動とタグの付け替えに成功。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', false);
    // f1 の edit トークンは f2 の管理者権限にならないため、移動先は投稿を受け付ける設定にする。
    await api.seedFolder('f2', 'public', true);
    const ownerPat = await api.issuePat('github:folder-owner', [
      'documents:write',
    ]);
    const cases: Array<[string, Record<string, string>]> = [
      ['docAaaaaaa01', { Authorization: `Bearer ${folder.editToken}` }],
      ['docAaaaaaa02', await sessionCookie('folder-owner')],
      ['docAaaaaaa03', { Authorization: `Bearer ${ownerPat}` }],
    ];
    for (const [id, headers] of cases) {
      await api.seedDocument(id, 'f1');
      const body = await readOrganized(
        await api.organize(id, { folderId: 'f2', tags: ['整理済み'] }, headers),
      );
      assert.equal(body.folderId, 'f2', id);
      assert.deepEqual(api.tagsOf(id), ['整理済み']);
    }
  });

  test('フォルダの管理者は、他のフォルダの文書と、フォルダに属さない文書を整理できない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', true);
    await api.seedFolder('f2', 'public', true);
    await api.seedDocument('docInOther01', 'f2');
    await api.seedDocument('docNoFolder1');
    for (const id of ['docInOther01', 'docNoFolder1']) {
      const res = await api.organize(
        id,
        { tags: ['x'] },
        { Authorization: `Bearer ${folder.editToken}` },
      );
      assert.equal(res.status, 403, id);
    }
  });

  test('documents:write の無い所有者の PAT は、整理できない。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'public', false);
    await api.seedDocument('docAaaaaaa01', 'f1');
    const pat = await api.issuePat('github:folder-owner', ['documents:read']);
    const res = await api.organize(
      'docAaaaaaa01',
      { tags: ['x'] },
      { Authorization: `Bearer ${pat}` },
    );
    assert.equal(res.status, 403);
  });

  test('フォルダの管理者は、投稿された文書を削除できる。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', false);
    const deletePat = await api.issuePat('github:folder-owner', [
      'documents:delete',
    ]);
    const writeOnlyPat = await api.issuePat('github:folder-owner', [
      'documents:write',
    ]);
    await api.seedDocument('docAaaaaaa01', 'f1');
    await api.seedDocument('docAaaaaaa02', 'f1');
    await api.seedDocument('docAaaaaaa03', 'f1');
    await api.seedDocument('docAaaaaaa04', 'f1');

    const denied = await api.send(
      'DELETE',
      '/api/documents/docAaaaaaa01',
      undefined,
      {
        Authorization: `Bearer ${writeOnlyPat}`,
      },
    );
    assert.equal(denied.status, 403);
    assert.equal(api.statusOf('docAaaaaaa01'), 'published');

    for (const [id, headers] of [
      ['docAaaaaaa01', { Authorization: `Bearer ${folder.editToken}` }],
      ['docAaaaaaa02', await sessionCookie('folder-owner')],
      ['docAaaaaaa03', { Authorization: `Bearer ${deletePat}` }],
    ] as const) {
      const res = await api.send(
        'DELETE',
        `/api/documents/${id}`,
        undefined,
        headers,
      );
      assert.equal(res.status, 200, id);
      assert.equal(api.statusOf(id), 'deleted');
    }
    const stranger = await api.send(
      'DELETE',
      '/api/documents/docAaaaaaa04',
      undefined,
      await sessionCookie('stranger'),
    );
    assert.equal(stranger.status, 401);
    assert.equal(api.statusOf('docAaaaaaa04'), 'published');
  });

  test('フォルダの管理者でも、文書の本文の更新と有効期限の更新はできない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', false);
    await api.seedDocument('docAaaaaaa01', 'f1');
    const headers = { Authorization: `Bearer ${folder.editToken}` };
    const update = await api.send(
      'PUT',
      '/api/documents/docAaaaaaa01',
      {
        title: '更新',
        contentR2Key:
          'exp-7d/uploads/00000000-0000-4000-8000-000000000000/content.md',
        attachments: [],
      },
      headers,
    );
    assert.equal(update.status, 403);
    const renew = await api.send(
      'POST',
      '/api/documents/docAaaaaaa01/renew',
      {},
      headers,
    );
    assert.equal(renew.status, 403);
  });

  test('フォルダの管理者のセッションと PAT も、対象外の文書は整理できない。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'public', true);
    await api.seedFolder('f2', 'public', true, 'other-admin');
    await api.seedDocument('docInF1Aaaa1', 'f1');
    await api.seedDocument('docNoFolder1');
    const otherAdminPat = await api.issuePat('github:other-admin', [
      'documents:write',
      'documents:delete',
    ]);
    const ownerPat = await api.issuePat('github:folder-owner', [
      'documents:write',
      'documents:delete',
    ]);
    // 別のフォルダの管理者は、f1 の文書も、フォルダに属さない文書も扱えない。
    // f1 の管理者も、フォルダに属さない文書は扱えない。
    const cases: Array<[string, Record<string, string>]> = [
      ['docInF1Aaaa1', await sessionCookie('other-admin')],
      ['docInF1Aaaa1', { Authorization: `Bearer ${otherAdminPat}` }],
      ['docNoFolder1', await sessionCookie('other-admin')],
      ['docNoFolder1', { Authorization: `Bearer ${otherAdminPat}` }],
      ['docNoFolder1', await sessionCookie('folder-owner')],
      ['docNoFolder1', { Authorization: `Bearer ${ownerPat}` }],
    ];
    for (const [id, headers] of cases) {
      const organized = await api.organize(id, { tags: ['x'] }, headers);
      assert.ok(
        [401, 403].includes(organized.status),
        `${id}:${organized.status}`,
      );
      const deleted = await api.send(
        'DELETE',
        `/api/documents/${id}`,
        undefined,
        headers,
      );
      assert.ok([401, 403].includes(deleted.status), `${id}:${deleted.status}`);
      assert.equal(api.statusOf(id), 'published');
      assert.deepEqual(api.tagsOf(id), []);
    }
  });

  test('フォルダの管理者は、所有者のいない文書を整理でき、移動先の権限が無ければ移せない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', false);
    await api.seedFolder('closed', 'public', false, 'other-admin');
    await api.seedFolder('open', 'public', true, 'other-admin');
    await api.seedDocument('docAnonym001', 'f1', true);
    const headers = { Authorization: `Bearer ${folder.editToken}` };
    assert.equal(
      (await api.organize('docAnonym001', { folderId: 'closed' }, headers))
        .status,
      403,
    );
    assert.equal(api.folderOf('docAnonym001'), 'f1');
    const moved = await api.organize(
      'docAnonym001',
      { folderId: 'open', tags: ['匿名'] },
      headers,
    );
    assert.equal(moved.status, 200);
    assert.equal(api.folderOf('docAnonym001'), 'open');
  });

  test('フォルダ内の文書は、modify トークンでも整理できない。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'public', true);
    const doc = await api.seedDocument('docAaaaaaa01', 'f1');
    const res = await api.organize(
      'docAaaaaaa01',
      { tags: ['x'] },
      { Authorization: `Bearer ${doc.modifyToken}` },
    );
    assert.ok([401, 403].includes(res.status), String(res.status));
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), []);
  });

  test('IP を固定した整理は、上限を超えると 429。', async () => {
    // 固定ウィンドウの途中で区切りをまたがないよう、時刻をウィンドウの先頭に固定する。
    const windowMs = RATE_LIMIT_DOCUMENT_ORGANIZE_WINDOW_SECONDS * 1000;
    const fixedNow = Math.floor(Date.now() / windowMs) * windowMs;
    mock.method(Date, 'now', () => fixedNow);
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    const headers = {
      Authorization: `Bearer ${doc.editToken}`,
      'cf-connecting-ip': '203.0.113.77',
    };
    const statuses: number[] = [];
    for (let index = 0; index <= RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT; index++) {
      statuses.push(
        (await api.organize('docAaaaaaa01', { tags: ['a'] }, headers)).status,
      );
    }
    assert.ok(
      statuses
        .slice(0, RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT)
        .every((status) => status === 200),
      statuses.join(','),
    );
    assert.equal(statuses[RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT], 429);
    mock.restoreAll();
  });

  test('認可の後に別の要求で文書が移動していた場合、タグだけの整理も 409 で、所属もタグも変えない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', false);
    await api.seedFolder('f2', 'public', false);
    await api.seedDocument('docAaaaaaa01', 'f1');
    api.seedTag('docAaaaaaa01', 'old');
    api.hooks.beforeBatch = () => api.moveDirectly('docAaaaaaa01', 'f2');
    const res = await api.organize(
      'docAaaaaaa01',
      { tags: ['x'] },
      { Authorization: `Bearer ${folder.editToken}` },
    );
    assert.equal(res.status, 409);
    assert.equal(api.folderOf('docAaaaaaa01'), 'f2');
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), ['old']);
  });

  test('認可の後に所属が変わっていた場合、移動を伴う整理は 409 で、タグも変えない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', true);
    await api.seedFolder('f2', 'public', true);
    await api.seedFolder('f3', 'public', true);
    await api.seedDocument('docAaaaaaa01', 'f1');
    api.seedTag('docAaaaaaa01', 'old');
    api.hooks.beforeBatch = () => api.moveDirectly('docAaaaaaa01', 'f2');
    const res = await api.organize(
      'docAaaaaaa01',
      { folderId: 'f3', tags: ['x'] },
      { Authorization: `Bearer ${folder.editToken}` },
    );
    assert.equal(res.status, 409);
    assert.equal(api.folderOf('docAaaaaaa01'), 'f2');
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), ['old']);
  });

  test('認可の後に別の要求が同じ移動先へ移していた場合、整理は 409 で、タグを追加しない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', true);
    await api.seedFolder('f2', 'public', true);
    await api.seedDocument('docAaaaaaa01', 'f1');
    api.seedTag('docAaaaaaa01', 'old');
    api.hooks.beforeBatch = () => api.moveDirectly('docAaaaaaa01', 'f2');
    const res = await api.organize(
      'docAaaaaaa01',
      { folderId: 'f2', tags: ['x'] },
      { Authorization: `Bearer ${folder.editToken}` },
    );
    assert.equal(res.status, 409);
    assert.equal(api.folderOf('docAaaaaaa01'), 'f2');
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), ['old']);
  });

  test('認可の後に文書が削除されていた場合、整理は 404。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    api.hooks.beforeBatch = () => api.setStatus('docAaaaaaa01', 'deleted');
    const res = await api.organize(
      'docAaaaaaa01',
      { tags: ['x'] },
      { Authorization: `Bearer ${doc.editToken}` },
    );
    assert.equal(res.status, 404);
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), []);
  });

  test('認可の後に移動先のフォルダが消えていた場合、整理は 404。', async () => {
    const api = createApi();
    const doc = await api.seedDocument('docAaaaaaa01');
    await api.seedFolder('gone', 'public', true);
    api.hooks.beforeBatch = () => api.deleteFolder('gone');
    const res = await api.organize(
      'docAaaaaaa01',
      { folderId: 'gone' },
      { Authorization: `Bearer ${doc.editToken}` },
    );
    assert.equal(res.status, 404);
    assert.equal(api.folderOf('docAaaaaaa01'), null);
  });

  test('認可の後に文書が別のフォルダへ移動していた場合、元のフォルダの管理者の削除は 409。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', false);
    await api.seedFolder('f2', 'public', false);
    await api.seedDocument('docAaaaaaa01', 'f1');
    api.hooks.beforeRun = () => api.moveDirectly('docAaaaaaa01', 'f2');
    const res = await api.send(
      'DELETE',
      '/api/documents/docAaaaaaa01',
      undefined,
      {
        Authorization: `Bearer ${folder.editToken}`,
      },
    );
    assert.equal(res.status, 409);
    assert.equal(api.statusOf('docAaaaaaa01'), 'published');
  });

  test('フォルダに属さない文書は、フォルダの管理者でも削除できない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'public', false);
    await api.seedDocument('docNoFolder1');
    const res = await api.send(
      'DELETE',
      '/api/documents/docNoFolder1',
      undefined,
      {
        Authorization: `Bearer ${folder.editToken}`,
      },
    );
    assert.equal(res.status, 403);
  });
});

describe('フォルダごとのタグの種類の上限', () => {
  /** 公開で投稿を受け付けるフォルダと、その中の文書を用意する。 */
  async function setup(tagLimit: number | null) {
    const api = createApi();
    await api.seedFolder('open', 'public', true);
    api.setTagLimit('open', tagLimit);
    const first = await api.seedDocument('docAaaaaaa01', 'open');
    const second = await api.seedDocument('docBbbbbbb02', 'open');
    return {
      api,
      firstHeaders: { Authorization: `Bearer ${first.editToken}` },
      secondHeaders: { Authorization: `Bearer ${second.editToken}` },
    };
  }

  test('上限に達したフォルダで、新しい種類のタグの付与に失敗。使われている種類のタグの付与に成功。', async () => {
    const { api, firstHeaders, secondHeaders } = await setup(1);
    await readOrganized(
      await api.organize('docAaaaaaa01', { tags: ['alpha'] }, firstHeaders),
    );

    const rejected = await api.organize(
      'docBbbbbbb02',
      { tags: ['beta'] },
      secondHeaders,
    );
    assert.equal(rejected.status, 409);
    assert.deepEqual(api.tagsOf('docBbbbbbb02'), []);

    const accepted = await readOrganized(
      await api.organize('docBbbbbbb02', { tags: ['alpha'] }, secondHeaders),
    );
    assert.deepEqual(accepted.tags, ['alpha']);
  });

  test('上限を今の種類の数より下げた後も、今のタグと同じ指定の整理に成功。', async () => {
    const { api, firstHeaders } = await setup(null);
    await readOrganized(
      await api.organize(
        'docAaaaaaa01',
        { tags: ['alpha', 'beta'] },
        firstHeaders,
      ),
    );
    api.setTagLimit('open', 1);

    const resaved = await readOrganized(
      await api.organize(
        'docAaaaaaa01',
        { tags: ['alpha', 'beta'] },
        firstHeaders,
      ),
    );
    assert.deepEqual(resaved.tags, ['alpha', 'beta']);

    const reduced = await readOrganized(
      await api.organize('docAaaaaaa01', { tags: ['alpha'] }, firstHeaders),
    );
    assert.deepEqual(reduced.tags, ['alpha']);
    const added = await api.organize(
      'docAaaaaaa01',
      { tags: ['alpha', 'gamma'] },
      firstHeaders,
    );
    assert.equal(added.status, 409);
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), ['alpha']);
  });

  test('外すタグと同時の付け替えでは、外すタグを種類に数えない。', async () => {
    const { api, firstHeaders } = await setup(1);
    await readOrganized(
      await api.organize('docAaaaaaa01', { tags: ['alpha'] }, firstHeaders),
    );
    const replaced = await readOrganized(
      await api.organize('docAaaaaaa01', { tags: ['beta'] }, firstHeaders),
    );
    assert.deepEqual(replaced.tags, ['beta']);
  });

  test('上限に達したフォルダから移すときの付け替えは、移動元の上限で断られない。', async () => {
    const { api, firstHeaders, secondHeaders } = await setup(1);
    await api.seedFolder('dest', 'public', true);
    await readOrganized(
      await api.organize('docAaaaaaa01', { tags: ['alpha'] }, firstHeaders),
    );
    // 移動元に同じ種類のタグを持つ別の文書があるため、移動元の種類は、移す文書の外すタグでは減らない。
    await readOrganized(
      await api.organize('docBbbbbbb02', { tags: ['alpha'] }, secondHeaders),
    );
    const moved = await readOrganized(
      await api.organize(
        'docAaaaaaa01',
        { folderId: 'dest', tags: ['beta'] },
        firstHeaders,
      ),
    );
    assert.equal(moved.folderId, 'dest');
    assert.deepEqual(moved.tags, ['beta']);
  });

  test('移動先の上限を超える種類が増える移動に失敗し、所属とタグを変えない。', async () => {
    const { api, firstHeaders, secondHeaders } = await setup(null);
    await api.seedFolder('full', 'public', true);
    api.setTagLimit('full', 1);
    const resident = await api.seedDocument('docCcccccc03', 'full');
    await readOrganized(
      await api.organize(
        'docCcccccc03',
        { tags: ['alpha'] },
        { Authorization: `Bearer ${resident.editToken}` },
      ),
    );
    await readOrganized(
      await api.organize('docAaaaaaa01', { tags: ['beta'] }, firstHeaders),
    );

    const rejected = await api.organize(
      'docAaaaaaa01',
      { folderId: 'full' },
      firstHeaders,
    );
    assert.equal(rejected.status, 409);
    assert.equal(api.folderOf('docAaaaaaa01'), 'open');
    assert.deepEqual(api.tagsOf('docAaaaaaa01'), ['beta']);

    const accepted = await readOrganized(
      await api.organize(
        'docBbbbbbb02',
        { folderId: 'full', tags: ['alpha'] },
        secondHeaders,
      ),
    );
    assert.equal(accepted.folderId, 'full');
  });

  test('タグの付与の失敗は、同じ要求の他の書き込みを残さない。', async () => {
    const { api, firstHeaders, secondHeaders } = await setup(1);
    await readOrganized(
      await api.organize('docAaaaaaa01', { tags: ['alpha'] }, firstHeaders),
    );
    await readOrganized(
      await api.organize('docBbbbbbb02', { tags: ['alpha'] }, secondHeaders),
    );
    const rejected = await api.organize(
      'docBbbbbbb02',
      { tags: ['beta', 'gamma'] },
      secondHeaders,
    );
    assert.equal(rejected.status, 409);
    assert.deepEqual(api.tagsOf('docBbbbbbb02'), ['alpha']);
  });
});
