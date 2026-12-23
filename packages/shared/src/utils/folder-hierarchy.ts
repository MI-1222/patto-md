/**
 * フォルダの階層の計算を行う純粋関数。
 *
 * 祖先から継承した公開範囲とパスコードの境界、部分木の配置、子孫の範囲検索の境界を扱う。
 * D1 の行の書き換えは API が行い、ここでは入力の検証と、書き換え後の値の計算だけを担う。
 *
 * @module
 */

import { MAX_FOLDER_DEPTH } from '../constants/folder.ts';
import type { FolderVisibility } from '../models/folder.ts';

/** 公開範囲の厳しさ。値が大きいほど厳しい。 */
const VISIBILITY_STRICTNESS: Record<FolderVisibility, number> = {
  public: 0,
  unlisted: 1,
  protected: 2,
};

/** 経路の区切り文字。 */
const PATH_SEPARATOR = '/';

/** 経路の区切り文字の次の文字。部分木の範囲検索の上限に使う。 */
const PATH_SEPARATOR_NEXT = '0';

/** フォルダの階層上の位置と、祖先から継承した結果。`folders` テーブルの `path`、`depth`、`effective_visibility`、`access_root_id` に対応する。 */
export interface FolderPlacement {
  /** 祖先から自分までの ID を `/` で囲んでつないだ経路 (例: `/rootid/childid/`)。 */
  path: string;

  /** 最上位を 0 とする深さ。 */
  depth: number;

  /** 祖先と自分の公開範囲のうち、最も厳しいもの。 */
  effectiveVisibility: FolderVisibility;

  /** パスコードを照合するフォルダの ID。自分を含め最も近い保護されたフォルダで、無ければ `null`。 */
  accessRootId: string | null;
}

/** 部分木の各フォルダの配置の計算結果。 */
export interface FolderPlacementWithId extends FolderPlacement {
  /** フォルダの ID。 */
  id: string;
}

/** 部分木の計算に使う、現在のフォルダの行。 */
export interface SubtreeFolder {
  /** フォルダの ID。 */
  id: string;

  /** 親の ID (最上位は `null`)。 */
  parentId: string | null;

  /** 自分に設定した公開範囲。 */
  visibility: FolderVisibility;
}

/** 配置の計算の失敗の理由。`depth` は階層の深さの上限を超えた場合、`cycle` は自分の部分木の下へ移そうとした場合、`missing_root` は部分木の根が一覧に無い場合。 */
export type PlacementFailureReason = 'depth' | 'cycle' | 'missing_root';

/** 1 つのフォルダの配置の計算結果。 */
export type ComputeFolderPlacementResult =
  { ok: true; placement: FolderPlacement } | { ok: false; reason: 'depth' };

/** 部分木の配置の計算結果。 */
export type PlanSubtreePlacementResult =
  | { ok: true; placements: FolderPlacementWithId[] }
  | { ok: false; reason: PlacementFailureReason };

/**
 * 2 つの公開範囲のうち、厳しいほうを返す (`public`、`unlisted`、`protected` の順に厳しい)。
 *
 * @param a - 公開範囲。
 * @param b - もう 1 つの公開範囲。
 * @returns 厳しいほうの公開範囲。
 */
export function mostRestrictiveVisibility(
  a: FolderVisibility,
  b: FolderVisibility,
): FolderVisibility {
  return VISIBILITY_STRICTNESS[a] >= VISIBILITY_STRICTNESS[b] ? a : b;
}

/**
 * フォルダ 1 件の配置 (経路、深さ、継承の結果) を、親の配置から計算する。
 *
 * - 実効の公開範囲は、親の実効と自分の公開範囲のうち厳しいほう
 * - パスコードの境界は、自分が保護なら自分、そうでなければ親の境界
 *
 * @param input - フォルダの ID と公開範囲、親の配置 (最上位は `null`)。
 * @returns 配置。深さの上限を超える場合は失敗。
 */
export function computeFolderPlacement(input: {
  id: string;
  visibility: FolderVisibility;
  parent: FolderPlacement | null;
}): ComputeFolderPlacementResult {
  const { id, visibility, parent } = input;
  const depth = parent ? parent.depth + 1 : 0;
  if (depth >= MAX_FOLDER_DEPTH) {
    return { ok: false, reason: 'depth' };
  }
  const path = `${parent ? parent.path : PATH_SEPARATOR}${id}${PATH_SEPARATOR}`;
  const effectiveVisibility = parent
    ? mostRestrictiveVisibility(parent.effectiveVisibility, visibility)
    : visibility;
  const accessRootId =
    visibility === 'protected' ? id : (parent?.accessRootId ?? null);
  return {
    ok: true,
    placement: { path, depth, effectiveVisibility, accessRootId },
  };
}

/**
 * 部分木の根を新しい親の下へ置いたときの、部分木の全フォルダの配置を計算する。
 *
 * 書き込みの前に、移動の検査 (循環、深さの上限) と、公開範囲が緩むかの判定のために使う。
 * 公開範囲の変更で計算し直す場合は、`newParent` に現在の親の配置を渡し、`folders` の根の `visibility` を変更後の値にする。
 * D1 への書き込みは、同じ規則を SQL で書いた文が、行の現在の値から行う (API 側の `prepareSubtreeRecompute`)。
 * `folders` は根と、根から親をたどれる子孫を含む。たどれないフォルダは、結果に含めず、循環の判定にも使わない。
 * 新しい親が、根から親をたどれる子孫である場合と、新しい親の経路が根を通る場合は、循環とみなす。
 *
 * 次の図は、検査と、根から幅優先で配置を計算する順序を示す。
 *
 * ```mermaid
 * flowchart TD
 *   Root{{"根が folders にあるか"}} -- "無い" --> MissingRoot["失敗: missing_root"]
 *   Root -- "有る" --> Cycle{{"新しい親が根の部分木の中か、<br>親の経路が根を通るか"}}
 *   Cycle -- "はい" --> CycleError["失敗: cycle"]
 *   Cycle -- "いいえ（親が無い場合を含む）" --> Next["次のフォルダを取り出す<br>（最初は根）"]
 *   Next --> Depth{{"深さが MAX_FOLDER_DEPTH 以上か"}}
 *   Depth -- "はい" --> DepthError["失敗: depth"]
 *   Depth -- "いいえ" --> Compute["経路、深さ、<br>実効の公開範囲（親と自分の厳しいほう）、<br>パスコードの境界（自分が保護なら自分、<br>そうでなければ親の値）を計算"]
 *   Compute --> Enqueue["子を待ち行列へ追加"]
 *   Enqueue --> Rest{{"残りがあるか"}}
 *   Rest -- "有る" --> Next
 *   Rest -- "無い" --> Done["成功: 親から子の順の配置"]
 * ```
 *
 * @param input - 根の ID、新しい親の ID と配置 (最上位へ置く場合は `null`)、部分木のフォルダの一覧。
 * @returns 親から子の順に並べた配置。自分の部分木の下へ移す場合は `cycle`、深さの上限を超える場合は `depth`、根が一覧に無い場合は `missing_root` で失敗。
 */
export function planSubtreePlacement(input: {
  rootId: string;
  newParent: (FolderPlacement & { id: string }) | null;
  folders: readonly SubtreeFolder[];
}): PlanSubtreePlacementResult {
  const { rootId, newParent, folders } = input;
  const root = folders.find((folder) => folder.id === rootId);
  if (!root) {
    return { ok: false, reason: 'missing_root' };
  }

  const childrenByParent = new Map<string, SubtreeFolder[]>();
  for (const folder of folders) {
    if (folder.parentId === null) continue;
    const siblings = childrenByParent.get(folder.parentId) ?? [];
    siblings.push(folder);
    childrenByParent.set(folder.parentId, siblings);
  }

  // 根からたどれる子孫を先に集め、新しい親がその中にあれば循環とみなす。
  // 呼び出し側が、部分木に関係のないフォルダを渡していても、判定は変わらない。
  if (newParent) {
    const subtreeIds = new Set<string>([rootId]);
    const pending = [rootId];
    while (pending.length > 0) {
      const currentId = pending.pop() as string;
      for (const child of childrenByParent.get(currentId) ?? []) {
        if (!subtreeIds.has(child.id)) {
          subtreeIds.add(child.id);
          pending.push(child.id);
        }
      }
    }
    const insideSubtree =
      subtreeIds.has(newParent.id) ||
      newParent.path.includes(`${PATH_SEPARATOR}${rootId}${PATH_SEPARATOR}`);
    if (insideSubtree) {
      return { ok: false, reason: 'cycle' };
    }
  }

  const placements: FolderPlacementWithId[] = [];
  const queue: Array<{
    folder: SubtreeFolder;
    parent: FolderPlacement | null;
  }> = [{ folder: root, parent: newParent }];
  const visited = new Set<string>([rootId]);
  for (let index = 0; index < queue.length; index += 1) {
    const { folder, parent } = queue[index];
    const computed = computeFolderPlacement({
      id: folder.id,
      visibility: folder.visibility,
      parent,
    });
    if (!computed.ok) {
      return computed;
    }
    placements.push({ id: folder.id, ...computed.placement });
    for (const child of childrenByParent.get(folder.id) ?? []) {
      if (!visited.has(child.id)) {
        visited.add(child.id);
        queue.push({ folder: child, parent: computed.placement });
      }
    }
  }
  return { ok: true, placements };
}

/**
 * 配置の変更によって、実効の公開範囲が緩んだフォルダの ID を返す。
 *
 * 保護から公開へ、保護から限定公開へ、限定公開から公開へ変わったものを緩んだとみなす。
 * 緩む変更は、これまで見せていなかった文書を見せる側へ動くため、確認を要する操作の判定に使う。
 *
 * @param current - 現在の実効の公開範囲。
 * @param planned - 変更後の配置。
 * @returns 緩んだフォルダの ID。
 */
export function findLoosenedFolders(
  current: ReadonlyArray<{ id: string; effectiveVisibility: FolderVisibility }>,
  planned: readonly FolderPlacementWithId[],
): string[] {
  const currentById = new Map(
    current.map((folder) => [folder.id, folder.effectiveVisibility]),
  );
  return planned
    .filter((placement) => {
      const before = currentById.get(placement.id);
      return (
        before !== undefined &&
        VISIBILITY_STRICTNESS[placement.effectiveVisibility] <
          VISIBILITY_STRICTNESS[before]
      );
    })
    .map((placement) => placement.id);
}

/**
 * 配置の変更によって、閲覧に要るパスコードの境界が、別の保護のフォルダへ付け替わるフォルダの ID を返す。
 *
 * 変更の前後のどちらも保護のフォルダの下にあり、境界 (`accessRootId`) が違うものが当たる。
 * 実効の公開範囲は保護のまま変わらないため `findLoosenedFolders` には現れないが、
 * 閲覧できる人 (移動先のパスコードを知る人) が変わるため、確認を要する操作の判定に使う。
 * 保護から外れる変更と、保護の下へ入る変更は、実効の公開範囲が変わるため、対象にしない。
 *
 * @param current - 現在の、閲覧に要るパスコードの境界。
 * @param planned - 変更後の配置。
 * @returns 境界が付け替わるフォルダの ID。
 */
export function findBoundaryChangedFolders(
  current: ReadonlyArray<{ id: string; accessRootId: string | null }>,
  planned: readonly FolderPlacementWithId[],
): string[] {
  const currentById = new Map(
    current.map((folder) => [folder.id, folder.accessRootId]),
  );
  return planned
    .filter((placement) => {
      const before = currentById.get(placement.id);
      return (
        before !== undefined &&
        before !== null &&
        placement.accessRootId !== null &&
        before !== placement.accessRootId
      );
    })
    .map((placement) => placement.id);
}

/**
 * 部分木 (自分と子孫) を経路で範囲検索するための境界を返す。
 *
 * `path >= lower AND path < upper` で、自分と子孫に一致する。
 * 区切りの `/` の次の文字が `0` であることを使うため、同じ接頭辞を持つ兄弟 (`/a/bb/` など) は含まない。
 * 子孫だけを引く場合は、`path <> lower` を足す。
 *
 * @param path - 部分木の根の経路 (末尾が `/`)。
 * @returns 範囲の下限 (含む) と上限 (含まない)。
 */
export function getSubtreePathRange(path: string): {
  lower: string;
  upper: string;
} {
  return {
    lower: path,
    upper: `${path.slice(0, -1)}${PATH_SEPARATOR_NEXT}`,
  };
}

/**
 * 経路が、根の経路の部分木 (自分を含む) に入るかを判定する。
 *
 * @param rootPath - 部分木の根の経路。
 * @param path - 判定する経路。
 * @returns 部分木に入る場合は `true`。
 */
export function isPathInSubtree(rootPath: string, path: string): boolean {
  const { lower, upper } = getSubtreePathRange(rootPath);
  return path >= lower && path < upper;
}

/**
 * 経路から、祖先の ID を最上位から親までの順に取り出す。自分は含めない。
 *
 * @param path - フォルダの経路。
 * @returns 祖先の ID の配列。最上位のフォルダでは空。
 */
export function getFolderAncestorIds(path: string): string[] {
  const ids = path.split(PATH_SEPARATOR).filter((part) => part !== '');
  return ids.slice(0, -1);
}
