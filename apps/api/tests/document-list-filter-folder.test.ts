/**
 * 文書一覧の、フォルダでの絞り込みと、一覧と詳細に含めるフォルダの要約の検査。
 *
 * 限定公開とパスコード保護のフォルダの slug は、フォルダへ入る手がかりになるため、
 * フォルダの URL を知る要求以外には返さない。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  type DocumentListResponse,
  type DocumentResponse,
} from '@patto-md/shared';
import {
  createApi,
  listIds,
  sessionCookie,
  folderViewCookie,
} from './helpers/document-list-filter.ts';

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
