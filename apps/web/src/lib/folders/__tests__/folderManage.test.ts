import { describe, expect, it } from 'vitest';
import { MAX_FOLDER_DEPTH, type FolderListItem } from '@patto-md/shared';
import {
  buildParentOptions,
  describeEffectiveVisibility,
  describeMovePlan,
  describeParentOptionReason,
  isFolderOwner,
  planMove,
} from '../folderManage';

/** テスト用のフォルダ。`effectiveVisibility` は、省くと自分の公開範囲と同じ。 */
function folder(
  id: string,
  parentId: string | null,
  overrides: Partial<FolderListItem> = {},
): FolderListItem {
  const visibility = overrides.visibility ?? 'public';
  return {
    id,
    slug: `slug-${id}`,
    title: `フォルダ ${id}`,
    description: null,
    parentId,
    depth: 0,
    visibility,
    effectiveVisibility: overrides.effectiveVisibility ?? visibility,
    acceptSubmissions: false,
    documentCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

/**
 * 次の階層を、並びを崩して返すテスト用の一覧。
 *
 *   a ─ a1 ─ a11
 *    └─ a2
 *   b
 *
 * @returns 階層の順とは異なる順のフォルダの一覧。
 */
function sampleFolders(): FolderListItem[] {
  return [
    folder('b', null, { title: 'b' }),
    folder('a11', 'a1', { title: 'a11', depth: 2 }),
    folder('a', null, { title: 'a' }),
    folder('a2', 'a', { title: 'a2', depth: 1 }),
    folder('a1', 'a', { title: 'a1', depth: 1 }),
  ];
}

describe('親の選択肢(`buildParentOptions`)', () => {
  it('同じ親の下は、ID の順ではなく名前の順に並べる。', () => {
    const folders = [
      folder('x1', null, { title: 'う' }),
      folder('x2', null, { title: 'あ' }),
      folder('x3', null, { title: 'い' }),
    ];
    expect(buildParentOptions(folders, {}).map((o) => o.id)).toEqual([
      'x2',
      'x3',
      'x1',
    ]);
  });

  it('階層の順 (親の次に子、同じ親の下は名前の順) に並べ、深さを持たせる。', () => {
    const options = buildParentOptions(sampleFolders(), {});
    expect(options.map((o) => [o.id, o.depth])).toEqual([
      ['a', 0],
      ['a1', 1],
      ['a11', 2],
      ['a2', 1],
      ['b', 0],
    ]);
    expect(options.every((o) => !o.disabled && o.reason === null)).toBe(true);
  });

  it('移動では、自分を「自分」、子孫を「子孫」として選べなくする。', () => {
    const options = buildParentOptions(sampleFolders(), { movingId: 'a1' });
    const byId = Object.fromEntries(options.map((o) => [o.id, o]));
    expect(byId.a1).toMatchObject({ disabled: true, reason: 'self' });
    expect(byId.a11).toMatchObject({ disabled: true, reason: 'descendant' });
    expect(byId.a).toMatchObject({ disabled: false, reason: null });
    expect(byId.a2.disabled).toBe(false);
    expect(byId.b.disabled).toBe(false);
  });

  it('今の親に印を付ける。', () => {
    const options = buildParentOptions(sampleFolders(), {
      movingId: 'a1',
      currentParentId: 'a',
    });
    expect(options.filter((o) => o.isCurrent).map((o) => o.id)).toEqual(['a']);
  });

  it('部分木の下端が深さの上限を超える移動先は、選べなくする。', () => {
    // 深さ MAX-2 の親の下へ、高さ 1 (子を持つ) の部分木を移すと、下端が MAX になる。
    const chain: FolderListItem[] = [];
    for (let depth = 0; depth < MAX_FOLDER_DEPTH - 1; depth += 1) {
      chain.push(
        folder(`c${depth}`, depth === 0 ? null : `c${depth - 1}`, { depth }),
      );
    }
    const moving = [
      folder('m', null, { title: 'm' }),
      folder('m1', 'm', { depth: 1 }),
    ];
    const options = buildParentOptions([...chain, ...moving], {
      movingId: 'm',
    });
    const byId = Object.fromEntries(options.map((o) => [o.id, o]));
    // 深さ MAX-2 の c(MAX-2) の下へは、m が MAX-1、m1 が MAX になり超える。
    expect(byId[`c${MAX_FOLDER_DEPTH - 2}`]).toMatchObject({
      disabled: true,
      reason: 'depth',
    });
    // 1 つ上なら、m1 が MAX-1 に収まる。
    expect(byId[`c${MAX_FOLDER_DEPTH - 3}`].disabled).toBe(false);
  });

  it('作成では、新しい子の深さが上限に達する親を選べなくする。', () => {
    const chain: FolderListItem[] = [];
    for (let depth = 0; depth < MAX_FOLDER_DEPTH; depth += 1) {
      chain.push(
        folder(`c${depth}`, depth === 0 ? null : `c${depth - 1}`, { depth }),
      );
    }
    const options = buildParentOptions(chain, {});
    const deepest = options.find((o) => o.id === `c${MAX_FOLDER_DEPTH - 1}`);
    expect(deepest).toMatchObject({ disabled: true, reason: 'depth' });
    expect(
      options.find((o) => o.id === `c${MAX_FOLDER_DEPTH - 2}`)?.disabled,
    ).toBe(false);
  });
});

describe('選べない理由の文言(`describeParentOptionReason`)', () => {
  it('理由ごとの文言を返す。', () => {
    expect(describeParentOptionReason('self')).toBe('自分自身は選べません');
    expect(describeParentOptionReason('descendant')).toBe(
      '自分の子孫の下へは移動できません',
    );
    expect(describeParentOptionReason('depth')).toBe(
      `深さの上限 (${MAX_FOLDER_DEPTH} 段) を超えます`,
    );
  });
});

describe('移動の見込み(`planMove`)', () => {
  it('今の親と同じ場所への移動は、同じ場所として返す。', () => {
    expect(planMove(sampleFolders(), 'a1', 'a')).toEqual({
      ok: true,
      kind: 'same',
    });
    expect(planMove(sampleFolders(), 'a', null)).toEqual({
      ok: true,
      kind: 'same',
    });
  });

  it('公開範囲が変わらない移動は、緩む数も厳しくなる数も 0 にする。', () => {
    expect(planMove(sampleFolders(), 'a1', 'b')).toEqual({
      ok: true,
      kind: 'changed',
      loosened: 0,
      tightened: 0,
      boundaryChanged: 0,
    });
  });

  it('保護の親から外すと、保護を引き継いでいた部分木の数だけ緩む。', () => {
    const folders = [
      folder('p', null, { visibility: 'protected' }),
      folder('c', 'p', {
        depth: 1,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
      folder('g', 'c', {
        depth: 2,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
      folder('top', null),
    ];
    expect(planMove(folders, 'c', 'top')).toEqual({
      ok: true,
      kind: 'changed',
      loosened: 2,
      tightened: 0,
      boundaryChanged: 0,
    });
    expect(planMove(folders, 'c', null)).toEqual({
      ok: true,
      kind: 'changed',
      loosened: 2,
      tightened: 0,
      boundaryChanged: 0,
    });
  });

  it('保護の親の下へ入れると、部分木の数だけ厳しくなる。', () => {
    const folders = [
      folder('p', null, { visibility: 'protected' }),
      folder('x', null),
      folder('x1', 'x', { depth: 1 }),
    ];
    expect(planMove(folders, 'x', 'p')).toEqual({
      ok: true,
      kind: 'changed',
      loosened: 0,
      tightened: 2,
      boundaryChanged: 0,
    });
  });

  it('限定公開の親から外して公開の最上位へ移すと、緩む。', () => {
    const folders = [
      folder('u', null, { visibility: 'unlisted' }),
      folder('c', 'u', {
        depth: 1,
        visibility: 'public',
        effectiveVisibility: 'unlisted',
      }),
    ];
    expect(planMove(folders, 'c', null)).toEqual({
      ok: true,
      kind: 'changed',
      loosened: 1,
      tightened: 0,
      boundaryChanged: 0,
    });
  });

  it('自分が保護の子は、親が保護でも、移した先で保護のままなので緩む数に入らない。', () => {
    const folders = [
      folder('p', null, { visibility: 'protected' }),
      folder('c', 'p', {
        depth: 1,
        visibility: 'protected',
        effectiveVisibility: 'protected',
      }),
    ];
    expect(planMove(folders, 'c', null)).toEqual({
      ok: true,
      kind: 'changed',
      loosened: 0,
      tightened: 0,
      boundaryChanged: 0,
    });
  });

  it('別々の保護の親の間の移動は、公開範囲が保護のままでも、境界が変わる数を数える。', () => {
    const folders = [
      folder('p1', null, { visibility: 'protected' }),
      folder('p2', null, { visibility: 'protected' }),
      folder('c', 'p1', {
        depth: 1,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
      folder('g', 'c', {
        depth: 2,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
    ];
    expect(planMove(folders, 'c', 'p2')).toEqual({
      ok: true,
      kind: 'changed',
      loosened: 0,
      tightened: 0,
      boundaryChanged: 2,
    });
  });

  it('自分のパスコードを持つ保護のフォルダは、別の保護の親の下へ移しても、境界が変わらない。', () => {
    const folders = [
      folder('p1', null, { visibility: 'protected' }),
      folder('p2', null, { visibility: 'protected' }),
      folder('own', 'p1', {
        depth: 1,
        visibility: 'protected',
        effectiveVisibility: 'protected',
      }),
    ];
    expect(planMove(folders, 'own', 'p2')).toMatchObject({
      boundaryChanged: 0,
    });
  });

  it('部分木の中に自分のパスコードを持つ子孫がいても、その子孫と配下は数えない。', () => {
    const folders = [
      folder('p1', null, { visibility: 'protected' }),
      folder('p2', null, { visibility: 'protected' }),
      folder('x', 'p1', {
        depth: 1,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
      folder('inner', 'x', {
        depth: 2,
        visibility: 'protected',
        effectiveVisibility: 'protected',
      }),
      folder('leaf', 'inner', {
        depth: 3,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
    ];
    expect(planMove(folders, 'x', 'p2')).toMatchObject({ boundaryChanged: 1 });
  });

  it('保護でないフォルダを挟んで継承していた境界が、別の保護へ変わる移動も数える。', () => {
    const folders = [
      folder('p1', null, { visibility: 'protected' }),
      folder('p2', null, { visibility: 'protected' }),
      folder('x', 'p1', {
        depth: 1,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
      folder('a', 'x', {
        depth: 2,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
      folder('y', 'p2', {
        depth: 1,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
    ];
    expect(planMove(folders, 'a', 'y')).toMatchObject({ boundaryChanged: 1 });
  });

  it('保護の外にあるフォルダから、保護の下へ入れる移動は、境界が変わる数に入れない。', () => {
    const folders = [
      folder('open', null),
      folder('p', null, { visibility: 'protected' }),
      folder('q', 'p', {
        depth: 1,
        visibility: 'protected',
        effectiveVisibility: 'protected',
      }),
      folder('a', 'open', { depth: 1 }),
    ];
    expect(planMove(folders, 'a', 'q')).toMatchObject({
      boundaryChanged: 0,
      tightened: 1,
    });
  });

  it('同じ保護の親の下での付け替えは、境界が変わらない。', () => {
    const folders = [
      folder('p', null, { visibility: 'protected' }),
      folder('x', 'p', {
        depth: 1,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
      folder('y', 'p', {
        depth: 1,
        visibility: 'public',
        effectiveVisibility: 'protected',
      }),
    ];
    expect(planMove(folders, 'x', 'y')).toMatchObject({ boundaryChanged: 0 });
  });

  it('部分木の下端が深さの上限の手前に収まる移動は、成功する。', () => {
    const chain: FolderListItem[] = [];
    for (let depth = 0; depth < MAX_FOLDER_DEPTH - 1; depth += 1) {
      chain.push(
        folder(`c${depth}`, depth === 0 ? null : `c${depth - 1}`, { depth }),
      );
    }
    const folders = [...chain, folder('m', null)];
    expect(planMove(folders, 'm', `c${MAX_FOLDER_DEPTH - 2}`)).toEqual({
      ok: true,
      kind: 'changed',
      loosened: 0,
      tightened: 0,
      boundaryChanged: 0,
    });
  });

  it('自分や子孫の下への移動は、循環として失敗する。', () => {
    expect(planMove(sampleFolders(), 'a', 'a')).toEqual({
      ok: false,
      reason: 'cycle',
    });
    expect(planMove(sampleFolders(), 'a', 'a11')).toEqual({
      ok: false,
      reason: 'cycle',
    });
  });

  it('深さの上限を超える移動は、深さで失敗する。', () => {
    const chain: FolderListItem[] = [];
    for (let depth = 0; depth < MAX_FOLDER_DEPTH; depth += 1) {
      chain.push(
        folder(`c${depth}`, depth === 0 ? null : `c${depth - 1}`, { depth }),
      );
    }
    const folders = [...chain, folder('m', null)];
    expect(planMove(folders, 'm', `c${MAX_FOLDER_DEPTH - 1}`)).toEqual({
      ok: false,
      reason: 'depth',
    });
  });

  it('一覧に無いフォルダや親は、見つからないとして失敗する。', () => {
    expect(planMove(sampleFolders(), 'zzz', null)).toEqual({
      ok: false,
      reason: 'missing',
    });
    expect(planMove(sampleFolders(), 'a1', 'zzz')).toEqual({
      ok: false,
      reason: 'missing',
    });
  });
});

describe('実効の公開範囲の説明(`describeEffectiveVisibility`)', () => {
  it('親が無いときは、自分の公開範囲がそのまま実効で、補足は無い。', () => {
    expect(describeEffectiveVisibility('unlisted', null)).toEqual({
      effective: 'unlisted',
      label: '限定公開',
      note: null,
    });
  });

  it('親が同じか緩いときは、補足を出さない。', () => {
    expect(
      describeEffectiveVisibility('unlisted', {
        title: '親',
        effectiveVisibility: 'public',
      }).note,
    ).toBeNull();
    expect(
      describeEffectiveVisibility('unlisted', {
        title: '親',
        effectiveVisibility: 'unlisted',
      }).note,
    ).toBeNull();
  });

  it('親が保護のときは、実効が保護になり、保護を理由にした補足を出す。', () => {
    expect(
      describeEffectiveVisibility('public', {
        title: '社内',
        effectiveVisibility: 'protected',
      }),
    ).toEqual({
      effective: 'protected',
      label: 'パスコード保護',
      note: '親「社内」の公開範囲がパスコード保護のため、これより緩くはなりません。',
    });
  });

  it('親のほうが厳しいときは、親の名前を添えて、緩くならない旨を出す。', () => {
    expect(
      describeEffectiveVisibility('public', {
        title: '勉強会メモ',
        effectiveVisibility: 'unlisted',
      }),
    ).toEqual({
      effective: 'unlisted',
      label: '限定公開',
      note: '親「勉強会メモ」の公開範囲が限定公開のため、これより緩くはなりません。',
    });
  });
});

describe('所有者の判定(`isFolderOwner`)', () => {
  const user = { provider: 'github', providerUserId: '42' };

  it('ユーザー ID とプロバイダが一致すると、所有者とみなす。', () => {
    expect(
      isFolderOwner(user, { ownerUserId: '42', ownerProvider: 'github' }),
    ).toBe(true);
  });

  it('プロバイダが違えば、ユーザー ID が同じでも所有者ではない。', () => {
    expect(
      isFolderOwner(user, { ownerUserId: '42', ownerProvider: 'discord' }),
    ).toBe(false);
  });

  it('ユーザー ID が違えば、所有者ではない。', () => {
    expect(
      isFolderOwner(user, { ownerUserId: '43', ownerProvider: 'github' }),
    ).toBe(false);
  });

  it('未ログインと、匿名で作られたフォルダでは、所有者ではない。', () => {
    expect(
      isFolderOwner(null, { ownerUserId: '42', ownerProvider: 'github' }),
    ).toBe(false);
    expect(
      isFolderOwner(user, { ownerUserId: null, ownerProvider: null }),
    ).toBe(false);
  });
});

describe('移動の見込みの説明(`describeMovePlan`)', () => {
  it('同じ場所は、実行できない。', () => {
    expect(describeMovePlan({ ok: true, kind: 'same' })).toEqual({
      tone: 'same',
      message: '今と同じ場所です。移動先を変えてください。',
      requiresConfirm: false,
      canMove: false,
    });
  });

  it('循環、深さ、見つからない、のそれぞれで、実行できない誤りを返す。', () => {
    const expected = {
      cycle: '自分自身と、自分の子孫の下へは移動できません。',
      depth: '移動すると、深さの上限 (10 段) を超えます。',
      missing: '移動するフォルダか、移動先のフォルダが見つかりません。',
    } as const;
    for (const reason of ['cycle', 'depth', 'missing'] as const) {
      expect(describeMovePlan({ ok: false, reason })).toEqual({
        tone: 'error',
        message: expected[reason],
        requiresConfirm: false,
        canMove: false,
      });
    }
  });

  it('緩むときは、件数を添えた警告を出し、影響の確認を要する。', () => {
    const description = describeMovePlan({
      ok: true,
      kind: 'changed',
      loosened: 3,
      tightened: 0,
      boundaryChanged: 0,
    });
    expect(description).toMatchObject({
      tone: 'warning',
      requiresConfirm: true,
      canMove: true,
    });
    expect(description.message).toContain('3 件');
    expect(description.message).toContain('緩く');
  });

  it('緩む数があれば、厳しくなる数があっても、確認を要する。', () => {
    expect(
      describeMovePlan({
        ok: true,
        kind: 'changed',
        loosened: 1,
        tightened: 2,
        boundaryChanged: 0,
      }).requiresConfirm,
    ).toBe(true);
  });

  it('境界が変わるだけのときも、件数を添えた警告を出し、影響の確認を要する。', () => {
    const description = describeMovePlan({
      ok: true,
      kind: 'changed',
      loosened: 0,
      tightened: 0,
      boundaryChanged: 2,
    });
    expect(description).toMatchObject({
      tone: 'warning',
      requiresConfirm: true,
      canMove: true,
    });
    expect(description.message).toContain('2 件');
    expect(description.message).toContain('パスコード');
    expect(description.message).not.toContain('緩く');
  });

  it('緩むのに加えて境界も変わるときは、両方を説明する。', () => {
    const message = describeMovePlan({
      ok: true,
      kind: 'changed',
      loosened: 1,
      tightened: 0,
      boundaryChanged: 1,
    }).message;
    expect(message).toContain('緩く');
    expect(message).toContain('パスコード');
  });

  it('厳しくなるだけのときは、件数を知らせ、確認は要しない。', () => {
    const description = describeMovePlan({
      ok: true,
      kind: 'changed',
      loosened: 0,
      tightened: 2,
      boundaryChanged: 0,
    });
    expect(description).toMatchObject({
      tone: 'info',
      requiresConfirm: false,
      canMove: true,
    });
    expect(description.message).toContain('2 件');
    expect(description.message).toContain('厳しく');
  });

  it('公開範囲が変わらないときは、変わらない旨を知らせる。', () => {
    expect(
      describeMovePlan({
        ok: true,
        kind: 'changed',
        loosened: 0,
        tightened: 0,
        boundaryChanged: 0,
      }),
    ).toEqual({
      tone: 'info',
      message: '移動しても、公開範囲は変わりません。',
      requiresConfirm: false,
      canMove: true,
    });
  });
});
