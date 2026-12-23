/**
 * 文書一覧の、タイトルと有効期限の状態での絞り込みの検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  type DocumentListResponse,
  EXPIRATION_APPROACHING_DAYS,
  EXPIRATION_GRACE_PERIOD_DAYS,
} from '@patto-md/shared';
import {
  createApi,
  listIds,
  sessionCookie,
} from './helpers/document-list-filter.ts';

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
