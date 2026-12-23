/**
 * 編集を保護フォルダに限る設定での、フォルダ API の slug の予約の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { PROTECTED_FOLDER_SLUG_RESERVED_MESSAGE } from '@patto-md/shared';
import { createFolder } from '../src/lib/folders/write.ts';
import {
  OWNER,
  STRANGER,
  createApi,
  sessionHeaders,
  createOwnedFolder,
} from './helpers/folders-api.ts';

describe('編集を保護フォルダに限る設定での slug の予約', () => {
  /** 保護フォルダとして指定する slug。 */
  const restricted = { EDIT_PROTECTED_FOLDERS: 'protected-team' };

  /** 応答の文言が、予約による拒否か。 */
  const isReservedRejection = async (response: Response) => {
    if (response.status !== 403) {
      return false;
    }
    const body = (await response.json()) as { error: { message: string } };
    return body.error.message === PROTECTED_FOLDER_SLUG_RESERVED_MESSAGE;
  };

  test('指定された slug のフォルダの作成を 403 で拒否し、大文字小文字を区別しない。', async () => {
    const api = createApi(restricted);

    for (const slug of ['protected-team', 'Protected-Team']) {
      const response = await api.send(
        'POST',
        '/api/folders',
        { title: '横取り', slug },
        { headers: await sessionHeaders(STRANGER) },
      );

      assert.equal(await isReservedRejection(response), true, slug);
    }
  });

  test('指定されていない slug のフォルダの作成に成功。', async () => {
    const api = createApi(restricted);

    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料', slug: 'other-team' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(response.status, 201);
  });

  test('slug を指定しないフォルダの作成に成功。', async () => {
    const api = createApi(restricted);

    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(response.status, 201);
  });

  test('指定された slug への変更を 403 で拒否。', async () => {
    const api = createApi(restricted);
    await createOwnedFolder(api);

    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { slug: 'protected-team' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(await isReservedRejection(response), true);
  });

  test('指定された slug の別名の追加を 403 で拒否。', async () => {
    const api = createApi(restricted);
    await createOwnedFolder(api);

    const response = await api.send(
      'POST',
      '/api/folders/team-notes/aliases',
      { alias: 'protected-team' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(await isReservedRejection(response), true);
  });

  test('設定が無ければ、どの slug のフォルダも作成できる。', async () => {
    const api = createApi();

    const response = await api.send(
      'POST',
      '/api/folders',
      { title: '資料', slug: 'protected-team' },
      { headers: await sessionHeaders(OWNER) },
    );

    assert.equal(response.status, 201);
  });

  test('保護フォルダの slug を変えた後、自身の旧 slug (別名) への変更に成功。', async () => {
    const api = createApi(restricted);
    // 保護フォルダは、指定する前に作っておく。
    await createFolder(api.db, {
      title: '保護',
      slug: 'protected-team',
      visibility: 'public',
      acceptSubmissions: false,
      owner: {
        ownerProvider: OWNER.provider,
        ownerUserId: OWNER.providerUserId,
      },
    });
    const headers = await sessionHeaders(OWNER);

    const renamed = await api.send(
      'PUT',
      '/api/folders/protected-team',
      { slug: 'protected-renamed' },
      { headers },
    );
    assert.equal(renamed.status, 200);

    const restored = await api.send(
      'PUT',
      '/api/folders/protected-renamed',
      { slug: 'protected-team' },
      { headers },
    );
    assert.equal(restored.status, 200);
  });

  test('保護フォルダの旧 slug (別名) への変更は、別のフォルダでは 403 で拒否。', async () => {
    const api = createApi(restricted);
    await createFolder(api.db, {
      title: '保護',
      slug: 'protected-team',
      visibility: 'public',
      acceptSubmissions: false,
      owner: {
        ownerProvider: OWNER.provider,
        ownerUserId: OWNER.providerUserId,
      },
    });
    const headers = await sessionHeaders(OWNER);
    await api.send(
      'PUT',
      '/api/folders/protected-team',
      { slug: 'protected-renamed' },
      { headers },
    );
    await createOwnedFolder(api);

    const response = await api.send(
      'PUT',
      '/api/folders/team-notes',
      { slug: 'protected-team' },
      { headers },
    );

    assert.equal(await isReservedRejection(response), true);
  });
});
