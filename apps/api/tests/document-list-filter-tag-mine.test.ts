/**
 * 文書一覧の、タグでの絞り込みと `mine` との組み合わせの検査。
 *
 * 絞り込みは AND で組み合わせる。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { type DocumentListResponse, generatePat } from '@patto-md/shared';
import {
  createApi,
  listIds,
  sessionCookie,
} from './helpers/document-list-filter.ts';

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
