import { describe, expect, it } from 'vitest';
import type { FolderVisibility } from '../../models/folder.ts';
import {
  MAX_FOLDER_DEPTH,
  MAX_FOLDERS_PER_OWNER,
} from '../../constants/limits.ts';
import {
  computeFolderPlacement,
  findBoundaryChangedFolders,
  findLoosenedFolders,
  getFolderAncestorIds,
  getSubtreePathRange,
  isPathInSubtree,
  mostRestrictiveVisibility,
  planSubtreePlacement,
  type FolderPlacement,
  type FolderPlacementWithId,
  type SubtreeFolder,
} from '../folder-hierarchy.ts';

/** 公開の最上位フォルダの配置。 */
const ROOT_PUBLIC: FolderPlacement = {
  path: '/r/',
  depth: 0,
  effectiveVisibility: 'public',
  accessRootId: null,
};

describe('階層と件数の上限', () => {
  it('階層の段数の上限は 10 段。', () => {
    expect(MAX_FOLDER_DEPTH).toBe(10);
  });

  it('1 人が所有できるフォルダの上限は 100 件。', () => {
    expect(MAX_FOLDERS_PER_OWNER).toBe(100);
  });
});

describe('mostRestrictiveVisibility', () => {
  it.each([
    ['public', 'public', 'public'],
    ['public', 'unlisted', 'unlisted'],
    ['unlisted', 'public', 'unlisted'],
    ['unlisted', 'protected', 'protected'],
    ['protected', 'public', 'protected'],
    ['protected', 'protected', 'protected'],
  ] as const)('%s と %s のうち厳しいのは %s。', (a, b, expected) => {
    expect(mostRestrictiveVisibility(a, b)).toBe(expected);
  });
});

describe('computeFolderPlacement', () => {
  it('最上位のフォルダは、経路と深さが自分だけで決まる。', () => {
    expect(
      computeFolderPlacement({ id: 'a', visibility: 'public', parent: null }),
    ).toEqual({
      ok: true,
      placement: {
        path: '/a/',
        depth: 0,
        effectiveVisibility: 'public',
        accessRootId: null,
      },
    });
  });

  it('最上位の保護のフォルダは、自分がパスコードの境界になる。', () => {
    const result = computeFolderPlacement({
      id: 'a',
      visibility: 'protected',
      parent: null,
    });
    expect(result).toEqual({
      ok: true,
      placement: {
        path: '/a/',
        depth: 0,
        effectiveVisibility: 'protected',
        accessRootId: 'a',
      },
    });
  });

  it('公開の子は、公開の親の経路に連なり、深さが 1 増える。', () => {
    const result = computeFolderPlacement({
      id: 'c',
      visibility: 'public',
      parent: ROOT_PUBLIC,
    });
    expect(result).toEqual({
      ok: true,
      placement: {
        path: '/r/c/',
        depth: 1,
        effectiveVisibility: 'public',
        accessRootId: null,
      },
    });
  });

  it('保護の親の下の公開の子は、実効が保護になり、親がパスコードの境界になる。', () => {
    const parent: FolderPlacement = {
      path: '/r/',
      depth: 0,
      effectiveVisibility: 'protected',
      accessRootId: 'r',
    };
    const result = computeFolderPlacement({
      id: 'c',
      visibility: 'public',
      parent,
    });
    expect(result).toEqual({
      ok: true,
      placement: {
        path: '/r/c/',
        depth: 1,
        effectiveVisibility: 'protected',
        accessRootId: 'r',
      },
    });
  });

  it('保護の親の下の保護の子は、自分がパスコードの境界になる。', () => {
    const parent: FolderPlacement = {
      path: '/r/',
      depth: 0,
      effectiveVisibility: 'protected',
      accessRootId: 'r',
    };
    const result = computeFolderPlacement({
      id: 'c',
      visibility: 'protected',
      parent,
    });
    expect(result.ok && result.placement.accessRootId).toBe('c');
  });

  it('限定公開の親の下の公開の子は、実効が限定公開になる。', () => {
    const parent: FolderPlacement = {
      ...ROOT_PUBLIC,
      effectiveVisibility: 'unlisted',
    };
    const result = computeFolderPlacement({
      id: 'c',
      visibility: 'public',
      parent,
    });
    expect(result.ok && result.placement.effectiveVisibility).toBe('unlisted');
  });

  it('公開の親の下の保護の子は、実効が保護で、自分が境界になる。', () => {
    const result = computeFolderPlacement({
      id: 'c',
      visibility: 'protected',
      parent: ROOT_PUBLIC,
    });
    expect(result.ok && result.placement.effectiveVisibility).toBe('protected');
    expect(result.ok && result.placement.accessRootId).toBe('c');
  });

  it('深さの上限の段に置ける。', () => {
    const parent: FolderPlacement = {
      ...ROOT_PUBLIC,
      depth: MAX_FOLDER_DEPTH - 2,
    };
    const result = computeFolderPlacement({
      id: 'c',
      visibility: 'public',
      parent,
    });
    expect(result.ok && result.placement.depth).toBe(MAX_FOLDER_DEPTH - 1);
  });

  it('深さの上限を超える段には置けない。', () => {
    const parent: FolderPlacement = {
      ...ROOT_PUBLIC,
      depth: MAX_FOLDER_DEPTH - 1,
    };
    expect(
      computeFolderPlacement({ id: 'c', visibility: 'public', parent }),
    ).toEqual({ ok: false, reason: 'depth' });
  });
});

/** 部分木の例 (r の下に a と b、a の下に c)。b は保護。 */
function sampleSubtree(): SubtreeFolder[] {
  return [
    { id: 'r', parentId: null, visibility: 'public' },
    { id: 'a', parentId: 'r', visibility: 'public' },
    { id: 'b', parentId: 'r', visibility: 'protected' },
    { id: 'c', parentId: 'a', visibility: 'public' },
  ];
}

/** 配置の一覧を、ID から引ける形にする。 */
function indexById<T extends { id: string }>(items: readonly T[]) {
  return new Map(items.map((item) => [item.id, item]));
}

/** 公開の最上位 x の配置 (移動先の親)。 */
const PARENT_X = { id: 'x', ...ROOT_PUBLIC, path: '/x/' };

/** 保護の最上位 x の配置 (移動先の親)。 */
const PROTECTED_PARENT_X = {
  id: 'x',
  path: '/x/',
  depth: 0,
  effectiveVisibility: 'protected' as const,
  accessRootId: 'x',
};

describe('planSubtreePlacement', () => {
  it('最上位のまま、部分木の配置を計算する。', () => {
    const result = planSubtreePlacement({
      rootId: 'r',
      newParent: null,
      folders: sampleSubtree(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = indexById(result.placements);
    expect(byId.get('c')).toEqual({
      id: 'c',
      path: '/r/a/c/',
      depth: 2,
      effectiveVisibility: 'public',
      accessRootId: null,
    });
    expect(byId.get('b')).toEqual({
      id: 'b',
      path: '/r/b/',
      depth: 1,
      effectiveVisibility: 'protected',
      accessRootId: 'b',
    });
  });

  it('結果は、親が子より先に並ぶ。', () => {
    const result = planSubtreePlacement({
      rootId: 'r',
      newParent: null,
      // 入力の順を、子が先になるように並べ替えておく。
      folders: [...sampleSubtree()].reverse(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const order = result.placements.map((placement) => placement.id);
    expect(order[0]).toBe('r');
    expect(order.indexOf('a')).toBeLessThan(order.indexOf('c'));
    expect(new Set(order)).toEqual(new Set(['r', 'a', 'b', 'c']));
  });

  it('別の親の下へ移し、経路と深さの付け替えに成功。', () => {
    const result = planSubtreePlacement({
      rootId: 'a',
      newParent: PARENT_X,
      folders: sampleSubtree().filter((f) => f.id === 'a' || f.id === 'c'),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = indexById(result.placements);
    expect(byId.get('a')?.path).toBe('/x/a/');
    expect(byId.get('a')?.depth).toBe(1);
    expect(byId.get('c')?.path).toBe('/x/a/c/');
    expect(byId.get('c')?.depth).toBe(2);
  });

  it('最上位への移動で、経路と深さが最上位の値になることを確認。', () => {
    const result = planSubtreePlacement({
      rootId: 'a',
      newParent: null,
      folders: sampleSubtree().filter((f) => f.id === 'a' || f.id === 'c'),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = indexById(result.placements);
    expect(byId.get('a')?.path).toBe('/a/');
    expect(byId.get('a')?.depth).toBe(0);
    expect(byId.get('c')?.path).toBe('/a/c/');
    expect(byId.get('c')?.depth).toBe(1);
  });

  it('保護の親の下へ移すと、部分木の全体が保護になり、親が境界になる。', () => {
    const result = planSubtreePlacement({
      rootId: 'a',
      newParent: PROTECTED_PARENT_X,
      folders: sampleSubtree().filter((f) => f.id === 'a' || f.id === 'c'),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = indexById(result.placements);
    expect(byId.get('c')?.effectiveVisibility).toBe('protected');
    expect(byId.get('c')?.accessRootId).toBe('x');
  });

  it('子が自分のパスコードを持てば、その子の部分木は子が境界になる。', () => {
    const folders: SubtreeFolder[] = [
      { id: 'a', parentId: 'x', visibility: 'public' },
      { id: 'p', parentId: 'a', visibility: 'protected' },
      { id: 'q', parentId: 'p', visibility: 'public' },
    ];
    const result = planSubtreePlacement({
      rootId: 'a',
      newParent: PROTECTED_PARENT_X,
      folders,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = indexById(result.placements);
    expect(byId.get('a')?.accessRootId).toBe('x');
    expect(byId.get('p')?.accessRootId).toBe('p');
    expect(byId.get('q')?.accessRootId).toBe('p');
  });

  it('現在の親を渡して、根の公開範囲だけを変えた配置を計算できる。', () => {
    const parent = { id: 'r', ...ROOT_PUBLIC };
    const result = planSubtreePlacement({
      rootId: 'a',
      newParent: parent,
      folders: [
        { id: 'a', parentId: 'r', visibility: 'unlisted' },
        { id: 'c', parentId: 'a', visibility: 'public' },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = indexById(result.placements);
    expect(byId.get('a')?.effectiveVisibility).toBe('unlisted');
    expect(byId.get('c')?.effectiveVisibility).toBe('unlisted');
    expect(byId.get('c')?.path).toBe('/r/a/c/');
  });

  it('孫の下へも移せない (孫が一覧にあり、経路は根を通らない場合)。', () => {
    const newParent = {
      id: 'c',
      path: '/zzz/',
      depth: 0,
      effectiveVisibility: 'public' as const,
      accessRootId: null,
    };
    expect(
      planSubtreePlacement({
        rootId: 'r',
        newParent,
        folders: sampleSubtree(),
      }),
    ).toEqual({ ok: false, reason: 'cycle' });
  });

  it('根の ID を含むだけの別のフォルダの下への移動に成功。', () => {
    // 根 a の ID を接頭辞に持つ ab の下は、a の子孫ではない。
    const newParent = {
      id: 'ab',
      path: '/ab/',
      depth: 0,
      effectiveVisibility: 'public' as const,
      accessRootId: null,
    };
    const result = planSubtreePlacement({
      rootId: 'a',
      newParent,
      folders: [{ id: 'a', parentId: 'r', visibility: 'public' }],
    });
    expect(result.ok).toBe(true);
  });

  it('自分の子孫の下へは移せない (子孫が一覧にある場合)。', () => {
    const newParent = {
      id: 'c',
      path: '/zzz/',
      depth: 0,
      effectiveVisibility: 'public' as const,
      accessRootId: null,
    };
    expect(
      planSubtreePlacement({
        rootId: 'a',
        newParent,
        folders: sampleSubtree(),
      }),
    ).toEqual({ ok: false, reason: 'cycle' });
  });

  it('自分の子孫の下へは移せない (子孫が一覧に無く、経路だけが根を通る場合)。', () => {
    const newParent = {
      id: 'deep',
      path: '/r/a/c/deep/',
      depth: 3,
      effectiveVisibility: 'public' as const,
      accessRootId: null,
    };
    expect(
      planSubtreePlacement({
        rootId: 'a',
        newParent,
        folders: sampleSubtree().filter((f) => f.id === 'a' || f.id === 'c'),
      }),
    ).toEqual({ ok: false, reason: 'cycle' });
  });

  it('自分自身の下へは移せない。', () => {
    const newParent = {
      id: 'a',
      path: '/r/a/',
      depth: 1,
      effectiveVisibility: 'public' as const,
      accessRootId: null,
    };
    expect(
      planSubtreePlacement({
        rootId: 'a',
        newParent,
        folders: sampleSubtree(),
      }),
    ).toEqual({ ok: false, reason: 'cycle' });
  });

  it('部分木に関係のないフォルダが一覧に混ざっていても、そのフォルダの下への移動に成功。', () => {
    // b は a の子孫ではない。移動先として b を選んでも、循環にならない。
    const newParent = {
      id: 'b',
      path: '/r/b/',
      depth: 1,
      effectiveVisibility: 'protected' as const,
      accessRootId: 'b',
    };
    const result = planSubtreePlacement({
      rootId: 'a',
      newParent,
      folders: sampleSubtree(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = indexById(result.placements);
    expect(byId.get('a')?.path).toBe('/r/b/a/');
    expect(byId.get('a')?.accessRootId).toBe('b');
    // 一覧にある a の子孫の c だけが、結果に含まれる。
    expect(result.placements.map((p) => p.id).sort()).toEqual(['a', 'c']);
  });

  it('移した後に、部分木のどこかが深さの上限を超えるなら断る。', () => {
    const newParent = {
      ...PARENT_X,
      depth: MAX_FOLDER_DEPTH - 2,
    };
    // a は深さ 9 (最後の段) に収まるが、子の c が上限を超える。
    expect(
      planSubtreePlacement({
        rootId: 'a',
        newParent,
        folders: sampleSubtree().filter((f) => f.id === 'a' || f.id === 'c'),
      }),
    ).toEqual({ ok: false, reason: 'depth' });
  });

  it('部分木の最も深いフォルダがちょうど上限の段に収まる移動に成功。', () => {
    const newParent = {
      ...PARENT_X,
      depth: MAX_FOLDER_DEPTH - 3,
    };
    const result = planSubtreePlacement({
      rootId: 'a',
      newParent,
      folders: sampleSubtree().filter((f) => f.id === 'a' || f.id === 'c'),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(indexById(result.placements).get('c')?.depth).toBe(
      MAX_FOLDER_DEPTH - 1,
    );
  });

  it('部分木の根が一覧に無ければ断る。', () => {
    expect(
      planSubtreePlacement({
        rootId: 'zzz',
        newParent: null,
        folders: sampleSubtree(),
      }),
    ).toEqual({ ok: false, reason: 'missing_root' });
  });

  it('親の ID が循環している一覧でも、計算の終了に成功。', () => {
    const result = planSubtreePlacement({
      rootId: 'a',
      newParent: null,
      folders: [
        { id: 'a', parentId: 'c', visibility: 'public' },
        { id: 'b', parentId: 'a', visibility: 'public' },
        { id: 'c', parentId: 'b', visibility: 'public' },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.placements.map((p) => p.id).sort()).toEqual(['a', 'b', 'c']);
  });
});

/** 実効の公開範囲だけを持つ、変更前の行。 */
function before(id: string, effectiveVisibility: FolderVisibility) {
  return { id, effectiveVisibility };
}

/** 実効の公開範囲だけを意味のある値にした、変更後の配置。 */
function after(
  id: string,
  effectiveVisibility: FolderVisibility,
): FolderPlacementWithId {
  return {
    id,
    path: `/${id}/`,
    depth: 0,
    effectiveVisibility,
    accessRootId: effectiveVisibility === 'protected' ? id : null,
  };
}

describe('findLoosenedFolders', () => {
  it.each([
    ['protected', 'public'],
    ['protected', 'unlisted'],
    ['unlisted', 'public'],
  ] as const)('%s から %s への変更を、緩んだと判定。', (from, to) => {
    expect(findLoosenedFolders([before('a', from)], [after('a', to)])).toEqual([
      'a',
    ]);
  });

  it.each([
    ['public', 'public'],
    ['public', 'unlisted'],
    ['public', 'protected'],
    ['unlisted', 'unlisted'],
    ['unlisted', 'protected'],
    ['protected', 'protected'],
  ] as const)('%s から %s への変更を、緩んだと判定しない。', (from, to) => {
    expect(findLoosenedFolders([before('a', from)], [after('a', to)])).toEqual(
      [],
    );
  });

  it('緩んだフォルダだけの ID を返す。', () => {
    expect(
      findLoosenedFolders(
        [
          before('a', 'protected'),
          before('c', 'protected'),
          before('d', 'unlisted'),
        ],
        [after('a', 'public'), after('c', 'protected'), after('d', 'unlisted')],
      ),
    ).toEqual(['a']);
  });

  it('変更前の行が無いフォルダ (新しく加わったもの) は、緩んだとみなさない。', () => {
    expect(findLoosenedFolders([], [after('a', 'public')])).toEqual([]);
  });
});

describe('getSubtreePathRange', () => {
  it('部分木の範囲検索の下限と上限を返す。', () => {
    expect(getSubtreePathRange('/a/b/')).toEqual({
      lower: '/a/b/',
      upper: '/a/b0',
    });
  });

  it('範囲は、子孫の経路を含み、兄弟の経路を含まない。', () => {
    const { lower, upper } = getSubtreePathRange('/a/b/');
    const inRange = (path: string) => path >= lower && path < upper;
    expect(inRange('/a/b/')).toBe(true);
    expect(inRange('/a/b/c/')).toBe(true);
    expect(inRange('/a/b/c/d/')).toBe(true);
    expect(inRange('/a/bb/')).toBe(false);
    expect(inRange('/a/b-c/')).toBe(false);
    expect(inRange('/a/')).toBe(false);
    expect(inRange('/a/c/')).toBe(false);
  });
});

describe('isPathInSubtree', () => {
  it('自分と子孫を含み、兄弟と祖先を含まない。', () => {
    expect(isPathInSubtree('/a/b/', '/a/b/')).toBe(true);
    expect(isPathInSubtree('/a/b/', '/a/b/c/')).toBe(true);
    expect(isPathInSubtree('/a/b/', '/a/bb/')).toBe(false);
    expect(isPathInSubtree('/a/b/', '/a/')).toBe(false);
  });
});

describe('getFolderAncestorIds', () => {
  it('祖先の ID を、最上位から親までの順に返す。自分は含めない。', () => {
    expect(getFolderAncestorIds('/a/b/c/')).toEqual(['a', 'b']);
  });

  it('最上位のフォルダの祖先は空。', () => {
    expect(getFolderAncestorIds('/a/')).toEqual([]);
  });
});

describe('findBoundaryChangedFolders', () => {
  const placement = (id: string, accessRootId: string | null) => ({
    id,
    path: `/${id}/`,
    depth: 0,
    effectiveVisibility: 'protected' as const,
    accessRootId,
  });

  it('別の保護のフォルダの境界へ付け替わるフォルダを返す。', () => {
    expect(
      findBoundaryChangedFolders(
        [{ id: 'a', accessRootId: 'p1' }],
        [placement('a', 'p2')],
      ),
    ).toEqual(['a']);
  });

  it('境界が同じフォルダは返さない。', () => {
    expect(
      findBoundaryChangedFolders(
        [{ id: 'a', accessRootId: 'p1' }],
        [placement('a', 'p1')],
      ),
    ).toEqual([]);
  });

  it('保護から外れる変更と、保護の下へ入る変更は、実効の公開範囲が変わるため返さない。', () => {
    expect(
      findBoundaryChangedFolders(
        [
          { id: 'out', accessRootId: 'p1' },
          { id: 'in', accessRootId: null },
        ],
        [placement('out', null), placement('in', 'p2')],
      ),
    ).toEqual([]);
  });

  it('現在の一覧に無いフォルダは返さない。', () => {
    expect(findBoundaryChangedFolders([], [placement('a', 'p2')])).toEqual([]);
  });
});
