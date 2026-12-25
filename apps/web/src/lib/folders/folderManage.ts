/**
 * フォルダの作成・移動・設定の画面に使う、純粋な関数。
 *
 * 自分のフォルダの一覧 (親子の関係と公開範囲を持つ) から、親の選択肢と移動の見込みを作る。
 * 配置の計算は、API と同じ規則の `@patto-md/shared` の関数を使う。
 *
 * @module
 */
import {
  computeFolderPlacement,
  findBoundaryChangedFolders,
  findLoosenedFolders,
  MAX_FOLDER_DEPTH,
  mostRestrictiveVisibility,
  planSubtreePlacement,
  type FolderListItem,
  type FolderPlacement,
  type FolderVisibility,
} from '@patto-md/shared';
import { FOLDER_VISIBILITY_LABELS } from './folderView';

/** 親の選択肢を選べない理由。 */
export type ParentOptionReason = 'self' | 'descendant' | 'depth';

/** 親の選択肢の 1 件。 */
export interface ParentOption {
  /** フォルダの ID。 */
  id: string;
  /** フォルダの名前。 */
  title: string;
  /** 最上位を 0 とする深さ。字下げに使う。 */
  depth: number;
  /** 選べないか。 */
  disabled: boolean;
  /** 選べない理由。選べるときは `null`。 */
  reason: ParentOptionReason | null;
  /** 今の親か。 */
  isCurrent: boolean;
}

/**
 * 公開範囲 `a` が `b` より厳しいか。
 *
 * @param a - 比べる公開範囲。
 * @param b - 比べられる公開範囲。
 * @returns `a` のほうが厳しければ `true`。同じ場合は `false`。
 */
function isStricter(a: FolderVisibility, b: FolderVisibility): boolean {
  return a !== b && mostRestrictiveVisibility(a, b) === a;
}

/**
 * 親の ID ごとに、子を名前の順に並べた表を作る。
 *
 * @param folders - フォルダの一覧。
 * @returns 親の ID (最上位は `null`) から、名前の順の子への表。
 */
function groupByParent(
  folders: readonly FolderListItem[],
): Map<string | null, FolderListItem[]> {
  const grouped = new Map<string | null, FolderListItem[]>();
  for (const folder of folders) {
    const siblings = grouped.get(folder.parentId) ?? [];
    siblings.push(folder);
    grouped.set(folder.parentId, siblings);
  }
  for (const siblings of grouped.values()) {
    siblings.sort(
      (a, b) =>
        a.title.localeCompare(b.title, 'ja') || a.id.localeCompare(b.id),
    );
  }
  return grouped;
}

/**
 * 親の選択肢を、階層の順 (親の次に子。同じ親の下は名前の順) に作る。
 *
 * 移動 (`movingId` を指定) では、自分と子孫を選べなくし、移した部分木の下端が深さの上限を超える移動先も選べなくする。
 * 作成 (`movingId` を省く) では、新しい子の深さが上限に達する親を選べなくする。
 *
 * @param folders - 自分のフォルダの一覧。
 * @param options - `movingId` は移動するフォルダの ID、`currentParentId` は今の親の ID。
 * @returns 階層の順に並べた選択肢。
 */
export function buildParentOptions(
  folders: readonly FolderListItem[],
  options: { movingId?: string; currentParentId?: string | null },
): ParentOption[] {
  const { movingId, currentParentId } = options;
  const grouped = groupByParent(folders);

  /** 移動する部分木に含まれる ID (自分を含む)。 */
  const subtreeIds = new Set<string>();
  /** 移動する部分木の高さ (自分だけなら 0)。 */
  let subtreeHeight = 0;
  if (movingId !== undefined) {
    const moving = folders.find((folder) => folder.id === movingId);
    const pending: Array<{ id: string; level: number }> = [
      { id: movingId, level: 0 },
    ];
    while (pending.length > 0) {
      const { id, level } = pending.pop() as { id: string; level: number };
      if (subtreeIds.has(id)) continue;
      subtreeIds.add(id);
      subtreeHeight = Math.max(subtreeHeight, level);
      for (const child of grouped.get(id) ?? []) {
        pending.push({ id: child.id, level: level + 1 });
      }
    }
    if (!moving) subtreeIds.clear();
  }

  const result: ParentOption[] = [];
  const visit = (parentId: string | null) => {
    for (const folder of grouped.get(parentId) ?? []) {
      let reason: ParentOptionReason | null = null;
      if (folder.id === movingId) {
        reason = 'self';
      } else if (subtreeIds.has(folder.id)) {
        reason = 'descendant';
      } else if (folder.depth + 1 + subtreeHeight >= MAX_FOLDER_DEPTH) {
        reason = 'depth';
      }
      result.push({
        id: folder.id,
        title: folder.title,
        depth: folder.depth,
        disabled: reason !== null,
        reason,
        isCurrent:
          currentParentId !== undefined && folder.id === currentParentId,
      });
      visit(folder.id);
    }
  };
  visit(null);
  return result;
}

/**
 * 親の選択肢を選べない理由の文言を返す。
 *
 * @param reason - 選べない理由。
 * @returns 選択肢の横に添える文言。
 */
export function describeParentOptionReason(reason: ParentOptionReason): string {
  switch (reason) {
    case 'self':
      return '自分自身は選べません';
    case 'descendant':
      return '自分の下の階層へは移動できません';
    case 'depth':
      return `深さの上限 (${MAX_FOLDER_DEPTH} 段) を超えます`;
  }
}

/**
 * フォルダの、閲覧に要るパスコードの境界を求める。自分を含めて最も近い、保護のフォルダの ID。
 *
 * 自分の一覧には境界が無いため、親をたどって求める (API の配置の計算と同じ規則)。
 *
 * @param byId - ID からフォルダへの表。
 * @param folderId - 調べるフォルダの ID。
 * @returns 境界のフォルダの ID。保護のフォルダの下になければ `null`。
 */
function findAccessRootId(
  byId: ReadonlyMap<string, FolderListItem>,
  folderId: string,
): string | null {
  const visited = new Set<string>();
  let currentId: string | null = folderId;
  while (currentId !== null && !visited.has(currentId)) {
    visited.add(currentId);
    const current = byId.get(currentId);
    if (!current) return null;
    if (current.visibility === 'protected') return current.id;
    currentId = current.parentId;
  }
  return null;
}

/** 移動の見込み。 */
export type MovePlan =
  | { ok: true; kind: 'same' }
  | {
      ok: true;
      kind: 'changed';
      /** 実効の公開範囲が緩むフォルダの数。 */
      loosened: number;
      /** 実効の公開範囲が厳しくなるフォルダの数。 */
      tightened: number;
      /** 閲覧に要るパスコードが、別の保護のフォルダへ付け替わるフォルダの数。 */
      boundaryChanged: number;
    }
  | { ok: false; reason: 'cycle' | 'depth' | 'missing' };

/**
 * 親の配置を、根から親までをたどって計算する。
 *
 * @param byId - ID からフォルダへの表。
 * @param parentId - 親の ID。
 * @returns 親の配置。たどれない場合は `'missing'`、深さの上限を超える場合は `'depth'`。
 */
function placeParent(
  byId: ReadonlyMap<string, FolderListItem>,
  parentId: string,
): (FolderPlacement & { id: string }) | 'missing' | 'depth' {
  const chain: FolderListItem[] = [];
  const visited = new Set<string>();
  let currentId: string | null = parentId;
  while (currentId !== null) {
    const current = byId.get(currentId);
    if (!current || visited.has(currentId)) return 'missing';
    visited.add(currentId);
    chain.unshift(current);
    currentId = current.parentId;
  }
  let placement: FolderPlacement | null = null;
  for (const folder of chain) {
    const computed = computeFolderPlacement({
      id: folder.id,
      visibility: folder.visibility,
      parent: placement,
    });
    if (!computed.ok) return 'depth';
    placement = computed.placement;
  }
  return { ...(placement as FolderPlacement), id: parentId };
}

/**
 * フォルダを別の親の下へ移したときの見込みを、書き込みの前に求める。
 *
 * 今の親と同じ場所なら `same`。それ以外は、実効の公開範囲が緩むフォルダの数と、厳しくなるフォルダの数を返す。
 * 緩む移動だけが、API で確認を要する。
 *
 * @param folders - 自分のフォルダの一覧。
 * @param folderId - 移すフォルダの ID。
 * @param newParentId - 新しい親の ID。最上位へ移す場合は `null`。
 * @returns 移動の見込み。
 */
export function planMove(
  folders: readonly FolderListItem[],
  folderId: string,
  newParentId: string | null,
): MovePlan {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const moving = byId.get(folderId);
  if (!moving) return { ok: false, reason: 'missing' };
  if (newParentId !== null && !byId.has(newParentId)) {
    return { ok: false, reason: 'missing' };
  }
  if (moving.parentId === newParentId) return { ok: true, kind: 'same' };

  let newParent: (FolderPlacement & { id: string }) | null = null;
  if (newParentId !== null) {
    const placed = placeParent(byId, newParentId);
    if (placed === 'missing' || placed === 'depth') {
      return { ok: false, reason: placed };
    }
    newParent = placed;
  }

  const planned = planSubtreePlacement({
    rootId: folderId,
    newParent,
    folders: folders.map((folder) => ({
      id: folder.id,
      parentId: folder.parentId,
      visibility: folder.visibility,
    })),
  });
  if (!planned.ok) {
    return {
      ok: false,
      reason: planned.reason === 'missing_root' ? 'missing' : planned.reason,
    };
  }

  const loosened = findLoosenedFolders(folders, planned.placements).length;
  const boundaryChanged = findBoundaryChangedFolders(
    folders.map((folder) => ({
      id: folder.id,
      accessRootId: findAccessRootId(byId, folder.id),
    })),
    planned.placements,
  ).length;
  const tightened = planned.placements.filter((placement) => {
    const before = byId.get(placement.id)?.effectiveVisibility;
    return (
      before !== undefined && isStricter(placement.effectiveVisibility, before)
    );
  }).length;
  return { ok: true, kind: 'changed', loosened, tightened, boundaryChanged };
}

/** 移動の見込みの、画面に出す説明。 */
export interface MovePlanDescription {
  /** 説明の種類。`error` は移動できない、`warning` は確認が要る、`info` は参考、`same` は今と同じ場所。 */
  tone: 'same' | 'info' | 'warning' | 'error';
  /** 説明の文。 */
  message: string;
  /** 移動の実行に、影響の確認 (チェック) が要るか。 */
  requiresConfirm: boolean;
  /** 移動を実行できるか。 */
  canMove: boolean;
}

/**
 * 移動の見込みを、画面に出す説明にする。
 *
 * 公開範囲が緩むときは、より多くの人に見えるようになるため、影響の確認を要する。
 * 厳しくなるときは、参考として件数を知らせる。
 *
 * @param plan - `planMove` の結果。
 * @returns 説明と、実行の可否。
 */
export function describeMovePlan(plan: MovePlan): MovePlanDescription {
  if (!plan.ok) {
    const message = {
      cycle: '自分自身と、自分の下の階層へは移動できません。',
      depth: `移動すると、深さの上限 (${MAX_FOLDER_DEPTH} 段) を超えます。`,
      missing: '移動するフォルダか、移動先のフォルダが見つかりません。',
    }[plan.reason];
    return { tone: 'error', message, requiresConfirm: false, canMove: false };
  }
  if (plan.kind === 'same') {
    return {
      tone: 'same',
      message: '今と同じ場所です。移動先を変えてください。',
      requiresConfirm: false,
      canMove: false,
    };
  }
  const boundaryMessage = `移動すると、${plan.boundaryChanged} 件のフォルダで、閲覧に要るパスコードが、今の親のものから移動先のもの(別のパスコード)に変わります。今のパスコードで見られる人は見られなくなり、移動先のパスコードを知る人が見られるようになります。`;
  if (plan.loosened > 0) {
    return {
      tone: 'warning',
      message: `移動すると、${plan.loosened} 件のフォルダの公開範囲が、今より緩くなります。今まで親の公開範囲で制限されていた中身が、より多くの人に見えるようになります。${plan.boundaryChanged > 0 ? boundaryMessage : ''}`,
      requiresConfirm: true,
      canMove: true,
    };
  }
  if (plan.boundaryChanged > 0) {
    return {
      tone: 'warning',
      message: boundaryMessage,
      requiresConfirm: true,
      canMove: true,
    };
  }
  return {
    tone: 'info',
    message:
      plan.tightened > 0
        ? `移動すると、${plan.tightened} 件のフォルダの公開範囲が、今より厳しくなります。`
        : '移動しても、公開範囲は変わりません。',
    requiresConfirm: false,
    canMove: true,
  };
}

/** 実効の公開範囲の説明。 */
export interface EffectiveVisibilityDescription {
  /** 実効の公開範囲。 */
  effective: FolderVisibility;
  /** 実効の公開範囲の表示名。 */
  label: string;
  /** 親が厳しいために緩くならないときの補足。無ければ `null`。 */
  note: string | null;
}

/**
 * 実効の公開範囲と、親の影響の補足を作る。
 *
 * 実効の公開範囲は、親の実効の公開範囲と自分の公開範囲のうち、厳しいほうである。
 *
 * @param own - 自分に設定した公開範囲。
 * @param parent - 親の名前と実効の公開範囲。最上位は `null`。
 * @returns 実効の公開範囲と、補足。
 */
export function describeEffectiveVisibility(
  own: FolderVisibility,
  parent: { title: string; effectiveVisibility: FolderVisibility } | null,
): EffectiveVisibilityDescription {
  const effective = parent
    ? mostRestrictiveVisibility(parent.effectiveVisibility, own)
    : own;
  const restrictedByParent =
    parent !== null && isStricter(parent.effectiveVisibility, own);
  return {
    effective,
    label: FOLDER_VISIBILITY_LABELS[effective],
    note:
      restrictedByParent && parent
        ? `親「${parent.title}」の公開範囲が${FOLDER_VISIBILITY_LABELS[parent.effectiveVisibility]}のため、これより緩くはなりません。`
        : null,
  };
}

/**
 * ログイン中のユーザーが、フォルダの所有者か。
 *
 * ユーザー ID と認証プロバイダの両方が一致したときだけ、所有者とみなす。
 *
 * @param user - ログイン中のユーザー。未ログインは `null`。
 * @param owner - フォルダの所有者。匿名で作られたフォルダは、両方 `null`。
 * @returns 所有者であれば `true`。
 */
export function isFolderOwner(
  user: { provider: string; providerUserId: string } | null,
  owner: { ownerUserId: string | null; ownerProvider: string | null },
): boolean {
  if (user === null) return false;
  if (owner.ownerUserId === null || owner.ownerProvider === null) return false;
  return (
    user.providerUserId === owner.ownerUserId &&
    user.provider === owner.ownerProvider
  );
}
