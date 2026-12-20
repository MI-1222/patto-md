/**
 * 編集を保護フォルダの中に限る設定での、文書の登録と移動の検査。
 *
 * 登録は、保護フォルダ (子孫を含む) の中への登録に限り、フォルダを指定しない登録と外への登録を、R2 を確認せずに拒否する。
 * 移動は、保護フォルダの外への移動を拒否する。
 */

import assert from 'node:assert/strict';
import test, { describe, mock } from 'node:test';
import {
  EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE,
  type FolderRecord,
  generateCapabilityToken,
  getExpirationPrefix,
  hashToken,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createFolder } from '../src/lib/folders/folder-store.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

/** 保護フォルダと、その外のフォルダを用意し、登録と移動を要求する手段を返す。 */
async function createApi(extraEnv: Record<string, string>) {
  const { db, sqlite } = createSqliteD1();
  const state = { headCount: 0 };
  const bucket = {
    head: async () => {
      state.headCount++;
      return { size: 100, httpMetadata: { contentType: 'text/markdown' } };
    },
  };
  const make = async (slug: string, parent?: FolderRecord) =>
    (
      await createFolder(db, {
        title: slug,
        slug,
        visibility: 'public',
        acceptSubmissions: true,
        owner: parent
          ? null
          : { ownerProvider: 'github', ownerUserId: 'owner' },
        parent,
      })
    ).folder;
  const team = await make('team');
  const child = await make('team-child', team);
  const other = await make('other');

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  const env = { DB: db, BUCKET: bucket, JWT_SECRET: 'test-jwt', ...extraEnv };

  const send = (
    method: string,
    path: string,
    body: unknown,
    headers: Record<string, string> = {},
  ) => {
    clientNumber++;
    return app.request(
      path,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'cf-connecting-ip': `198.51.${(clientNumber >> 8) & 255}.${clientNumber & 255}`,
          ...headers,
        },
        body: JSON.stringify(body),
      },
      env,
    );
  };

  /** 指定のフォルダ (省略で無し) へ、本文だけの文書を登録する。 */
  const commit = (folderId?: string) =>
    send('POST', '/api/documents', {
      title: '登録の検査',
      contentR2Key: `${getExpirationPrefix('7days')}uploads/${crypto.randomUUID()}/content.md`,
      expiration: '7days',
      ...(folderId ? { folderId } : {}),
    });

  /** 保護フォルダの中の文書を登録し、特権トークンを返す。 */
  const seedDocument = async (folderId: string) => {
    const editToken = generateCapabilityToken('edit');
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, content_r2_key, edit_token_hash, modify_token_hash, folder_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'MoveDoc00001',
        '移動の検査',
        'exp-7d/uploads/MoveDoc00001/content.md',
        await hashToken(editToken),
        await hashToken(generateCapabilityToken('modify')),
        folderId,
      );
    return editToken;
  };

  /** 文書を、指定のフォルダ (`null` で所属なし) へ移す。 */
  const move = (editToken: string, folderId: string | null) =>
    send(
      'PATCH',
      '/api/documents/MoveDoc00001/organize',
      { folderId },
      { Authorization: `Bearer ${editToken}` },
    );

  return { state, folders: { team, child, other }, commit, seedDocument, move };
}

/** 応答が、保護フォルダの外であることによる拒否か。 */
async function isScopeRejection(res: Response): Promise<boolean> {
  if (res.status !== 403) {
    return false;
  }
  const body = (await res.clone().json()) as { error?: { message?: string } };
  return body.error?.message === EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE;
}

describe('編集を保護フォルダに限る設定での登録', () => {
  const restricted = { EDIT_PROTECTED_FOLDERS: 'team' };

  test('保護フォルダへの登録に成功。', async () => {
    const api = await createApi(restricted);

    assert.equal((await api.commit(api.folders.team.id)).status, 201);
  });

  test('保護フォルダの子孫への登録に成功。', async () => {
    const api = await createApi(restricted);

    assert.equal((await api.commit(api.folders.child.id)).status, 201);
  });

  test('保護フォルダの外への登録は 403 で拒否し、R2 を確認しない。', async () => {
    const api = await createApi(restricted);

    const res = await api.commit(api.folders.other.id);

    assert.equal(await isScopeRejection(res), true);
    assert.equal(api.state.headCount, 0);
  });

  test('フォルダを指定しない登録は 403 で拒否し、R2 を確認しない。', async () => {
    const api = await createApi(restricted);

    const res = await api.commit();

    assert.equal(await isScopeRejection(res), true);
    assert.equal(api.state.headCount, 0);
  });

  test('設定が無ければ、フォルダを指定しない登録に成功。', async () => {
    const api = await createApi({});

    assert.equal((await api.commit()).status, 201);
    assert.equal((await api.commit(api.folders.other.id)).status, 201);
  });

  test('設定の値が不正な場合は、許可に倒さず 500 で拒否し、R2 を確認しない。', async () => {
    mock.method(console, 'error', () => {});
    const api = await createApi({ EDIT_PROTECTED_FOLDERS: 'a b' });

    const res = await api.commit(api.folders.team.id);

    assert.equal(res.status, 500);
    assert.equal(api.state.headCount, 0);
    mock.restoreAll();
  });
});

describe('編集を保護フォルダに限る設定での移動', () => {
  const restricted = { EDIT_PROTECTED_FOLDERS: 'team' };

  test('保護フォルダの中から、子孫のフォルダへの移動に成功。', async () => {
    const api = await createApi(restricted);
    const token = await api.seedDocument(api.folders.team.id);

    assert.equal((await api.move(token, api.folders.child.id)).status, 200);
  });

  test('保護フォルダの外のフォルダへの移動は 403 で拒否。', async () => {
    const api = await createApi(restricted);
    const token = await api.seedDocument(api.folders.team.id);

    assert.equal(
      await isScopeRejection(await api.move(token, api.folders.other.id)),
      true,
    );
  });

  test('フォルダの所属を外す移動は 403 で拒否。', async () => {
    const api = await createApi(restricted);
    const token = await api.seedDocument(api.folders.team.id);

    assert.equal(await isScopeRejection(await api.move(token, null)), true);
  });

  test('設定が無ければ、保護フォルダの外への移動に成功。', async () => {
    const api = await createApi({});
    const token = await api.seedDocument(api.folders.team.id);

    assert.equal((await api.move(token, api.folders.other.id)).status, 200);
  });
});
