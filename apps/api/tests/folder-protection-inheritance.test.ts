/**
 * フォルダの保護の継承の検査。
 *
 * パスコード保護のフォルダに所属する文書は、フォルダの閲覧認証かフォルダ管理者の認証、
 * または文書自身の特権 (所有者、特権トークン) が無いと、本文を取得できない。
 * 公開でないフォルダの文書は、全体の一覧に出さない。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  type DocumentListResponse,
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createFolder, findFolderById } from '../src/lib/folder-store.ts';
import { hashPasscode } from '../src/lib/passcode.ts';
import { createSessionToken } from '../src/lib/session.ts';
import {
  buildFolderPasscodeSetCookieHeader,
  buildPasscodeSetCookieHeader,
  createViewToken,
  getFolderViewSubject,
  resolveViewTokenSecret,
} from '../src/lib/view-token.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';
import { insertTopLevelFolder } from './helpers/folder-rows.ts';

const JWT_SECRET = 'test-jwt-secret-for-inheritance';
const FOLDER_PASSCODE = 'folder-pass-1234';
const DOCUMENT_PASSCODE = 'document-pass-1234';
const BODY_TEXT = '# 本文\n内部情報です。';

type FolderVisibility = 'public' | 'unlisted' | 'protected';

/** 文書の登録の指定。 */
interface SeedDocument {
  id: string;
  folderId?: string | null;
  visibility?: 'public' | 'unlisted' | 'protected';
  passcodeHash?: string | null;
  editTokenHash?: string | null;
  modifyTokenHash?: string | null;
  ownerUserId?: string;
}

/** 全マイグレーションを適用した SQLite を D1 の形で包み、API と準備の手段を返す。 */
function createApi() {
  const { db, sqlite } = createSqliteD1();
  const bucketReads: string[] = [];
  const bucket = {
    get: async (key: string) => {
      bucketReads.push(key);
      return { text: async () => BODY_TEXT };
    },
  };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET };

  /** フォルダを登録し、パスコードのハッシュと管理用トークンを返す。 */
  const seedFolder = async (id: string, visibility: FolderVisibility) => {
    const passcodeHash =
      visibility === 'protected' ? await hashPasscode(FOLDER_PASSCODE) : null;
    const editToken = generateCapabilityToken('edit');
    insertTopLevelFolder(sqlite, {
      id,
      slug: `slug-${id}`,
      title: `フォルダ ${id}`,
      visibility,
      passcodeHash,
      ownerUserId: 'folder-owner',
      ownerProvider: 'github',
      editTokenHash: await hashToken(editToken),
    });
    return { passcodeHash: passcodeHash ?? '', editToken };
  };

  /** 文書を登録する。 */
  const seedDocument = (document: SeedDocument) => {
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, description, visibility, passcode_hash, content_r2_key,
            owner_user_id, owner_provider, edit_token_hash, modify_token_hash, folder_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'github', ?, ?, ?, ?)`,
      )
      .run(
        document.id,
        `題名 ${document.id}`,
        `概要 ${document.id}`,
        document.visibility ?? 'public',
        document.passcodeHash ?? null,
        `exp-7d/uploads/${document.id}/content.md`,
        document.ownerUserId ?? 'doc-owner',
        document.editTokenHash ?? null,
        document.modifyTokenHash ?? null,
        document.folderId ?? null,
        new Date(Date.UTC(2026, 0, 1)).toISOString(),
      );
  };

  const get = (id: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents/${id}`, { headers }, env);
  const list = (query: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents?${query}`, { headers }, env);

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
    seedFolder,
    seedDocument,
    get,
    list,
    bucketReads,
    sqlite,
    issuePat,
    db,
  };
}

/** 閲覧トークンを作る。 */
async function viewToken(subject: string, passcodeHash: string) {
  return (
    await createViewToken(
      subject,
      resolveViewTokenSecret({ JWT_SECRET }, passcodeHash),
    )
  ).token;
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
  return `${AUTH_SESSION_COOKIE_NAME}=${token}`;
}

describe('保護のフォルダの文書の取得 (GET /api/documents/:id)', () => {
  test('認証が無い要求は、本文を読まずに 401 を返す。題名は返さない。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'protected');
    api.seedDocument({ id: 'docInFolder1', folderId: 'f1' });
    const res = await api.get('docInFolder1');
    assert.equal(res.status, 401);
    assert.equal(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    const body = (await res.json()) as {
      document: { title: string; content: string };
      folder: { id: string; slug: string };
    };
    assert.equal(body.document.title, '');
    assert.equal(body.document.content, '');
    assert.equal(body.folder.slug, 'slug-f1');
    assert.deepEqual(api.bucketReads, []);
  });

  test('フォルダの閲覧トークン (Cookie と Bearer) で本文を取得できる。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'protected');
    api.seedDocument({ id: 'docInFolder1', folderId: 'f1' });
    const token = await viewToken(
      getFolderViewSubject('f1'),
      folder.passcodeHash,
    );
    const cookie = buildFolderPasscodeSetCookieHeader('f1', token).split(
      ';',
    )[0];
    for (const headers of [
      { Cookie: cookie },
      { Authorization: `Bearer ${token}` },
    ]) {
      const res = await api.get('docInFolder1', headers);
      assert.equal(res.status, 200);
      assert.equal(
        res.headers.get('Cache-Control'),
        'private, no-cache, no-store',
      );
      const body = (await res.json()) as { content: string };
      assert.equal(body.content, BODY_TEXT);
    }
  });

  test('文書用の閲覧トークンや、署名の違うトークンでは取得できない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'protected');
    api.seedDocument({ id: 'docInFolder1', folderId: 'f1' });
    const forged = [
      await viewToken('docInFolder1', folder.passcodeHash),
      await viewToken(getFolderViewSubject('f1'), 'another-hash'),
      await viewToken(getFolderViewSubject('other'), folder.passcodeHash),
    ];
    for (const token of forged) {
      const res = await api.get('docInFolder1', {
        Authorization: `Bearer ${token}`,
      });
      assert.equal(res.status, 401);
    }
    assert.deepEqual(api.bucketReads, []);
  });

  test('フォルダの管理用トークンと、フォルダ所有者のセッションで取得できる。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'protected');
    api.seedDocument({ id: 'docInFolder1', folderId: 'f1' });
    for (const headers of [
      { Authorization: `Bearer ${folder.editToken}` },
      { Cookie: await sessionCookie('folder-owner') },
    ]) {
      assert.equal((await api.get('docInFolder1', headers)).status, 200);
    }
  });

  test('文書の所有者と、文書の特権トークンの持ち主は、フォルダのパスコードなしで取得できる。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'protected');
    const documentToken = generateCapabilityToken('edit');
    api.seedDocument({
      id: 'docInFolder1',
      folderId: 'f1',
      editTokenHash: await hashToken(documentToken),
    });
    for (const headers of [
      { Authorization: `Bearer ${documentToken}` },
      { Cookie: await sessionCookie('doc-owner') },
    ]) {
      assert.equal((await api.get('docInFolder1', headers)).status, 200);
    }
  });

  test('文書の所有者の PAT とフォルダ所有者の PAT は、documents:read があれば取得できる。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'protected');
    api.seedDocument({ id: 'docInFolder1', folderId: 'f1' });
    for (const owner of ['github:doc-owner', 'github:folder-owner']) {
      const pat = await api.issuePat(owner, ['documents:read']);
      const res = await api.get('docInFolder1', {
        Authorization: `Bearer ${pat}`,
      });
      assert.equal(res.status, 200, owner);
    }
  });

  test('documents:read の無い所有者の PAT と、無関係の利用者の PAT では取得できない。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'protected');
    api.seedDocument({ id: 'docInFolder1', folderId: 'f1' });
    const cases: Array<[string, string[]]> = [
      ['github:doc-owner', ['documents:write']],
      ['github:doc-owner', ['documents:delete']],
      ['github:folder-owner', ['documents:write']],
      ['github:stranger', ['documents:read']],
    ];
    for (const [owner, scopes] of cases) {
      const pat = await api.issuePat(owner, scopes);
      const res = await api.get('docInFolder1', {
        Authorization: `Bearer ${pat}`,
      });
      assert.equal(res.status, 401, `${owner} ${scopes.join()}`);
    }
    assert.deepEqual(api.bucketReads, []);
  });

  test('文書の modify トークンの持ち主は、フォルダのパスコードなしで取得できる。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'protected');
    const modifyToken = generateCapabilityToken('modify');
    api.seedDocument({
      id: 'docInFolder1',
      folderId: 'f1',
      modifyTokenHash: await hashToken(modifyToken),
    });
    const res = await api.get('docInFolder1', {
      Authorization: `Bearer ${modifyToken}`,
    });
    assert.equal(res.status, 200);
  });

  test('無関係の利用者のセッションと、他のフォルダの管理用トークンでは取得できない。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'protected');
    const other = await api.seedFolder('f2', 'protected');
    api.seedDocument({ id: 'docInFolder1', folderId: 'f1' });
    for (const headers of [
      { Cookie: await sessionCookie('stranger') },
      { Authorization: `Bearer ${other.editToken}` },
    ]) {
      assert.equal((await api.get('docInFolder1', headers)).status, 401);
    }
  });

  test('フォルダのパスコードを変えると、発行済みの閲覧トークンは無効になる。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'protected');
    api.seedDocument({ id: 'docInFolder1', folderId: 'f1' });
    const token = await viewToken(
      getFolderViewSubject('f1'),
      folder.passcodeHash,
    );
    assert.equal(
      (await api.get('docInFolder1', { Authorization: `Bearer ${token}` }))
        .status,
      200,
    );
    // 同じパスコードを設定し直しても、ソルトが変わるため鍵が変わる。
    api.sqlite
      .prepare('UPDATE folders SET passcode_hash = ? WHERE id = ?')
      .run(await hashPasscode(FOLDER_PASSCODE), 'f1');
    assert.equal(
      (await api.get('docInFolder1', { Authorization: `Bearer ${token}` }))
        .status,
      401,
    );
  });

  test('公開と限定公開のフォルダの文書は、認証なしで取得できる。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    await api.seedFolder('unl', 'unlisted');
    api.seedDocument({ id: 'docInPublic1', folderId: 'pub' });
    api.seedDocument({ id: 'docInUnlist1', folderId: 'unl' });
    api.seedDocument({ id: 'docNoFolder1' });
    for (const id of ['docInPublic1', 'docInUnlist1', 'docNoFolder1']) {
      const res = await api.get(id);
      assert.equal(res.status, 200, id);
      assert.notEqual(
        res.headers.get('Cache-Control'),
        'private, no-cache, no-store',
      );
    }
  });

  test('文書自身も保護されている場合は、フォルダと文書の両方の認証が要る。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'protected');
    const documentHash = await hashPasscode(DOCUMENT_PASSCODE);
    api.seedDocument({
      id: 'docInFolder1',
      folderId: 'f1',
      visibility: 'protected',
      passcodeHash: documentHash,
    });
    const folderToken = await viewToken(
      getFolderViewSubject('f1'),
      folder.passcodeHash,
    );
    const documentToken = await viewToken('docInFolder1', documentHash);
    const folderCookie = buildFolderPasscodeSetCookieHeader(
      'f1',
      folderToken,
    ).split(';')[0];
    const documentCookie = buildPasscodeSetCookieHeader(
      'docInFolder1',
      documentToken,
    ).split(';')[0];

    assert.equal((await api.get('docInFolder1')).status, 401);
    assert.equal(
      (await api.get('docInFolder1', { Cookie: folderCookie })).status,
      401,
    );
    assert.equal(
      (await api.get('docInFolder1', { Cookie: documentCookie })).status,
      401,
    );
    assert.equal(
      (
        await api.get('docInFolder1', {
          Cookie: `${folderCookie}; ${documentCookie}`,
        })
      ).status,
      200,
    );
  });
});

describe('フォルダと文書の両方が保護されている場合', () => {
  /** 両方が保護された文書を用意する。 */
  async function setup() {
    const api = createApi();
    const folder = await api.seedFolder('f1', 'protected');
    const documentHash = await hashPasscode(DOCUMENT_PASSCODE);
    api.seedDocument({
      id: 'docInFolder1',
      folderId: 'f1',
      visibility: 'protected',
      passcodeHash: documentHash,
    });
    return { api, folder, documentHash };
  }

  test('フォルダの管理用トークンとフォルダ所有者のセッションだけでは、文書の保護を越えられない。', async () => {
    const { api, folder } = await setup();
    for (const headers of [
      { Authorization: `Bearer ${folder.editToken}` },
      { Cookie: await sessionCookie('folder-owner') },
    ]) {
      assert.equal((await api.get('docInFolder1', headers)).status, 401);
    }
  });

  test('フォルダ所有者は、文書の閲覧トークンを Bearer で送れば取得できる。', async () => {
    const { api, documentHash } = await setup();
    const documentToken = await viewToken('docInFolder1', documentHash);
    const res = await api.get('docInFolder1', {
      Cookie: await sessionCookie('folder-owner'),
      Authorization: `Bearer ${documentToken}`,
    });
    assert.equal(res.status, 200);
  });
});

describe('フォルダの文書の一覧への掲載 (GET /api/documents)', () => {
  /** 一覧の ID を返す。 */
  const idsOf = async (res: Response) =>
    ((await res.json()) as DocumentListResponse).items
      .map((item) => item.id)
      .sort();

  /** 公開の文書を、各種のフォルダに 1 件ずつ登録する。 */
  async function setup() {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    await api.seedFolder('unl', 'unlisted');
    await api.seedFolder('prt', 'protected');
    api.seedDocument({ id: 'docNoFolder1' });
    api.seedDocument({ id: 'docInPublic1', folderId: 'pub' });
    api.seedDocument({ id: 'docInUnlist1', folderId: 'unl' });
    api.seedDocument({ id: 'docInProtec1', folderId: 'prt' });
    return api;
  }

  test('全体の一覧には、公開でないフォルダの文書を載せない。', async () => {
    const api = await setup();
    const res = await api.list('');
    assert.equal(res.status, 200);
    const body = (await res.json()) as DocumentListResponse;
    assert.deepEqual(body.items.map((item) => item.id).sort(), [
      'docInPublic1',
      'docNoFolder1',
    ]);
    assert.equal(body.hasNext, false);
  });

  test('ID を指定した一覧は、保護のフォルダの文書だけを載せない。', async () => {
    const api = await setup();
    const res = await api.list(
      'ids=docNoFolder1,docInPublic1,docInUnlist1,docInProtec1',
    );
    assert.deepEqual(await idsOf(res), [
      'docInPublic1',
      'docInUnlist1',
      'docNoFolder1',
    ]);
  });

  test('自分の文書の一覧には、フォルダの公開範囲によらず載せる。', async () => {
    const api = await setup();
    const res = await api.list('mine=true', {
      Cookie: await sessionCookie('doc-owner'),
    });
    assert.deepEqual(await idsOf(res), [
      'docInProtec1',
      'docInPublic1',
      'docInUnlist1',
      'docNoFolder1',
    ]);
  });
});

describe('階層のフォルダでの保護の継承 (文書)', () => {
  /** 親のフォルダの下に、子フォルダを作る。パスコードを指定すると、子も保護する。 */
  async function seedChild(
    api: ReturnType<typeof createApi>,
    parentId: string,
    id: string,
    passcode?: string,
  ) {
    const parent = await findFolderById(api.db, parentId);
    assert.ok(parent, '親のフォルダが見つかりません。');
    const { folder } = await createFolder(api.db, {
      title: `子 ${id}`,
      slug: `slug-${id}`,
      visibility: passcode ? 'protected' : 'public',
      passcode,
      acceptSubmissions: false,
      parent,
    });
    return folder;
  }

  test('保護の親の下の子の文書は、親の閲覧トークンで取得でき、認証が無ければ 401。', async () => {
    const api = createApi();
    const parent = await api.seedFolder('f1', 'protected');
    const child = await seedChild(api, 'f1', 'c1');
    api.seedDocument({ id: 'docInChild01', folderId: child.id });

    const denied = await api.get('docInChild01');
    assert.equal(denied.status, 401);
    assert.deepEqual(api.bucketReads, []);

    const token = await viewToken(
      getFolderViewSubject('f1'),
      parent.passcodeHash,
    );
    const cookie = buildFolderPasscodeSetCookieHeader('f1', token).split(
      ';',
    )[0];
    const allowed = await api.get('docInChild01', { Cookie: cookie });
    assert.equal(allowed.status, 200);
  });

  test('子が自分のパスコードを持つ場合、親の閲覧トークンでは取得できない。', async () => {
    const api = createApi();
    const parent = await api.seedFolder('f1', 'protected');
    const child = await seedChild(api, 'f1', 'c1', 'child-pass-1234');
    api.seedDocument({ id: 'docInChild01', folderId: child.id });

    const parentToken = await viewToken(
      getFolderViewSubject('f1'),
      parent.passcodeHash,
    );
    const parentCookie = buildFolderPasscodeSetCookieHeader(
      'f1',
      parentToken,
    ).split(';')[0];
    assert.equal(
      (await api.get('docInChild01', { Cookie: parentCookie })).status,
      401,
    );

    const childRow = await findFolderById(api.db, child.id);
    const childToken = await viewToken(
      getFolderViewSubject(child.id),
      childRow?.passcode_hash ?? '',
    );
    const childCookie = buildFolderPasscodeSetCookieHeader(
      child.id,
      childToken,
    ).split(';')[0];
    assert.equal(
      (await api.get('docInChild01', { Cookie: childCookie })).status,
      200,
    );
  });

  test('保護の親の下の子の文書は、全体の一覧と ID 指定の一覧に載らない。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'protected');
    const child = await seedChild(api, 'f1', 'c1');
    api.seedDocument({ id: 'docInChild01', folderId: child.id });
    api.seedDocument({ id: 'docNoFolder1' });
    const listed = (await (await api.list('')).json()) as DocumentListResponse;
    assert.deepEqual(
      listed.items.map((item) => item.id),
      ['docNoFolder1'],
    );
    const byIds = (await (
      await api.list('ids=docInChild01,docNoFolder1')
    ).json()) as DocumentListResponse;
    assert.deepEqual(
      byIds.items.map((item) => item.id),
      ['docNoFolder1'],
    );
  });
});

describe('階層のフォルダでの継承 (一覧と限定公開)', () => {
  /** 親のフォルダの下に、公開の子フォルダを作る。 */
  async function seedChild(
    api: ReturnType<typeof createApi>,
    parentId: string,
    id: string,
  ) {
    const parent = await findFolderById(api.db, parentId);
    assert.ok(parent, '親のフォルダが見つかりません。');
    const { folder } = await createFolder(api.db, {
      title: `子 ${id}`,
      slug: `slug-${id}`,
      visibility: 'public',
      acceptSubmissions: false,
      parent,
    });
    return folder;
  }

  test('保護の親の下の子を指定した一覧は、閲覧認証が無ければ 401。', async () => {
    const api = createApi();
    const parent = await api.seedFolder('f1', 'protected');
    await seedChild(api, 'f1', 'c1');
    assert.equal((await api.list('folder=slug-c1')).status, 401);

    const token = await viewToken(
      getFolderViewSubject('f1'),
      parent.passcodeHash,
    );
    const cookie = buildFolderPasscodeSetCookieHeader('f1', token).split(
      ';',
    )[0];
    assert.equal(
      (await api.list('folder=slug-c1', { Cookie: cookie })).status,
      200,
    );
  });

  test('限定公開の親の下の子の文書は、全体の一覧に載らず、ID を指定すれば載る。', async () => {
    const api = createApi();
    await api.seedFolder('f1', 'unlisted');
    const child = await seedChild(api, 'f1', 'c1');
    api.seedDocument({ id: 'docInChild01', folderId: child.id });
    api.seedDocument({ id: 'docNoFolder1' });
    const listed = (await (await api.list('')).json()) as DocumentListResponse;
    assert.deepEqual(
      listed.items.map((item) => item.id),
      ['docNoFolder1'],
    );
    const byIds = (await (
      await api.list('ids=docInChild01')
    ).json()) as DocumentListResponse;
    assert.deepEqual(
      byIds.items.map((item) => item.id),
      ['docInChild01'],
    );
    // 実効の公開範囲が公開でない子のフォルダ情報は、一覧の応答に出さない。
    assert.equal(byIds.items[0].folder, undefined);
  });
});
