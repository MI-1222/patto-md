/**
 * 文書の一覧の絞り込み (`mine`、`tag`、`folder`) と、一覧と詳細に含めるフォルダとタグの検査。
 *
 * 絞り込みは AND で組み合わせる。限定公開とパスコード保護のフォルダの slug は、
 * フォルダへ入る手がかりになるため、フォルダの URL を知る要求以外には返さない。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  type DocumentListResponse,
  type DocumentResponse,
  type FolderPlacement,
  EXPIRATION_APPROACHING_DAYS,
  EXPIRATION_GRACE_PERIOD_DAYS,
  computeFolderPlacement,
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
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

const JWT_SECRET = 'test-jwt-secret-for-list-filter';

type FolderVisibility = 'public' | 'unlisted' | 'protected';

/** 全マイグレーションを適用した SQLite を D1 の形で包み、API と準備の手段を返す。 */
function createApi() {
  const { db, sqlite } = createSqliteD1();
  const bucket = { get: async () => ({ text: async () => '# 本文' }) };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET };

  /** フォルダを登録し、パスコードのハッシュと管理用トークンを返す。slug は `slug-<id>`。 */
  const seedFolder = async (id: string, visibility: FolderVisibility) => {
    const passcodeHash =
      visibility === 'protected'
        ? await hashPasscode('folder-pass-1234')
        : null;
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
    return { passcodeHash, editToken };
  };

  /** 文書を登録する。作成日時は連番で、後に登録した文書ほど新しい。 */
  let sequence = 0;
  const seedDocument = (
    id: string,
    options: {
      folderId?: string | null;
      tags?: string[];
      visibility?: 'public' | 'unlisted' | 'protected';
      ownerUserId?: string;
      title?: string;
      /** 有効期限 (ISO 8601 文字列)。省くと無期限。 */
      expiresAt?: string | null;
    } = {},
  ) => {
    sequence++;
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, description, visibility, content_r2_key,
            owner_user_id, owner_provider, folder_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, 'github', ?, ?, ?)`,
      )
      .run(
        id,
        options.title ?? `題名 ${id}`,
        `概要 ${id}`,
        options.visibility ?? 'public',
        `exp-7d/uploads/${id}/content.md`,
        options.ownerUserId ?? 'doc-owner',
        options.folderId ?? null,
        new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
        options.expiresAt ?? null,
      );
    for (const tag of options.tags ?? []) {
      sqlite
        .prepare(
          `INSERT INTO document_tags (document_id, tag, doc_created_at)
           SELECT ?, ?, created_at FROM documents WHERE id = ?`,
        )
        .run(id, tag, id);
    }
  };

  /** 親の下に、公開の子フォルダを挿入する。slug は `slug-<id>`。 */
  const seedChildFolder = (parentId: string, id: string) => {
    const parent = sqlite
      .prepare(
        'SELECT path, depth, effective_visibility AS effectiveVisibility, access_root_id AS accessRootId FROM folders WHERE id = ?',
      )
      .get(parentId) as unknown as FolderPlacement;
    const computed = computeFolderPlacement({
      id,
      visibility: 'public',
      parent,
    });
    if (!computed.ok) throw new Error('子フォルダの配置の計算に失敗しました。');
    const { placement } = computed;
    sqlite
      .prepare(
        `INSERT INTO folders
           (id, slug, title, parent_id, path, depth, visibility, effective_visibility, access_root_id,
            owner_user_id, owner_provider)
         VALUES (?, ?, ?, ?, ?, ?, 'public', ?, ?, 'folder-owner', 'github')`,
      )
      .run(
        id,
        `slug-${id}`,
        `フォルダ ${id}`,
        parentId,
        placement.path,
        placement.depth,
        placement.effectiveVisibility,
        placement.accessRootId,
      );
  };

  const addAlias = (folderId: string, alias: string) =>
    sqlite
      .prepare(
        'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
      )
      .run(alias, folderId);

  const list = (query: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents?${query}`, { headers }, env);
  const get = (id: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents/${id}`, { headers }, env);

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
    seedChildFolder,
    seedDocument,
    addAlias,
    list,
    get,
    issuePat,
    sqlite,
  };
}

/** 一覧のレスポンスを読み、文書の ID の一覧を返す。 */
async function listIds(res: Response) {
  assert.equal(res.status, 200);
  const body = (await res.json()) as DocumentListResponse;
  return body.items.map((item) => item.id);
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

/** 保護のフォルダの閲覧認証を済ませた Cookie ヘッダーを返す。 */
async function folderViewCookie(folderId: string, passcodeHash: string | null) {
  assert.ok(passcodeHash, '保護のフォルダのパスコードハッシュが未設定です。');
  const { token } = await createViewToken(
    getFolderViewSubject(folderId),
    resolveViewTokenSecret({ JWT_SECRET }, passcodeHash),
  );
  return {
    Cookie: buildFolderPasscodeSetCookieHeader(folderId, token).split(';')[0],
  };
}

describe('タグによる絞り込み', () => {
  test('指定したタグを持つ文書だけを返す。タグは正規化して照合する。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { tags: ['memo', '設計'] });
    api.seedDocument('docAaaaaaa02', { tags: ['draft'] });
    api.seedDocument('docAaaaaaa03');
    assert.deepEqual(await listIds(await api.list('tag=memo')), [
      'docAaaaaaa01',
    ]);
    assert.deepEqual(await listIds(await api.list('tag=MEMO')), [
      'docAaaaaaa01',
    ]);
    assert.deepEqual(await listIds(await api.list('tag=none')), []);
  });

  test('各項目に、タグ順のタグと、フォルダに属さない場合の null を含める。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { tags: ['b', 'a'] });
    api.seedDocument('docAaaaaaa02');
    const body = (await (await api.list('')).json()) as DocumentListResponse;
    const byId = new Map(body.items.map((item) => [item.id, item]));
    assert.deepEqual(byId.get('docAaaaaaa01')?.tags, ['a', 'b']);
    assert.deepEqual(byId.get('docAaaaaaa02')?.tags, []);
    assert.equal(byId.get('docAaaaaaa01')?.folder, null);
  });

  test('パスコード保護の文書は、タグを伏せ、タグの絞り込みでも照合させない。', async () => {
    const api = createApi();
    api.seedDocument('docPublic0001', { tags: ['memo'] });
    api.seedDocument('docProtect01', {
      tags: ['secret'],
      visibility: 'protected',
    });
    const byTag = await api.list('ids=docProtect01&tag=secret');
    assert.deepEqual(await listIds(byTag), []);
    const noTag = (await (
      await api.list('ids=docProtect01')
    ).json()) as DocumentListResponse;
    assert.equal(noTag.items.length, 1);
    assert.ok(!('tags' in (noTag.items[0] ?? {})));
    assert.equal(noTag.items[0]?.description, null);
  });

  test('空白区切りの複数のタグは AND で、すべてのタグを持つ文書だけを返す。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { tags: ['a', 'b', 'c'] });
    api.seedDocument('docAaaaaaa02', { tags: ['a'] });
    api.seedDocument('docAaaaaaa03', { tags: ['b', 'c'] });
    api.seedDocument('docAaaaaaa04');
    assert.deepEqual(await listIds(await api.list('tag=a%20b')), [
      'docAaaaaaa01',
    ]);
    assert.deepEqual(await listIds(await api.list('tag=a+b')), [
      'docAaaaaaa01',
    ]);
    assert.deepEqual(await listIds(await api.list('tag=b%20c')), [
      'docAaaaaaa03',
      'docAaaaaaa01',
    ]);
    assert.deepEqual(await listIds(await api.list('tag=a%20b%20none')), []);
  });

  test('縦棒の OR、括弧、除外の式で絞り込める。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { tags: ['a', 'b', 'c'] });
    api.seedDocument('docAaaaaaa02', { tags: ['a'] });
    api.seedDocument('docAaaaaaa03', { tags: ['b', 'c'] });
    api.seedDocument('docAaaaaaa04', { tags: ['c'] });
    api.seedDocument('docAaaaaaa05');
    const ids = async (expression: string) =>
      (
        await listIds(await api.list(`tag=${encodeURIComponent(expression)}`))
      ).sort();
    assert.deepEqual(await ids('a | b'), [
      'docAaaaaaa01',
      'docAaaaaaa02',
      'docAaaaaaa03',
    ]);
    assert.deepEqual(await ids('(a | b) c'), ['docAaaaaaa01', 'docAaaaaaa03']);
    assert.deepEqual(await ids('c -a'), ['docAaaaaaa03', 'docAaaaaaa04']);
    assert.deepEqual(await ids('-(a | b | c)'), ['docAaaaaaa05']);
    assert.deepEqual(await ids('（a｜b）\u3000－ｃ'), ['docAaaaaaa02']);
  });

  test('除外の式でも、パスコード保護の文書は、タグの絞り込みに照合させない。', async () => {
    const api = createApi();
    api.seedDocument('docPublic0001', { tags: ['memo'] });
    api.seedDocument('docPublic0002');
    api.seedDocument('docProtect01', { tags: ['x'], visibility: 'protected' });
    const ids = (await listIds(await api.list('tag=-secret'))).sort();
    assert.deepEqual(ids, ['docPublic0001', 'docPublic0002']);
  });

  test('式の絞り込みを、フォルダと mine の指定と AND で組み合わせられる。', async () => {
    const api = createApi();
    await api.seedFolder('fld000000001', 'public');
    api.seedDocument('docInFolder01', {
      folderId: 'fld000000001',
      tags: ['a'],
    });
    api.seedDocument('docInFolder02', {
      folderId: 'fld000000001',
      tags: ['b'],
    });
    api.seedDocument('docInFolder03', { folderId: 'fld000000001' });
    api.seedDocument('docNoFolder01', { tags: ['a'] });
    api.seedDocument('docMine000001', { ownerUserId: 'me', tags: ['b'] });
    const cookie = await sessionCookie('me');
    assert.deepEqual(
      (
        await listIds(await api.list('folder=slug-fld000000001&tag=a%7Cb'))
      ).sort(),
      ['docInFolder01', 'docInFolder02'],
    );
    assert.deepEqual(
      await listIds(await api.list('folder=slug-fld000000001&tag=-a%20-b')),
      ['docInFolder03'],
    );
    assert.deepEqual(
      await listIds(await api.list('mine=1&tag=a%7Cb', cookie)),
      ['docMine000001'],
    );
  });

  test('不正なタグの式と、不正な mine の指定は 400。', async () => {
    const api = createApi();
    for (const expression of ['a,b', '(a', 'a%20%7C', '%20%20', '--a']) {
      assert.equal(
        (await api.list(`tag=${expression}`)).status,
        400,
        `式: ${expression}`,
      );
    }
    const tooMany = Array.from({ length: 21 }, (_, index) => `t${index}`);
    assert.equal(
      (await api.list(`tag=${encodeURIComponent(tooMany.join(' '))}`)).status,
      400,
    );
    assert.equal((await api.list('mine=yes')).status, 400);
    assert.equal((await api.list('folder=%E3%81%82%20')).status, 400);
  });
});

describe('mine との組み合わせ', () => {
  test('mine は自分の文書に絞り、tag と AND で組み合わせる。owner=me も同じ。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { tags: ['memo'], ownerUserId: 'me' });
    api.seedDocument('docAaaaaaa02', { ownerUserId: 'me' });
    api.seedDocument('docAaaaaaa03', { tags: ['memo'], ownerUserId: 'other' });
    const cookie = await sessionCookie('me');
    assert.deepEqual(
      (await listIds(await api.list('mine=true', cookie))).sort(),
      ['docAaaaaaa01', 'docAaaaaaa02'],
    );
    assert.deepEqual(await listIds(await api.list('mine=1&tag=memo', cookie)), [
      'docAaaaaaa01',
    ]);
    assert.deepEqual(
      (await listIds(await api.list('owner=me', cookie))).sort(),
      ['docAaaaaaa01', 'docAaaaaaa02'],
    );
  });

  test('空の mine と owner=me の組み合わせも、自分の文書に絞る。', async () => {
    const api = createApi();
    api.seedDocument('docMineAaaa1', { ownerUserId: 'me' });
    api.seedDocument('docOtherAaa1', { ownerUserId: 'other' });
    const cookie = await sessionCookie('me');
    assert.deepEqual(await listIds(await api.list('mine=&owner=me', cookie)), [
      'docMineAaaa1',
    ]);
  });

  test('mine は、フォルダの種類によらず、所属するフォルダの要約を含める。', async () => {
    const api = createApi();
    await api.seedFolder('unl', 'unlisted');
    await api.seedFolder('prt', 'protected');
    api.seedDocument('docInUnl0001', { folderId: 'unl', ownerUserId: 'me' });
    api.seedDocument('docInPrt0001', { folderId: 'prt', ownerUserId: 'me' });
    const body = (await (
      await api.list('mine=true', await sessionCookie('me'))
    ).json()) as DocumentListResponse;
    const slugs = body.items.map((item) => item.folder?.slug).sort();
    assert.deepEqual(slugs, ['slug-prt', 'slug-unl']);
  });

  test('mine=false と owner=me の組み合わせも、自分の文書に絞る。', async () => {
    const api = createApi();
    api.seedDocument('docMineAaaa1', { ownerUserId: 'me' });
    api.seedDocument('docOtherAaa1', { ownerUserId: 'other' });
    assert.deepEqual(
      await listIds(
        await api.list('mine=false&owner=me', await sessionCookie('me')),
      ),
      ['docMineAaaa1'],
    );
  });

  test('所有者の mine は、パスコード保護の文書をタグで引ける。', async () => {
    const api = createApi();
    api.seedDocument('docProtect01', {
      tags: ['secret'],
      visibility: 'protected',
      ownerUserId: 'me',
    });
    const body = (await (
      await api.list('mine=true&tag=secret', await sessionCookie('me'))
    ).json()) as DocumentListResponse;
    assert.deepEqual(
      body.items.map((item) => item.id),
      ['docProtect01'],
    );
    assert.deepEqual(body.items[0]?.tags, ['secret']);
  });

  test('mine=false は絞り込まない。ログインが無い mine は 401。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { ownerUserId: 'me' });
    assert.deepEqual(await listIds(await api.list('mine=false')), [
      'docAaaaaaa01',
    ]);
    assert.equal((await api.list('mine=true')).status, 401);
  });

  test('mine とフォルダの指定は、フォルダの外の自分の文書を含めない。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docInFolder01', { folderId: 'pub', ownerUserId: 'me' });
    api.seedDocument('docOutside001', { ownerUserId: 'me' });
    const res = await api.list(
      'mine=true&folder=slug-pub',
      await sessionCookie('me'),
    );
    assert.deepEqual(await listIds(res), ['docInFolder01']);
  });

  test('mine の認証に失敗した応答は、共有キャッシュに保存させない。', async () => {
    const api = createApi();
    const noScopePat = await api.issuePat('github:me', ['documents:write']);
    const cases: Array<{
      name: string;
      headers: Record<string, string>;
      status: number;
    }> = [
      { name: '未ログイン', headers: {}, status: 401 },
      {
        name: '無効な PAT',
        headers: { Authorization: `Bearer ${generatePat()}` },
        status: 401,
      },
      {
        name: 'スコープの無い PAT',
        headers: { Authorization: `Bearer ${noScopePat}` },
        status: 403,
      },
    ];
    for (const { name, headers, status } of cases) {
      const res = await api.list('mine=true', headers);
      assert.equal(res.status, status, name);
      assert.equal(res.headers.get('Cache-Control'), 'no-store', name);
    }
  });

  test('mine とフォルダの指定は、パスコード保護のフォルダでも、自分の文書だけを返す。', async () => {
    const api = createApi();
    await api.seedFolder('prt', 'protected');
    api.seedDocument('docMineAaaa1', { folderId: 'prt', ownerUserId: 'me' });
    api.seedDocument('docOtherAaa1', { folderId: 'prt', ownerUserId: 'other' });
    const res = await api.list(
      'mine=true&folder=slug-prt',
      await sessionCookie('me'),
    );
    assert.deepEqual(await listIds(res), ['docMineAaaa1']);
    const body = (await (
      await api.list('mine=true&folder=slug-prt', await sessionCookie('me'))
    ).json()) as DocumentListResponse;
    assert.equal(body.items[0]?.folder?.slug, 'slug-prt');
  });
});

describe('フォルダによる絞り込み', () => {
  test('公開のフォルダの文書だけを返す。別名でも同じ。フォルダの要約を含める。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    await api.seedFolder('other', 'public');
    api.addAlias('pub', 'old-name');
    api.seedDocument('docInPub0001', { folderId: 'pub', tags: ['a'] });
    api.seedDocument('docInPub0002', { folderId: 'pub', tags: ['b'] });
    api.seedDocument('docInOther01', { folderId: 'other' });
    api.seedDocument('docNoFolder1');
    assert.deepEqual(
      (await listIds(await api.list('folder=slug-pub'))).sort(),
      ['docInPub0001', 'docInPub0002'],
    );
    assert.deepEqual(
      (await listIds(await api.list('folder=old-name'))).sort(),
      ['docInPub0001', 'docInPub0002'],
    );
    assert.deepEqual(await listIds(await api.list('folder=slug-pub&tag=b')), [
      'docInPub0002',
    ]);
    const res = await api.list('folder=slug-pub');
    assert.equal(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    const body = (await res.json()) as DocumentListResponse;
    assert.deepEqual(body.items[0]?.folder, {
      id: 'pub',
      slug: 'slug-pub',
      title: 'フォルダ pub',
    });
  });

  test('存在しないフォルダは、空の一覧を返す。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01');
    assert.deepEqual(
      await listIds(await api.list('folder=no-such-folder')),
      [],
    );
  });

  test('限定公開のフォルダは、slug を指定すれば文書を返す。全体の一覧には出さない。', async () => {
    const api = createApi();
    await api.seedFolder('unl', 'unlisted');
    api.seedDocument('docInUnl0001', { folderId: 'unl' });
    assert.deepEqual(await listIds(await api.list('folder=slug-unl')), [
      'docInUnl0001',
    ]);
    assert.deepEqual(await listIds(await api.list('')), []);
  });

  test('パスコード保護のフォルダは、認証が無いと 401 で、題名を返さない。', async () => {
    const api = createApi();
    await api.seedFolder('prt', 'protected');
    api.seedDocument('docInPrt0001', { folderId: 'prt' });
    const res = await api.list('folder=slug-prt');
    assert.equal(res.status, 401);
    assert.equal(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    const text = await res.text();
    assert.ok(!text.includes('題名'), text);
    assert.deepEqual(
      (JSON.parse(text) as { folder: { slug: string } }).folder,
      {
        id: 'prt',
        slug: 'slug-prt',
        title: 'フォルダ prt',
      },
    );
  });

  test('パスコード保護のフォルダは、閲覧認証とフォルダ管理者の認証があれば、文書を返す。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('prt', 'protected');
    api.seedDocument('docInPrt0001', { folderId: 'prt' });
    const viewer = await folderViewCookie('prt', folder.passcodeHash);
    assert.deepEqual(await listIds(await api.list('folder=slug-prt', viewer)), [
      'docInPrt0001',
    ]);
    for (const headers of [
      { Authorization: `Bearer ${folder.editToken}` },
      await sessionCookie('folder-owner'),
    ]) {
      assert.deepEqual(
        await listIds(await api.list('folder=slug-prt', headers)),
        ['docInPrt0001'],
      );
    }
    const stranger = await api.list(
      'folder=slug-prt',
      await sessionCookie('stranger'),
    );
    assert.equal(stranger.status, 401);
  });

  test('フォルダ管理者の PAT は、スコープがあれば保護のフォルダの文書を返す。', async () => {
    const api = createApi();
    await api.seedFolder('prt', 'protected');
    api.seedDocument('docInPrt0001', { folderId: 'prt' });
    const ownerPat = await api.issuePat('github:folder-owner', [
      'documents:read',
    ]);
    const strangerPat = await api.issuePat('github:stranger', [
      'documents:read',
    ]);
    const noScopePat = await api.issuePat('github:folder-owner', [
      'documents:write',
    ]);
    assert.deepEqual(
      await listIds(
        await api.list('folder=slug-prt', {
          Authorization: `Bearer ${ownerPat}`,
        }),
      ),
      ['docInPrt0001'],
    );
    for (const pat of [strangerPat, noScopePat]) {
      const res = await api.list('folder=slug-prt', {
        Authorization: `Bearer ${pat}`,
      });
      assert.equal(res.status, 401);
    }
  });

  test('限定公開とパスコード保護のフォルダを指定した一覧は、フォルダの要約を含める。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('prt', 'protected');
    await api.seedFolder('unl', 'unlisted');
    api.seedDocument('docInPrt0001', { folderId: 'prt' });
    api.seedDocument('docInUnl0001', { folderId: 'unl' });
    const viewer = await folderViewCookie('prt', folder.passcodeHash);
    const prt = (await (
      await api.list('folder=slug-prt', viewer)
    ).json()) as DocumentListResponse;
    const unl = (await (
      await api.list('folder=slug-unl')
    ).json()) as DocumentListResponse;
    assert.equal(prt.items[0]?.folder?.slug, 'slug-prt');
    assert.equal(unl.items[0]?.folder?.slug, 'slug-unl');
  });

  test('フォルダ管理者も、パスコード保護の文書は、タグで引けない。閲覧者には限定公開の文書を返さない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('pub', 'public');
    api.seedDocument('docProtect01', {
      folderId: 'pub',
      tags: ['secret'],
      visibility: 'protected',
    });
    api.seedDocument('docUnlisted01', {
      folderId: 'pub',
      visibility: 'unlisted',
    });
    const admin = { Authorization: `Bearer ${folder.editToken}` };
    assert.deepEqual(
      await listIds(await api.list('folder=slug-pub&tag=secret', admin)),
      [],
    );
    const prt = await api.seedFolder('prt', 'protected');
    api.seedDocument('docInPrt0001', { folderId: 'prt' });
    api.seedDocument('docInPrt0002', {
      folderId: 'prt',
      visibility: 'unlisted',
    });
    const viewer = await folderViewCookie('prt', prt.passcodeHash);
    assert.deepEqual(await listIds(await api.list('folder=slug-prt', viewer)), [
      'docInPrt0001',
    ]);
  });

  test('ids と保護のフォルダの併用は、認証が無ければ 401、あれば返す。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('prt', 'protected');
    api.seedDocument('docInPrt0001', { folderId: 'prt' });
    assert.equal(
      (await api.list('ids=docInPrt0001&folder=slug-prt')).status,
      401,
    );
    const viewer = await folderViewCookie('prt', folder.passcodeHash);
    assert.deepEqual(
      await listIds(await api.list('ids=docInPrt0001&folder=slug-prt', viewer)),
      ['docInPrt0001'],
    );
    assert.deepEqual(await listIds(await api.list('ids=docInPrt0001')), []);
  });

  test('ids とフォルダ、ids とタグの併用と、絞り込み後の件数。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docInPub0001', { folderId: 'pub', tags: ['a'] });
    api.seedDocument('docInPub0002', { folderId: 'pub' });
    api.seedDocument('docNoFolder1', { tags: ['a'] });
    const byFolder = (await (
      await api.list('ids=docInPub0001,docNoFolder1&folder=slug-pub')
    ).json()) as DocumentListResponse;
    assert.deepEqual(
      byFolder.items.map((item) => item.id),
      ['docInPub0001'],
    );
    const byTag = (await (
      await api.list('ids=docInPub0001,docInPub0002,docNoFolder1&tag=a')
    ).json()) as DocumentListResponse;
    assert.deepEqual(byTag.items.map((item) => item.id).sort(), [
      'docInPub0001',
      'docNoFolder1',
    ]);
    const paged = (await (
      await api.list('folder=slug-pub&limit=1')
    ).json()) as DocumentListResponse;
    assert.equal(paged.hasNext, true);
    assert.equal(paged.items.length, 1);
  });

  test('フォルダ内の限定公開の文書は、管理者にだけ返す。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('pub', 'public');
    api.seedDocument('docPublic0001', { folderId: 'pub' });
    api.seedDocument('docUnlisted01', {
      folderId: 'pub',
      visibility: 'unlisted',
    });
    assert.deepEqual(await listIds(await api.list('folder=slug-pub')), [
      'docPublic0001',
    ]);
    assert.deepEqual(
      (
        await listIds(
          await api.list('folder=slug-pub', {
            Authorization: `Bearer ${folder.editToken}`,
          }),
        )
      ).sort(),
      ['docPublic0001', 'docUnlisted01'],
    );
  });
});

describe('タイトルによる絞り込み (q)', () => {
  test('フォルダの文書を、題名に q を含むものだけに絞る。ASCII の英字の大文字と小文字は区別しない。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docAlpha0001', { folderId: 'pub', title: 'Rust 入門' });
    api.seedDocument('docAlpha0002', { folderId: 'pub', title: '設計メモ' });
    api.seedDocument('docAlpha0003', { folderId: 'pub', title: 'rustの設計' });
    assert.deepEqual(
      (await listIds(await api.list('folder=slug-pub&q=RUST'))).sort(),
      ['docAlpha0001', 'docAlpha0003'],
    );
    assert.deepEqual(
      await listIds(
        await api.list(`folder=slug-pub&q=${encodeURIComponent('メモ')}`),
      ),
      ['docAlpha0002'],
    );
    assert.deepEqual(
      await listIds(await api.list('folder=slug-pub&q=none')),
      [],
    );
  });

  test('q の % と _ と \\ は、ワイルドカードや記号ではなく、そのままの文字として照合する。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docWild00001', { folderId: 'pub', title: '100% 達成' });
    api.seedDocument('docWild00002', { folderId: 'pub', title: 'a_b' });
    api.seedDocument('docWild00003', { folderId: 'pub', title: 'axb' });
    api.seedDocument('docWild00004', { folderId: 'pub', title: 'c\\d' });
    assert.deepEqual(await listIds(await api.list('folder=slug-pub&q=%25')), [
      'docWild00001',
    ]);
    assert.deepEqual(await listIds(await api.list('folder=slug-pub&q=a_b')), [
      'docWild00002',
    ]);
    assert.deepEqual(await listIds(await api.list('folder=slug-pub&q=%5C')), [
      'docWild00004',
    ]);
  });

  test('前後の空白は無視する。空白だけの q は、指定が無いものとして扱う。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docTrim00001', { folderId: 'pub', title: '設計' });
    api.seedDocument('docTrim00002', { folderId: 'pub', title: '運用' });
    assert.deepEqual(
      await listIds(
        await api.list(`folder=slug-pub&q=${encodeURIComponent('  設計 ')}`),
      ),
      ['docTrim00001'],
    );
    assert.deepEqual(
      (await listIds(await api.list('folder=slug-pub&q=%20%20'))).sort(),
      ['docTrim00001', 'docTrim00002'],
    );
    assert.deepEqual(
      (await listIds(await api.list('folder=slug-pub&q='))).sort(),
      ['docTrim00001', 'docTrim00002'],
    );
  });

  test('子孫のフォルダの文書も、descendants で含めて絞れる。フォルダの外の文書は含めない。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    await api.seedFolder('other', 'public');
    api.seedChildFolder('pub', 'kid');
    api.seedDocument('docDesc00001', { folderId: 'pub', title: 'メモ A' });
    api.seedDocument('docDesc00002', { folderId: 'kid', title: 'メモ B' });
    api.seedDocument('docDesc00003', { folderId: 'kid', title: '別件' });
    api.seedDocument('docDesc00004', { folderId: 'other', title: 'メモ C' });
    api.seedDocument('docDesc00005', { title: 'メモ D' });
    const q = encodeURIComponent('メモ');
    assert.deepEqual(
      (
        await listIds(await api.list(`folder=slug-pub&descendants=true&q=${q}`))
      ).sort(),
      ['docDesc00001', 'docDesc00002'],
    );
    assert.deepEqual(await listIds(await api.list(`folder=slug-pub&q=${q}`)), [
      'docDesc00001',
    ]);
  });

  test('tag、mine と AND で組み合わせられる。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docAnd000001', {
      folderId: 'pub',
      title: '設計 一',
      tags: ['a'],
      ownerUserId: 'me',
    });
    api.seedDocument('docAnd000002', {
      folderId: 'pub',
      title: '設計 二',
      tags: ['b'],
      ownerUserId: 'me',
    });
    api.seedDocument('docAnd000003', { title: '設計 三', ownerUserId: 'me' });
    api.seedDocument('docAnd000004', {
      title: '設計 四',
      ownerUserId: 'someone',
    });
    const q = encodeURIComponent('設計');
    assert.deepEqual(
      await listIds(await api.list(`folder=slug-pub&tag=a&q=${q}`)),
      ['docAnd000001'],
    );
    assert.deepEqual(
      (
        await listIds(
          await api.list(`mine=true&q=${q}`, await sessionCookie('me')),
        )
      ).sort(),
      ['docAnd000001', 'docAnd000002', 'docAnd000003'],
    );
  });

  test('管理者以外には、公開範囲が公開でない文書を、題名が一致しても返さない。', async () => {
    const api = createApi();
    const { editToken } = await api.seedFolder('pub', 'public');
    api.seedDocument('docHide00001', { folderId: 'pub', title: '秘密 公開' });
    api.seedDocument('docHide00002', {
      folderId: 'pub',
      title: '秘密 限定',
      visibility: 'unlisted',
    });
    const q = encodeURIComponent('秘密');
    assert.deepEqual(await listIds(await api.list(`folder=slug-pub&q=${q}`)), [
      'docHide00001',
    ]);
    assert.deepEqual(
      (
        await listIds(
          await api.list(`folder=slug-pub&q=${q}`, {
            Authorization: `Bearer ${editToken}`,
          }),
        )
      ).sort(),
      ['docHide00001', 'docHide00002'],
    );
  });

  test('期限切れの文書と削除済みの文書は、題名が一致しても返さない。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docLive00001', {
      folderId: 'pub',
      title: '一致 生きている',
    });
    api.seedDocument('docExp000001', {
      folderId: 'pub',
      title: '一致 期限切れ',
    });
    api.seedDocument('docDel000001', { folderId: 'pub', title: '一致 削除' });
    api.sqlite
      .prepare(
        "UPDATE documents SET expires_at = '2000-01-01T00:00:00.000Z' WHERE id = 'docExp000001'",
      )
      .run();
    api.sqlite
      .prepare(
        "UPDATE documents SET status = 'deleted' WHERE id = 'docDel000001'",
      )
      .run();
    assert.deepEqual(
      await listIds(
        await api.list(`folder=slug-pub&q=${encodeURIComponent('一致')}`),
      ),
      ['docLive00001'],
    );
  });

  test('パスコード保護のフォルダは、q を付けても、認証が無ければ 401 で題名を返さない。', async () => {
    const api = createApi();
    await api.seedFolder('prt', 'protected');
    api.seedDocument('docSecret001', { folderId: 'prt', title: '秘密の題名' });
    const res = await api.list(
      `folder=slug-prt&q=${encodeURIComponent('秘密')}`,
    );
    assert.equal(res.status, 401);
    assert.ok(!(await res.text()).includes('秘密の題名'));
  });

  test('mine と folder と q を併用すると、フォルダの中の自分の文書のうち、題名が一致するものだけを返す。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docMine000001', {
      folderId: 'pub',
      title: '設計 自分',
      ownerUserId: 'me',
    });
    api.seedDocument('docMine000002', {
      folderId: 'pub',
      title: '運用 自分',
      ownerUserId: 'me',
    });
    api.seedDocument('docOther00001', {
      folderId: 'pub',
      title: '設計 他人',
      ownerUserId: 'someone',
    });
    api.seedDocument('docMine000003', { title: '設計 外', ownerUserId: 'me' });
    assert.deepEqual(
      await listIds(
        await api.list(
          `mine=true&folder=slug-pub&q=${encodeURIComponent('設計')}`,
          await sessionCookie('me'),
        ),
      ),
      ['docMine000001'],
    );
  });

  test('ページ送りと併用でき、次のページの有無は絞り込み後の件数で決まる。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    for (let i = 1; i <= 5; i++) {
      api.seedDocument(`docPage0000${i}`, {
        folderId: 'pub',
        title: `一致 ${i}`,
      });
    }
    api.seedDocument('docPage00009', { folderId: 'pub', title: '無関係' });
    const first = (await (
      await api.list(
        `folder=slug-pub&q=${encodeURIComponent('一致')}&limit=3&page=1`,
      )
    ).json()) as DocumentListResponse;
    assert.equal(first.items.length, 3);
    assert.equal(first.hasNext, true);
    const second = (await (
      await api.list(
        `folder=slug-pub&q=${encodeURIComponent('一致')}&limit=3&page=2`,
      )
    ).json()) as DocumentListResponse;
    assert.equal(second.items.length, 2);
    assert.equal(second.hasNext, false);
  });

  test('folder も mine も指定しない q は、全件の走査を避けるため 400。ids との併用も同じ。', async () => {
    const api = createApi();
    assert.equal((await api.list('q=abc')).status, 400);
    assert.equal((await api.list('q=abc&tag=a')).status, 400);
    assert.equal((await api.list('q=abc&ids=docAnd000001')).status, 400);
  });

  test('長すぎる q は 400。上限ちょうどは受け付ける。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    assert.equal(
      (await api.list(`folder=slug-pub&q=${'a'.repeat(100)}`)).status,
      200,
    );
    assert.equal(
      (await api.list(`folder=slug-pub&q=${'a'.repeat(101)}`)).status,
      400,
    );
  });
});

describe('一覧と詳細に含めるフォルダの要約', () => {
  test('全体の一覧は、公開のフォルダの要約だけを含める。ids で引く限定公開のフォルダは含めない。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    await api.seedFolder('unl', 'unlisted');
    api.seedDocument('docInPub0001', { folderId: 'pub' });
    api.seedDocument('docInUnl0001', { folderId: 'unl' });
    const body = (await (
      await api.list('ids=docInPub0001,docInUnl0001')
    ).json()) as DocumentListResponse;
    const byId = new Map(body.items.map((item) => [item.id, item]));
    assert.equal(byId.get('docInPub0001')?.folder?.slug, 'slug-pub');
    assert.ok(byId.has('docInUnl0001'));
    assert.ok(!('folder' in (byId.get('docInUnl0001') ?? {})));
  });

  test('詳細は、タグと、公開のフォルダの要約を含める。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docInPub0001', { folderId: 'pub', tags: ['b', 'a'] });
    const res = await api.get('docInPub0001');
    assert.equal(res.status, 200);
    const body = (await res.json()) as DocumentResponse;
    assert.deepEqual(body.tags, ['a', 'b']);
    assert.deepEqual(body.folder, {
      id: 'pub',
      slug: 'slug-pub',
      title: 'フォルダ pub',
    });
  });

  test('詳細は、フォルダに属さない文書の folder を null、タグが無ければ空の配列にする。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01');
    const body = (await (
      await api.get('docAaaaaaa01')
    ).json()) as DocumentResponse;
    assert.equal(body.folder, null);
    assert.deepEqual(body.tags, []);
  });

  test('詳細は、認証済みの保護のフォルダの要約も含めない。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('prt', 'protected');
    api.seedDocument('docInPrt0001', { folderId: 'prt', tags: ['x'] });
    const res = await api.get(
      'docInPrt0001',
      await folderViewCookie('prt', folder.passcodeHash),
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as DocumentResponse;
    assert.ok(!('folder' in body));
    assert.deepEqual(body.tags, ['x']);
  });

  test('詳細は、限定公開のフォルダの要約を含めない。', async () => {
    const api = createApi();
    await api.seedFolder('unl', 'unlisted');
    api.seedDocument('docInUnl0001', { folderId: 'unl', tags: ['x'] });
    const res = await api.get('docInUnl0001');
    assert.equal(res.status, 200);
    const body = (await res.json()) as DocumentResponse;
    assert.ok(!('folder' in body));
    assert.deepEqual(body.tags, ['x']);
  });
});

describe('有効期限の状態での絞り込み (expiry)', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  /** 現在から指定の日数ずらした日時の ISO 8601 文字列。 */
  const fromNow = (days: number) =>
    new Date(Date.now() + days * DAY_MS).toISOString();

  /** 自分の文書を 5 種類 (期限が近い、期限が遠い、猶予中、猶予も過ぎた、無期限) 登録する。 */
  function seedExpiryDocuments() {
    const api = createApi();
    api.seedDocument('docNear00001', {
      ownerUserId: 'me',
      expiresAt: fromNow(1),
    });
    api.seedDocument('docFar000001', {
      ownerUserId: 'me',
      expiresAt: fromNow(30),
    });
    api.seedDocument('docGrace0001', {
      ownerUserId: 'me',
      expiresAt: fromNow(-2),
    });
    api.seedDocument('docGone00001', {
      ownerUserId: 'me',
      expiresAt: fromNow(-30),
    });
    api.seedDocument('docNever0001', { ownerUserId: 'me' });
    api.seedDocument('docOther0001', {
      ownerUserId: 'someone',
      expiresAt: fromNow(1),
    });
    return api;
  }

  test('approaching は、期限内で期限が近い自分の文書だけを返す。', async () => {
    const api = seedExpiryDocuments();

    assert.deepEqual(
      await listIds(
        await api.list(
          'mine=true&expiry=approaching',
          await sessionCookie('me'),
        ),
      ),
      ['docNear00001'],
    );
  });

  test('grace は、期限を過ぎて猶予の期間内にある自分の文書だけを返し、猶予も過ぎた文書は含めない。', async () => {
    const api = seedExpiryDocuments();

    assert.deepEqual(
      await listIds(
        await api.list('mine=true&expiry=grace', await sessionCookie('me')),
      ),
      ['docGrace0001'],
    );
  });

  test('never は、無期限の自分の文書だけを返す。', async () => {
    const api = seedExpiryDocuments();

    assert.deepEqual(
      await listIds(
        await api.list('mine=true&expiry=never', await sessionCookie('me')),
      ),
      ['docNever0001'],
    );
  });

  test('approaching は、期限の近い順に並べる (登録順や作成日時の順ではない)。', async () => {
    const api = createApi();
    // 作成日時の新しい順なら [docSoon, docLater] になる。期限の近い順は [docLater, docSoon]。
    api.seedDocument('docSoon00001', {
      ownerUserId: 'me',
      expiresAt: fromNow(2),
    });
    api.seedDocument('docLater0001', {
      ownerUserId: 'me',
      expiresAt: fromNow(1),
    });

    assert.deepEqual(
      await listIds(
        await api.list(
          'mine=true&expiry=approaching',
          await sessionCookie('me'),
        ),
      ),
      ['docLater0001', 'docSoon00001'],
    );
  });

  test('grace は、期限の古い順 (削除が近い順) に並べる。', async () => {
    const api = createApi();
    api.seedDocument('docNewer0001', {
      ownerUserId: 'me',
      expiresAt: fromNow(-1),
    });
    api.seedDocument('docOlder0001', {
      ownerUserId: 'me',
      expiresAt: fromNow(-5),
    });

    assert.deepEqual(
      await listIds(
        await api.list('mine=true&expiry=grace', await sessionCookie('me')),
      ),
      ['docOlder0001', 'docNewer0001'],
    );
  });

  test('approaching の閾値の前後と、grace の猶予の期間の前後で、含める文書が切り替わる。', async () => {
    const api = createApi();
    api.seedDocument('docAppIn0001', {
      ownerUserId: 'me',
      expiresAt: fromNow(EXPIRATION_APPROACHING_DAYS - 0.5),
    });
    api.seedDocument('docAppOut001', {
      ownerUserId: 'me',
      expiresAt: fromNow(EXPIRATION_APPROACHING_DAYS + 0.5),
    });
    api.seedDocument('docGraceIn01', {
      ownerUserId: 'me',
      expiresAt: fromNow(-(EXPIRATION_GRACE_PERIOD_DAYS - 0.5)),
    });
    api.seedDocument('docGraceOut1', {
      ownerUserId: 'me',
      expiresAt: fromNow(-(EXPIRATION_GRACE_PERIOD_DAYS + 0.5)),
    });
    const cookie = await sessionCookie('me');

    assert.deepEqual(
      await listIds(await api.list('mine=true&expiry=approaching', cookie)),
      ['docAppIn0001'],
    );
    assert.deepEqual(
      await listIds(await api.list('mine=true&expiry=grace', cookie)),
      ['docGraceIn01'],
    );
  });

  test('タグと組み合わせると、AND で絞る。', async () => {
    const api = createApi();
    api.seedDocument('docTagged001', {
      ownerUserId: 'me',
      expiresAt: fromNow(1),
      tags: ['a'],
    });
    api.seedDocument('docPlain0001', {
      ownerUserId: 'me',
      expiresAt: fromNow(1),
    });

    assert.deepEqual(
      await listIds(
        await api.list(
          'mine=true&expiry=approaching&tag=a',
          await sessionCookie('me'),
        ),
      ),
      ['docTagged001'],
    );
  });

  test('mine なしで指定すると 400 を返す。', async () => {
    const api = seedExpiryDocuments();

    assert.equal((await api.list('expiry=approaching')).status, 400);
  });

  test('未知の値は 400 を返す。', async () => {
    const api = seedExpiryDocuments();

    assert.equal(
      (await api.list('mine=true&expiry=soon', await sessionCookie('me')))
        .status,
      400,
    );
  });
});
