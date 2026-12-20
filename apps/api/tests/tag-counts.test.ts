/**
 * タグの件数の一覧 (`GET /api/tags`) の検査。
 *
 * 範囲 (全体の公開一覧、`mine`、`folder`) ごとに、数える文書、件数の並び、前方一致、件数の上限、
 * 認可、キャッシュの扱い、実行計画を確かめる。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  generateCapabilityToken,
  generatePat,
  hashPat,
  hashToken,
  PUBLIC_TAG_COUNT_RECENT_DOCUMENTS,
  type TagCountResponse,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { hashPasscode } from '../src/lib/auth/passcode.ts';
import { createSessionToken } from '../src/lib/auth/session.ts';
import { tagsRouter } from '../src/routes/tags.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';
import { insertTopLevelFolder } from './helpers/folder-rows.ts';

const JWT_SECRET = 'test-jwt-secret-for-tag-counts';

type FolderVisibility = 'public' | 'unlisted' | 'protected';

interface QueryRecord {
  sql: string;
  params: unknown[];
}

function createApi() {
  const { db, sqlite } = createSqliteD1();
  const queries: QueryRecord[] = [];
  const recording = {
    prepare(sql: string) {
      const statement = db.prepare(sql);
      return {
        bind(...params: unknown[]) {
          queries.push({ sql, params });
          return statement.bind(...params);
        },
        first: () => statement.first(),
        all: () => statement.all(),
        run: () => statement.run(),
      };
    },
    batch: (statements: D1PreparedStatement[]) => db.batch(statements),
  } as unknown as D1Database;
  const app = new Hono<AppEnv>();
  app.route('/api/tags', tagsRouter);
  const env = { DB: recording, JWT_SECRET };

  const seedFolder = async (id: string, visibility: FolderVisibility) => {
    const editToken = generateCapabilityToken('edit');
    insertTopLevelFolder(sqlite, {
      id,
      slug: `slug-${id}`,
      title: `フォルダ ${id}`,
      visibility,
      passcodeHash:
        visibility === 'protected'
          ? await hashPasscode('folder-pass-1234')
          : null,
      ownerUserId: 'folder-owner',
      ownerProvider: 'github',
      editTokenHash: await hashToken(editToken),
    });
    return { editToken };
  };

  let sequence = 0;
  const seedDocument = (
    id: string,
    options: {
      folderId?: string | null;
      tags?: string[];
      visibility?: 'public' | 'unlisted' | 'protected';
      ownerUserId?: string;
      status?: string;
      expiresAt?: string | null;
      createdAt?: string;
    } = {},
  ) => {
    sequence++;
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, visibility, content_r2_key, owner_user_id, owner_provider,
            folder_id, status, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, 'github', ?, ?, ?, ?)`,
      )
      .run(
        id,
        `題名 ${id}`,
        options.visibility ?? 'public',
        `exp-7d/uploads/${id}/content.md`,
        options.ownerUserId ?? 'doc-owner',
        options.folderId ?? null,
        options.status ?? 'published',
        options.expiresAt ?? null,
        options.createdAt ??
          new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString(),
      );
    for (const tag of options.tags ?? []) {
      const result = sqlite
        .prepare(
          `INSERT INTO document_tags (document_id, tag, doc_created_at)
           SELECT ?, ?, created_at FROM documents WHERE id = ?`,
        )
        .run(id, tag, id);
      assert.equal(Number(result.changes), 1, '文書が存在しません。');
    }
  };

  const get = (query: string, headers: Record<string, string> = {}) =>
    app.request(`/api/tags?${query}`, { headers }, env);

  /** 直前のタグの件数の問い合わせの実行計画。 */
  const lastPlan = () => {
    const query = queries.findLast((q) => q.sql.includes('FROM document_tags'));
    assert.ok(query, 'タグの件数の問い合わせが記録されていません。');
    return sqlite
      .prepare(`EXPLAIN QUERY PLAN ${query.sql}`)
      .all(...(query.params as never[]))
      .map((row) => String(row.detail));
  };

  const addAlias = (folderId: string, alias: string) =>
    sqlite
      .prepare(
        'INSERT INTO folder_aliases (alias_slug, folder_id) VALUES (?, ?)',
      )
      .run(alias, folderId);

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
    addAlias,
    issuePat,
    get,
    sqlite,
    queries,
    lastPlan,
  };
}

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

async function counts(res: Response) {
  assert.equal(res.status, 200);
  const body = (await res.json()) as TagCountResponse;
  return Object.fromEntries(body.items.map((item) => [item.tag, item.count]));
}

describe('全体の公開一覧のタグの件数', () => {
  test('公開中の公開の文書だけを数え、件数の多い順、同数ならタグの順に並べる。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { tags: ['ai', 'メモ'] });
    api.seedDocument('docAaaaaaa02', { tags: ['ai', 'zeta'] });
    api.seedDocument('docAaaaaaa03', { tags: ['ai', 'beta'] });
    api.seedDocument('docAaaaaaa04', { tags: ['beta'] });
    const res = await api.get('');
    assert.equal(res.status, 200);
    const body = (await res.json()) as TagCountResponse;
    assert.deepEqual(body, {
      items: [
        { tag: 'ai', count: 3 },
        { tag: 'beta', count: 2 },
        { tag: 'zeta', count: 1 },
        { tag: 'メモ', count: 1 },
      ],
      basis: 'recent',
    });
  });

  test('限定公開、パスコード保護、削除済み、期限切れの文書と、公開でないフォルダの文書は数えない。', async () => {
    const api = createApi();
    await api.seedFolder('unl', 'unlisted');
    await api.seedFolder('pub', 'public');
    api.seedDocument('docVisible001', { tags: ['ok'] });
    api.seedDocument('docUnlisted01', {
      tags: ['hidden'],
      visibility: 'unlisted',
    });
    api.seedDocument('docProtected1', {
      tags: ['hidden'],
      visibility: 'protected',
    });
    api.seedDocument('docDeleted001', { tags: ['hidden'], status: 'deleted' });
    api.seedDocument('docExpired001', {
      tags: ['hidden'],
      expiresAt: '2000-01-01T00:00:00.000Z',
    });
    api.seedDocument('docInUnlisted', { tags: ['hidden'], folderId: 'unl' });
    await api.seedFolder('prt', 'protected');
    api.seedDocument('docInProtect1', { tags: ['hidden'], folderId: 'prt' });
    api.seedDocument('docInPublic01', { tags: ['ok'], folderId: 'pub' });
    assert.deepEqual(await counts(await api.get('')), { ok: 2 });
  });

  test('最近の公開文書だけを数え、それより古い文書のタグは数えない。', async () => {
    const api = createApi();
    api.seedDocument('docOldest0001', {
      tags: ['old'],
      createdAt: '2020-01-01T00:00:00.000Z',
    });
    for (let index = 0; index < PUBLIC_TAG_COUNT_RECENT_DOCUMENTS; index++) {
      api.seedDocument(`docRecent${String(index).padStart(4, '0')}`, {
        tags: ['recent'],
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      });
    }
    assert.deepEqual(await counts(await api.get('')), {
      recent: PUBLIC_TAG_COUNT_RECENT_DOCUMENTS,
    });
  });

  test('共有キャッシュに保存させる。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { tags: ['ai'] });
    const res = await api.get('');
    assert.equal(
      res.headers.get('Cache-Control'),
      'public, max-age=30, s-maxage=120',
    );
  });

  test('前方一致 (q) と件数の上限 (limit) で絞る。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', {
      tags: ['design', 'dev', 'ops', 'abcde'],
    });
    api.seedDocument('docAaaaaaa02', { tags: ['design', 'dev'] });
    api.seedDocument('docAaaaaaa03', { tags: ['design'] });
    assert.deepEqual(await counts(await api.get('q=de')), {
      design: 3,
      dev: 2,
    });
    assert.deepEqual(await counts(await api.get('q=DE&limit=1')), {
      design: 3,
    });
    assert.deepEqual(await counts(await api.get('q=x')), {});
  });

  test('前方一致は、タグの先頭だけを見る。途中の一致と、記号は一致に使わない。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { tags: ['a%b', 'xa', 'a_c'] });
    assert.deepEqual(await counts(await api.get('q=a%25')), { 'a%b': 1 });
    assert.deepEqual(await counts(await api.get('q=a_')), { a_c: 1 });
    assert.deepEqual(await counts(await api.get('q=a')), {
      'a%b': 1,
      a_c: 1,
    });
  });

  test('不正な件数の上限は 400。', async () => {
    const api = createApi();
    for (const query of ['limit=0', 'limit=101', 'limit=abc']) {
      assert.equal((await api.get(query)).status, 400, query);
    }
  });

  test('最近の文書は、公開一覧の索引を並び順に走査して先頭だけを取り、タグは文書の ID で引く。', async () => {
    const api = createApi();
    api.seedDocument('docAaaaaaa01', { tags: ['ai'] });
    await api.get('');
    const plan = api.lastPlan();
    assert.ok(
      plan.some((detail) =>
        /SCAN d USING INDEX idx_documents_public_feed/.test(detail),
      ),
      `公開一覧の索引を、並び順に走査していません: ${plan.join(' / ')}`,
    );
    assert.ok(
      !plan.some((detail) => /SCAN d(?! USING INDEX)/.test(detail)),
      `文書を索引なしで全件走査しています: ${plan.join(' / ')}`,
    );
    assert.ok(
      plan.some((detail) =>
        /^SEARCH t USING (COVERING )?INDEX \w+ \(document_id=\?\)/.test(detail),
      ),
      `タグを文書の ID で引いていません: ${plan.join(' / ')}`,
    );
  });
});

describe('自分の文書のタグの件数', () => {
  test('ログインしていなければ 401。応答は共有キャッシュに保存させない。', async () => {
    const api = createApi();
    const res = await api.get('mine=true');
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  });

  test('公開状態と期限によらず、自分の削除されていない文書を数える。他の利用者の文書は数えない。', async () => {
    const api = createApi();
    api.seedDocument('docMine000001', { ownerUserId: 'me', tags: ['a', 'b'] });
    api.seedDocument('docMine000002', {
      ownerUserId: 'me',
      tags: ['a'],
      visibility: 'protected',
    });
    api.seedDocument('docMine000003', {
      ownerUserId: 'me',
      tags: ['a'],
      visibility: 'unlisted',
      expiresAt: '2000-01-01T00:00:00.000Z',
    });
    api.seedDocument('docMine000004', {
      ownerUserId: 'me',
      tags: ['gone'],
      status: 'deleted',
    });
    api.seedDocument('docOther00001', { ownerUserId: 'other', tags: ['a'] });
    const res = await api.get('mine=true', await sessionCookie('me'));
    const body = (await res.clone().json()) as TagCountResponse;
    assert.equal(body.basis, 'all');
    assert.deepEqual(await counts(res), { a: 3, b: 1 });
    assert.equal(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
  });

  test('documents:read を持つ PAT でも数える。スコープの無い PAT は 403。', async () => {
    const api = createApi();
    api.seedDocument('docMine000001', { ownerUserId: 'me', tags: ['a'] });
    const readPat = await api.issuePat('github:me', ['documents:read']);
    const writePat = await api.issuePat('github:me', ['documents:write']);
    assert.deepEqual(
      await counts(
        await api.get('mine=true', { Authorization: `Bearer ${readPat}` }),
      ),
      { a: 1 },
    );
    assert.equal(
      (await api.get('mine=true', { Authorization: `Bearer ${writePat}` }))
        .status,
      403,
    );
  });

  test('自分の文書が 500 件を超えても、すべて数える。', async () => {
    const api = createApi();
    for (
      let index = 0;
      index < PUBLIC_TAG_COUNT_RECENT_DOCUMENTS + 5;
      index++
    ) {
      api.seedDocument(`docMine${String(index).padStart(5, '0')}`, {
        ownerUserId: 'me',
        tags: ['many'],
      });
    }
    assert.deepEqual(
      await counts(await api.get('mine=true', await sessionCookie('me'))),
      { many: PUBLIC_TAG_COUNT_RECENT_DOCUMENTS + 5 },
    );
  });

  test('タグは文書の ID で引き、タグの索引を全件走査しない。', async () => {
    const api = createApi();
    api.seedDocument('docMine000001', { ownerUserId: 'me', tags: ['a'] });
    await api.get('mine=true', await sessionCookie('me'));
    const plan = api.lastPlan();
    assert.ok(
      !plan.some((detail) => /SCAN t/.test(detail)),
      `タグの表を全件走査しています: ${plan.join(' / ')}`,
    );
  });

  test('フォルダと併せて指定すると、そのフォルダの自分の文書だけを数える。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docInFolder01', {
      ownerUserId: 'me',
      folderId: 'pub',
      tags: ['in'],
    });
    api.seedDocument('docOutside001', { ownerUserId: 'me', tags: ['out'] });
    api.seedDocument('docOthersIn01', {
      ownerUserId: 'other',
      folderId: 'pub',
      tags: ['other'],
    });
    assert.deepEqual(
      await counts(
        await api.get('mine=true&folder=slug-pub', await sessionCookie('me')),
      ),
      { in: 1 },
    );
  });
});

describe('フォルダのタグの件数', () => {
  test('公開のフォルダは、そのフォルダの公開の文書だけを数える。別名と同じ。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    await api.seedFolder('other', 'public');
    api.seedDocument('docInPub00001', { folderId: 'pub', tags: ['a', 'b'] });
    api.seedDocument('docInPub00002', { folderId: 'pub', tags: ['a'] });
    api.seedDocument('docInPub00003', {
      folderId: 'pub',
      tags: ['x'],
      visibility: 'unlisted',
    });
    api.seedDocument('docInPub00004', {
      folderId: 'pub',
      tags: ['y'],
      visibility: 'protected',
    });
    api.seedDocument('docInOther001', { folderId: 'other', tags: ['z'] });
    api.seedDocument('docNoFolder01', { tags: ['w'] });
    const res = await api.get('folder=slug-pub');
    const body = (await res.clone().json()) as TagCountResponse;
    assert.equal(body.basis, 'all');
    assert.deepEqual(await counts(res), { a: 2, b: 1 });
    assert.equal(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
  });

  test('descendants を指定すると、見せてよい子孫のフォルダの文書も数える。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    const insertChild = (id: string, visibility: FolderVisibility) =>
      api.sqlite
        .prepare(
          `INSERT INTO folders
             (id, slug, title, parent_id, path, depth, visibility, effective_visibility,
              access_root_id, passcode_hash, owner_user_id, owner_provider)
           SELECT ?, ?, '子', id, path || ? || '/', 1, ?, ?, ?, ?, owner_user_id, owner_provider
           FROM folders WHERE id = 'pub'`,
        )
        .run(
          id,
          `slug-${id}`,
          id,
          visibility,
          visibility,
          visibility === 'protected' ? id : null,
          visibility === 'protected' ? 'hash' : null,
        );
    insertChild('open-child', 'public');
    insertChild('hidden-child', 'unlisted');
    insertChild('locked-child', 'protected');
    api.seedDocument('docInPub00001', { folderId: 'pub', tags: ['a'] });
    api.seedDocument('docInOpen0001', {
      folderId: 'open-child',
      tags: ['a', 'b'],
    });
    api.seedDocument('docInHidden01', {
      folderId: 'hidden-child',
      tags: ['x'],
    });
    api.seedDocument('docInLocked01', {
      folderId: 'locked-child',
      tags: ['y'],
    });
    assert.deepEqual(await counts(await api.get('folder=slug-pub')), { a: 1 });
    assert.deepEqual(
      await counts(await api.get('folder=slug-pub&descendants=1')),
      { a: 2, b: 1 },
    );
  });

  test('別名で指定しても、同じフォルダを数える。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.addAlias('pub', 'old-name');
    api.seedDocument('docInPub00001', { folderId: 'pub', tags: ['a'] });
    assert.deepEqual(await counts(await api.get('folder=old-name')), { a: 1 });
  });

  test('限定公開のフォルダも、指定すれば、公開の文書を数える。', async () => {
    const api = createApi();
    await api.seedFolder('unl', 'unlisted');
    api.seedDocument('docInUnl00001', { folderId: 'unl', tags: ['a'] });
    api.seedDocument('docInUnl00002', {
      folderId: 'unl',
      tags: ['b'],
      visibility: 'unlisted',
    });
    assert.deepEqual(await counts(await api.get('folder=slug-unl')), { a: 1 });
  });

  test('フォルダのタグは文書の ID で引き、タグの索引を全件走査しない。', async () => {
    const api = createApi();
    await api.seedFolder('pub', 'public');
    api.seedDocument('docInPub00001', { folderId: 'pub', tags: ['a'] });
    await api.get('folder=slug-pub');
    const plan = api.lastPlan();
    assert.ok(
      !plan.some((detail) => /SCAN t/.test(detail)),
      `タグの表を全件走査しています: ${plan.join(' / ')}`,
    );
  });

  test('存在しないフォルダは、空の一覧を返す。', async () => {
    const api = createApi();
    const res = await api.get('folder=no-such-folder');
    assert.deepEqual(await res.json(), { items: [], basis: 'all' });
  });

  test('パスコード保護のフォルダは、認証が無ければ 401。タグを返さない。', async () => {
    const api = createApi();
    await api.seedFolder('prt', 'protected');
    api.seedDocument('docInProt0001', { folderId: 'prt', tags: ['secret'] });
    const res = await api.get('folder=slug-prt');
    assert.equal(res.status, 401);
    assert.doesNotMatch(await res.text(), /secret/);
  });

  test('パスコード保護のフォルダは、管理者なら 200 で、公開の文書だけを数える。', async () => {
    const api = createApi();
    const { editToken } = await api.seedFolder('prt', 'protected');
    api.seedDocument('docInProt0001', { folderId: 'prt', tags: ['a'] });
    api.seedDocument('docInProt0002', {
      folderId: 'prt',
      tags: ['masked'],
      visibility: 'protected',
    });
    const res = await api.get('folder=slug-prt', {
      Authorization: `Bearer ${editToken}`,
    });
    assert.deepEqual(await counts(res), { a: 1 });
  });

  test('フォルダの管理者には、限定公開の文書も数えるが、パスコード保護の文書は数えない。', async () => {
    const api = createApi();
    const { editToken } = await api.seedFolder('pub', 'public');
    api.seedDocument('docInPub00001', { folderId: 'pub', tags: ['a'] });
    api.seedDocument('docInPub00002', {
      folderId: 'pub',
      tags: ['unl'],
      visibility: 'unlisted',
    });
    api.seedDocument('docInPub00003', {
      folderId: 'pub',
      tags: ['prt'],
      visibility: 'protected',
    });
    const res = await api.get('folder=slug-pub', {
      Authorization: `Bearer ${editToken}`,
    });
    assert.deepEqual(await counts(res), { a: 1, unl: 1 });
  });
});
