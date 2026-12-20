/**
 * 編集を保護フォルダの中に限る設定での、文書の操作の拒否の検査。
 *
 * 保護フォルダの外の文書は、本文の更新、再公開、整理、削除、履歴の設定、同時編集を 403 で拒否する。
 * 保護フォルダの中の文書は、この設定では拒否しない (後続の検証で別の応答になる)。
 */

import assert from 'node:assert/strict';
import test, { describe, mock } from 'node:test';
import {
  EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE,
  type FolderRecord,
  generateCapabilityToken,
  hashToken,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { createFolder } from '../src/lib/folders/folder-store.ts';
import { collabRouter } from '../src/routes/collab.ts';
import { documentsRouter } from '../src/routes/documents.ts';
import type { AppEnv } from '../src/types.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** レート制限のキーを要求ごとに分けるための連番。 */
let clientNumber = 0;

/** 検査する操作。 */
const OPERATIONS = [
  { name: '本文の更新', method: 'PUT', path: '', role: 'modify' },
  { name: '削除', method: 'DELETE', path: '', role: 'edit' },
  { name: '整理', method: 'PATCH', path: '/organize', role: 'edit' },
  { name: '再公開', method: 'POST', path: '/renew', role: 'edit' },
  { name: '履歴の設定', method: 'PATCH', path: '/revisions', role: 'edit' },
  {
    name: '同時編集のチケット',
    method: 'POST',
    path: '/collab/ticket',
    role: 'modify',
  },
  {
    name: '同時編集の添付の登録',
    method: 'POST',
    path: '/collab/attachments',
    role: 'modify',
  },
] as const;

/** 保護フォルダと、その外のフォルダ、文書を用意し、操作を要求する手段を返す。 */
async function createApi(extraEnv: Record<string, string>) {
  const { db, sqlite } = createSqliteD1();
  const owner = { ownerProvider: 'github', ownerUserId: 'owner' } as const;
  const make = async (slug: string, parent?: FolderRecord) =>
    (
      await createFolder(db, {
        title: slug,
        slug,
        visibility: 'public',
        acceptSubmissions: false,
        owner: parent ? null : owner,
        parent,
      })
    ).folder;
  const team = await make('team');
  const child = await make('team-child', team);
  const other = await make('other');

  const tokens = {
    edit: generateCapabilityToken('edit'),
    modify: generateCapabilityToken('modify'),
  };
  /** 文書を登録して、文書の ID を返す。 */
  const seedDocument = async (id: string, folderId: string | null) => {
    sqlite
      .prepare(
        `INSERT INTO documents
           (id, title, content_r2_key, edit_token_hash, modify_token_hash, folder_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        `題名 ${id}`,
        `exp-7d/uploads/${id}/content.md`,
        await hashToken(tokens.edit),
        await hashToken(tokens.modify),
        folderId,
      );
    return id;
  };
  const ids = {
    inTeam: await seedDocument('InTeam000001', team.id),
    inChild: await seedDocument('InChild00001', child.id),
    inOther: await seedDocument('InOther00001', other.id),
    noFolder: await seedDocument('NoFolder0001', null),
  };

  const app = new Hono<AppEnv>();
  app.route('/api/documents', documentsRouter);
  app.route('/api/documents', collabRouter);
  const env = {
    DB: db,
    BUCKET: {},
    JWT_SECRET: 'test-jwt-secret',
    ...extraEnv,
  };

  /** 指定の文書に、指定の操作を要求する。 */
  const request = (id: string, operation: (typeof OPERATIONS)[number]) => {
    clientNumber++;
    return app.request(
      `/api/documents/${id}${operation.path}`,
      {
        method: operation.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokens[operation.role]}`,
          'cf-connecting-ip': `198.18.${(clientNumber >> 8) & 255}.${clientNumber & 255}`,
        },
        body: operation.method === 'DELETE' ? undefined : '{}',
      },
      env,
    );
  };
  return { ids, request };
}

/** 応答が、保護フォルダの外であることによる拒否か。 */
async function isScopeRejection(res: Response): Promise<boolean> {
  if (res.status !== 403) {
    return false;
  }
  const body = (await res.clone().json()) as { error?: { message?: string } };
  return body.error?.message === EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE;
}

describe('編集を保護フォルダに限る設定での拒否', () => {
  for (const operation of OPERATIONS) {
    test(`${operation.name}は、保護フォルダの外の文書と、フォルダを持たない文書で 403 で拒否。`, async () => {
      const api = await createApi({ EDIT_PROTECTED_FOLDERS: 'team' });

      assert.equal(
        await isScopeRejection(await api.request(api.ids.inOther, operation)),
        true,
      );
      assert.equal(
        await isScopeRejection(await api.request(api.ids.noFolder, operation)),
        true,
      );
    });

    test(`${operation.name}は、保護フォルダとその子孫の中の文書では、この設定で拒否しない。`, async () => {
      const api = await createApi({ EDIT_PROTECTED_FOLDERS: 'team' });

      assert.equal(
        await isScopeRejection(await api.request(api.ids.inTeam, operation)),
        false,
      );
      assert.equal(
        await isScopeRejection(await api.request(api.ids.inChild, operation)),
        false,
      );
    });

    test(`${operation.name}は、設定が無ければ、どの文書でもこの設定で拒否しない。`, async () => {
      const api = await createApi({});

      assert.equal(
        await isScopeRejection(await api.request(api.ids.inOther, operation)),
        false,
      );
      assert.equal(
        await isScopeRejection(await api.request(api.ids.noFolder, operation)),
        false,
      );
    });
  }

  test('設定の値が不正な場合は、許可に倒さず 500 で拒否。', async () => {
    mock.method(console, 'error', () => {});
    const api = await createApi({ EDIT_PROTECTED_FOLDERS: 'a b' });

    const res = await api.request(api.ids.inTeam, OPERATIONS[0]);

    assert.equal(res.status, 500);
    mock.restoreAll();
  });
});
