import type { FolderListItem } from '@patto-md/shared';

/** 自分のフォルダのツリーの 1 行。 */
export interface OwnedFolderRow {
  /** フォルダの ID。 */
  id: string;
  /** 正規の slug。 */
  slug: string;
  /** フォルダの名前。 */
  title: string;
  /** 最上位を 0 とする、表示上の深さ。 */
  depth: number;
  /** フォルダ自身の文書の件数 (子孫は含めない)。 */
  documentCount: number;
  /** 子フォルダを持つか。 */
  hasChildren: boolean;
  /** 開いていて、子を出しているか。 */
  expanded: boolean;
}

/**
 * フォルダを、親の ID ごとにまとめる。同じ親の下は名前の順に並べる。
 * 親が一覧に無いフォルダは、最上位 (`null`) の下に入れる。
 *
 * @param folders - 自分のフォルダの一覧。
 * @returns 親の ID (最上位は `null`) から、子の並びへの対応。
 */
function groupChildren(
  folders: readonly FolderListItem[],
): Map<string | null, FolderListItem[]> {
  const ids = new Set(folders.map((folder) => folder.id));
  const grouped = new Map<string | null, FolderListItem[]>();
  for (const folder of folders) {
    const parentId =
      folder.parentId !== null && ids.has(folder.parentId)
        ? folder.parentId
        : null;
    const siblings = grouped.get(parentId) ?? [];
    siblings.push(folder);
    grouped.set(parentId, siblings);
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
 * 自分のフォルダの一覧 (1 回の取得) から、いま見せる行を作る。
 *
 * 開いたフォルダの子だけを、親の直後に並べる。開閉に通信は要らない。
 *
 * @param folders - 自分のフォルダの一覧。
 * @param expandedIds - 開いているフォルダの ID。
 * @returns 上から下の順に並べた行。
 */
export function buildOwnedFolderRows(
  folders: readonly FolderListItem[],
  expandedIds: ReadonlySet<string>,
): OwnedFolderRow[] {
  const grouped = groupChildren(folders);
  const rows: OwnedFolderRow[] = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const folder of grouped.get(parentId) ?? []) {
      const hasChildren = (grouped.get(folder.id)?.length ?? 0) > 0;
      const expanded = hasChildren && expandedIds.has(folder.id);
      rows.push({
        id: folder.id,
        slug: folder.slug,
        title: folder.title,
        depth,
        documentCount: folder.documentCount,
        hasChildren,
        expanded,
      });
      if (expanded) visit(folder.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

/**
 * slug のフォルダの祖先の ID を、最上位から親の順に返す。
 *
 * URL から選んだフォルダを開いたときに、その祖先を開いて見えるようにするために使う。
 *
 * @param folders - 自分のフォルダの一覧。
 * @param slug - 調べるフォルダの slug。
 * @returns 祖先の ID。最上位のフォルダや、一覧に無い slug では空。
 */
export function findAncestorIds(
  folders: readonly FolderListItem[],
  slug: string,
): string[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const target = folders.find((folder) => folder.slug === slug);
  if (!target) return [];
  const ancestors: string[] = [];
  const visited = new Set<string>([target.id]);
  let current = target.parentId;
  while (current !== null && !visited.has(current)) {
    const parent = byId.get(current);
    if (!parent) break;
    ancestors.unshift(parent.id);
    visited.add(parent.id);
    current = parent.parentId;
  }
  return ancestors;
}
