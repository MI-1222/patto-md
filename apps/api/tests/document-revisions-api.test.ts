/**
 * リビジョンの一覧と本文の取得 API (`GET /api/documents/:id/revisions`) の検査。
 *
 * 文書の本文を閲覧できる要求に限って取得できること、閲覧の認可が文書の詳細の取得と同じ規則であること、
 * 利用者の識別子を返さないこと、`Cache-Control` を確かめる。
 */

import assert from 'node:assert/strict';
import test, { afterEach, describe, mock } from 'node:test';
import {
  AUTH_SESSION_COOKIE_NAME,
  type DocumentRevisionDetailResponse,
  type DocumentRevisionListResponse,
  generateCapabilityToken,
  generatePat,
  hashPat,
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
  hashToken,
} from '@patto-md/shared';
import { Hono } from 'hono';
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
import { insertTopLevelFolder } from './helpers/folder-rows.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

afterEach(() => {
  mock.restoreAll();
});

const JWT_SECRET = 'test-jwt-secret-for-revisions';
const DAY_MS = 24 * 60 * 60 * 1000;

/** 現在から指定の日数だけずらした日時 (ISO 8601) を返す。 */
const daysFromNow = (days: number) =>
  new Date(Date.now() + days * DAY_MS).toISOString();

/** 文書の登録の指定。 */
interface SeedDocument {
  id: string;
  /** 有効期限までの日数。負の値は期限切れ。省くと 7 日。`null` は無期限。 */
  expiresInDays?: number | null;
  visibility?: 'public' | 'unlisted' | 'protected';
  folderId?: string | null;
  status?: string;
}

/** 全マイグレーションを適用した SQLite を D1 の形で包み、API と準備の手段を返す。 */
function createApi() {
  const { db, sqlite } = createSqliteD1();
  /** キーごとの本文。 */
  const objects = new Map<string, string>();
  /** 設定すると、本文の読み取りが例外になる。 */
  const hooks: { failGet?: boolean } = {};
  const bucket = {
    get: async (key: string) => {
      if (hooks.failGet) {
        throw new Error('R2 の読み取りの失敗: テストで注入');
      }
      const body = objects.get(key);
      if (body === undefined) return null;
      return { body, size: Buffer.byteLength(body), text: async () => body };
    },
  };
  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET };

  const seedDocument = async (document: SeedDocument) => {
    const editToken = generateCapabilityToken('edit');
    const passcodeHash =
      document.visibility === 'protected'
        ? await hashPasscode('doc-pass-1234')
        : null;
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, visibility, passcode_hash, content_r2_key, expires_at,
            owner_user_id, owner_provider, edit_token_hash, folder_id, status)
         VALUES (?, ?, ?, ?, ?, ?, 'doc-owner', 'github', ?, ?, ?)`,
      )
      .run(
        document.id,
        `現行の題名 ${document.id}`,
        document.visibility ?? 'public',
        passcodeHash,
        `exp-7d/uploads/${document.id}/content.md`,
        document.expiresInDays === null
          ? null
          : daysFromNow(document.expiresInDays ?? 7),
        await hashToken(editToken),
        document.folderId ?? null,
        document.status ?? 'published',
      );
    return { editToken, passcodeHash };
  };

  /** リビジョンを、本文の実体とともに登録する。 */
  const seedRevision = (
    documentId: string,
    revisionNumber: number,
    options: {
      userId?: string | null;
      via?: 'api' | 'mcp';
      withBody?: boolean;
    } = {},
  ) => {
    const key = `exp-7d/revisions/${documentId}/${revisionNumber}-seed.md`;
    if (options.withBody !== false) {
      objects.set(key, `# 版 ${revisionNumber} の本文`);
    }
    const userId = options.userId ?? null;
    sqlite
      .prepare(
        `INSERT INTO document_revisions
           (id, document_id, revision_number, title, content_r2_key, created_at,
            created_by_user_id, created_by_provider, created_via)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        crypto.randomUUID(),
        documentId,
        revisionNumber,
        `版 ${revisionNumber} の題名`,
        key,
        `2026-12-0${revisionNumber}T00:00:00.000Z`,
        userId,
        userId ? 'github' : null,
        options.via ?? 'api',
      );
  };

  const seedFolder = async (id: string) => {
    const passcodeHash = await hashPasscode('folder-pass-1234');
    insertTopLevelFolder(sqlite, {
      id,
      slug: `slug-${id.toLowerCase()}`,
      title: `フォルダ ${id}`,
      visibility: 'protected',
      passcodeHash,
      ownerUserId: 'folder-owner',
      ownerProvider: 'github',
      editTokenHash: await hashToken(generateCapabilityToken('edit')),
    });
    return { passcodeHash };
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

  const list = (id: string, headers: Record<string, string> = {}) =>
    app.request(`/api/documents/${id}/revisions`, { headers }, env);
  const detail = (
    id: string,
    revision: string | number,
    headers: Record<string, string> = {},
  ) =>
    app.request(`/api/documents/${id}/revisions/${revision}`, { headers }, env);

  return {
    seedDocument,
    seedRevision,
    seedFolder,
    issuePat,
    list,
    detail,
    hooks,
    sqlite,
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

describe('リビジョン一覧の取得', () => {
  test('新しい版から順に、本文を含まない一覧の取得に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevList01' });
    api.seedRevision('docRevList01', 1);
    api.seedRevision('docRevList01', 2, { via: 'mcp' });
    api.seedRevision('docRevList01', 3, { userId: 'doc-owner' });

    const res = await api.list('docRevList01');

    assert.equal(res.status, 200);
    const body = (await res.json()) as DocumentRevisionListResponse;
    assert.deepEqual(
      body.items.map((item) => item.revisionNumber),
      [3, 2, 1],
    );
    assert.deepEqual(body.items[0], {
      revisionNumber: 3,
      title: '版 3 の題名',
      createdAt: '2026-12-03T00:00:00.000Z',
      createdByKind: 'user',
      createdVia: 'api',
    });
    assert.equal(body.items[1].createdVia, 'mcp');
    assert.equal(body.items[1].createdByKind, 'token');
  });

  test('利用者の識別子と本文を、応答に含めない。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevList02' });
    api.seedRevision('docRevList02', 1, { userId: 'doc-owner' });

    const text = await (await api.list('docRevList02')).text();

    assert.equal(text.includes('doc-owner'), false);
    assert.equal(text.includes('の本文'), false);
    assert.equal(text.includes('exp-7d/revisions'), false);
  });

  test('履歴の無い文書の、空の一覧の取得に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevList03' });

    const res = await api.list('docRevList03');

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { items: [] });
  });

  test('別の文書のリビジョンを含まない一覧の取得に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevList04' });
    await api.seedDocument({ id: 'docRevList05' });
    api.seedRevision('docRevList04', 1);
    api.seedRevision('docRevList05', 1);
    api.seedRevision('docRevList05', 2);

    const body = (await (
      await api.list('docRevList04')
    ).json()) as DocumentRevisionListResponse;

    assert.equal(body.items.length, 1);
  });

  test('存在しない文書、形式の不正な ID、削除済みと凍結の文書の 404 に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevGone01', status: 'deleted' });
    await api.seedDocument({ id: 'docRevSusp01', status: 'suspended' });

    for (const id of [
      'docRevNone01',
      'bad id',
      'docRevGone01',
      'docRevSusp01',
    ]) {
      const res = await api.list(id);
      assert.equal(res.status, 404, id);
      assert.equal(res.headers.get('Cache-Control'), 'no-store');
    }
  });
});

describe('リビジョンの本文の取得', () => {
  test('指定した版のタイトルと本文の取得に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevBody01' });
    api.seedRevision('docRevBody01', 1);
    api.seedRevision('docRevBody01', 2, { userId: 'doc-owner', via: 'mcp' });

    const res = await api.detail('docRevBody01', 2);

    assert.equal(res.status, 200);
    const body = (await res.json()) as DocumentRevisionDetailResponse;
    assert.deepEqual(body, {
      revisionNumber: 2,
      title: '版 2 の題名',
      createdAt: '2026-12-02T00:00:00.000Z',
      createdByKind: 'user',
      createdVia: 'mcp',
      content: '# 版 2 の本文',
    });
  });

  test('存在しない番号の 404 と、番号の形式が不正な場合の 400 に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevBody02' });
    api.seedRevision('docRevBody02', 1);

    assert.equal((await api.detail('docRevBody02', 9)).status, 404);
    for (const rev of ['0', '01', '-1', 'abc', '1.5', '99999999999']) {
      assert.equal((await api.detail('docRevBody02', rev)).status, 400, rev);
    }
  });

  test('別の文書の番号を指定した場合の 404 に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevBody03' });
    await api.seedDocument({ id: 'docRevBody04' });
    api.seedRevision('docRevBody04', 1);

    assert.equal((await api.detail('docRevBody03', 1)).status, 404);
  });

  test('本文の実体が失われている場合の 404 に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevBody05' });
    api.seedRevision('docRevBody05', 1, { withBody: false });

    const res = await api.detail('docRevBody05', 1);

    assert.equal(res.status, 404);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  });

  test('存在しない文書の 404 に成功。', async () => {
    const api = createApi();

    assert.equal((await api.detail('docRevNone02', 1)).status, 404);
  });
});

describe('パスコード保護の文書のリビジョン', () => {
  test('認証の無い要求の 401 に成功。応答に文書の情報を含めない。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevProt01', visibility: 'protected' });
    api.seedRevision('docRevProt01', 1);

    for (const res of [
      await api.list('docRevProt01'),
      await api.detail('docRevProt01', 1),
    ]) {
      assert.equal(res.status, 401);
      assert.equal(
        res.headers.get('Cache-Control'),
        'private, no-cache, no-store',
      );
      const text = await res.text();
      assert.equal(text.includes('現行の題名'), false);
      assert.equal(text.includes('の本文'), false);
    }
  });

  test('特権トークンと所有者のセッションと閲覧トークンの取得に成功。', async () => {
    const api = createApi();
    const doc = await api.seedDocument({
      id: 'docRevProt02',
      visibility: 'protected',
    });
    api.seedRevision('docRevProt02', 1);
    const view = (
      await createViewToken(
        'docRevProt02',
        resolveViewTokenSecret({ JWT_SECRET }, doc.passcodeHash!),
      )
    ).token;

    for (const headers of [
      { Authorization: `Bearer ${doc.editToken}` },
      await sessionCookie('doc-owner'),
      {
        Cookie: buildPasscodeSetCookieHeader('docRevProt02', view).split(
          ';',
        )[0],
      },
      { Authorization: `Bearer ${view}` },
    ]) {
      const list = await api.list('docRevProt02', headers);
      assert.equal(list.status, 200, JSON.stringify(headers));
      const detail = await api.detail('docRevProt02', 1, headers);
      assert.equal(detail.status, 200, JSON.stringify(headers));
    }
  });

  test('所有者ではない利用者のセッションの 401 に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevProt03', visibility: 'protected' });
    api.seedRevision('docRevProt03', 1);

    const res = await api.list('docRevProt03', await sessionCookie('stranger'));

    assert.equal(res.status, 401);
  });

  test('認証付きの要求の、共有キャッシュへの非搭載に成功。', async () => {
    const api = createApi();
    const doc = await api.seedDocument({
      id: 'docRevProt04',
      visibility: 'protected',
    });
    api.seedRevision('docRevProt04', 1);

    const res = await api.detail('docRevProt04', 1, {
      Authorization: `Bearer ${doc.editToken}`,
    });

    assert.equal(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
    assert.match(res.headers.get('Vary') ?? '', /Authorization/);
  });
});

describe('PAT による保護の文書のリビジョンの閲覧', () => {
  test('所有者の `documents:read` の PAT の取得に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevPat001', visibility: 'protected' });
    api.seedRevision('docRevPat001', 1);
    const pat = await api.issuePat('github:doc-owner', ['documents:read']);

    const res = await api.detail('docRevPat001', 1, {
      Authorization: `Bearer ${pat}`,
    });

    assert.equal(res.status, 200);
  });

  test('スコープの足りない PAT と、所有者ではない PAT の 401 に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevPat002', visibility: 'protected' });
    api.seedRevision('docRevPat002', 1);
    const writeOnly = await api.issuePat('github:doc-owner', [
      'documents:write',
    ]);
    const stranger = await api.issuePat('github:stranger', ['documents:read']);

    for (const pat of [writeOnly, stranger]) {
      const res = await api.detail('docRevPat002', 1, {
        Authorization: `Bearer ${pat}`,
      });
      assert.equal(res.status, 401);
    }
  });
});

describe('パスコード保護のフォルダに所属する文書のリビジョン', () => {
  test('フォルダの認証の無い要求の 401 に成功。', async () => {
    const api = createApi();
    await api.seedFolder('folderRev1');
    await api.seedDocument({ id: 'docRevFold01', folderId: 'folderRev1' });
    api.seedRevision('docRevFold01', 1);

    const list = await api.list('docRevFold01');
    const detail = await api.detail('docRevFold01', 1);

    assert.equal(list.status, 401);
    assert.equal(detail.status, 401);
    assert.equal(
      detail.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
  });

  test('フォルダの閲覧トークンと、文書の所有者のセッションの取得に成功。', async () => {
    const api = createApi();
    const folder = await api.seedFolder('folderRev2');
    await api.seedDocument({ id: 'docRevFold02', folderId: 'folderRev2' });
    api.seedRevision('docRevFold02', 1);
    const token = (
      await createViewToken(
        getFolderViewSubject('folderRev2'),
        resolveViewTokenSecret({ JWT_SECRET }, folder.passcodeHash),
      )
    ).token;
    const cookie = buildFolderPasscodeSetCookieHeader(
      'folderRev2',
      token,
    ).split(';')[0];

    for (const headers of [
      { Cookie: cookie },
      { Authorization: `Bearer ${token}` },
      await sessionCookie('doc-owner'),
    ]) {
      assert.equal((await api.detail('docRevFold02', 1, headers)).status, 200);
    }
  });
});

describe('有効期限を過ぎた文書のリビジョン', () => {
  test('猶予の期間内は、所有者だけが取得でき、共有キャッシュに載せない。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevExpr01', expiresInDays: -1 });
    api.seedRevision('docRevExpr01', 1);

    assert.equal((await api.list('docRevExpr01')).status, 404);
    assert.equal((await api.detail('docRevExpr01', 1)).status, 404);
    const owner = await sessionCookie('doc-owner');
    const res = await api.detail('docRevExpr01', 1, owner);
    assert.equal(res.status, 200);
    assert.equal(
      res.headers.get('Cache-Control'),
      'private, no-cache, no-store',
    );
  });

  test('猶予の期間も過ぎた文書の、所有者への 404 に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevExpr02', expiresInDays: -30 });
    api.seedRevision('docRevExpr02', 1);

    const res = await api.list(
      'docRevExpr02',
      await sessionCookie('doc-owner'),
    );

    assert.equal(res.status, 404);
  });
});

describe('リビジョンの取得の失敗', () => {
  test('本文の読み取りが例外になった場合の、共有キャッシュに載らない 500 に成功。', async () => {
    mock.method(console, 'error', () => {});
    const api = createApi();
    await api.seedDocument({ id: 'docRevFail01' });
    api.seedRevision('docRevFail01', 1);
    api.hooks.failGet = true;

    const res = await api.detail('docRevFail01', 1);

    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), {
      error: { message: 'リビジョンの本文の読み込みに失敗しました。' },
    });
    assert.equal(
      (res.headers.get('Cache-Control') ?? '').includes('public'),
      false,
    );
  });

  test('番号の形式が不正な場合の、no-store の 400 に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevFail02' });

    const res = await api.detail('docRevFail02', 'abc');

    assert.equal(res.status, 400);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
  });
});

describe('リビジョンの取得のレート制限', () => {
  /** 試験ごとに IP が重ならないようにするための連番。 */
  let testNumber = 0;

  test('上限までは通し、超えた要求を 429 で拒否。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevRate01' });
    api.seedRevision('docRevRate01', 1);
    const headers = { 'cf-connecting-ip': `203.0.113.${++testNumber}` };

    for (let count = 0; count < RATE_LIMIT_DOCUMENT_VIEW_LIMIT; count++) {
      const res = await api.list('docRevRate01', headers);
      assert.equal(res.status, 200, `${count + 1} 回目`);
    }
    const rejected = await api.detail('docRevRate01', 1, headers);

    assert.equal(rejected.status, 429);
  });

  test('`cf-connecting-ip` が無い要求 (Service Binding 経由) の、数えない扱いに成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevRate02' });
    api.seedRevision('docRevRate02', 1);

    for (let count = 0; count <= RATE_LIMIT_DOCUMENT_VIEW_LIMIT + 5; count++) {
      const res = await api.list('docRevRate02');
      assert.equal(res.status, 200, `${count + 1} 回目`);
    }
  });
});

describe('リビジョンの Cache-Control', () => {
  test('公開の文書でも、認証ヘッダー付きの要求は、共有キャッシュに載せない。', async () => {
    const api = createApi();
    const doc = await api.seedDocument({ id: 'docRevCach03' });
    api.seedRevision('docRevCach03', 1);

    for (const res of [
      await api.list('docRevCach03', {
        Authorization: `Bearer ${doc.editToken}`,
      }),
      await api.detail('docRevCach03', 1, {
        Authorization: `Bearer ${doc.editToken}`,
      }),
    ]) {
      assert.equal(res.status, 200);
      assert.equal(
        res.headers.get('Cache-Control'),
        'private, no-cache, no-store',
      );
      assert.match(res.headers.get('Vary') ?? '', /Authorization/);
    }
  });

  test('公開の文書の一覧は短く、本文は有効期限で切り詰めた値の付与に成功。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevCach01', expiresInDays: null });
    api.seedRevision('docRevCach01', 1);

    const list = await api.list('docRevCach01');
    const detail = await api.detail('docRevCach01', 1);

    assert.equal(
      list.headers.get('Cache-Control'),
      'public, max-age=60, s-maxage=300',
    );
    assert.equal(detail.headers.get('Cache-Control'), 'public, max-age=300');
  });

  test('有効期限が迫る文書は、共有キャッシュを使わせない。', async () => {
    const api = createApi();
    await api.seedDocument({ id: 'docRevCach02', expiresInDays: 5 / 86400 });
    api.seedRevision('docRevCach02', 1);

    const detail = await api.detail('docRevCach02', 1);

    assert.equal(detail.headers.get('Cache-Control'), 'no-cache');
  });
});
