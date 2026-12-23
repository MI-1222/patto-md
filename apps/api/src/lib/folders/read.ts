/**
 * フォルダ、別名の D1 からの参照。
 *
 * 行の取得、一覧、祖先と子の列挙、文書の件数の集計、API の応答の形への変換を置く。
 *
 * @module
 */

import {
  type FolderAliasRecord,
  type FolderRecord,
  type FolderResponse,
  type OwnerProvider,
  type FolderPlacement,
  getFolderAncestorIds,
} from '@patto-md/shared';

/** フォルダの所有者。 */
export interface FolderOwner {
  /** プロバイダ側の利用者 ID。 */
  ownerUserId: string;
  /** プロバイダ。 */
  ownerProvider: OwnerProvider;
}

/**
 * フォルダの行から、階層上の位置と継承の結果を取り出す。
 *
 * @param folder - フォルダの行。
 * @returns 配置。
 */
export function toFolderPlacement(folder: FolderRecord): FolderPlacement {
  return {
    path: folder.path,
    depth: folder.depth,
    effectiveVisibility: folder.effective_visibility,
    accessRootId: folder.access_root_id,
  };
}

/** slug から引いたフォルダ。 */
export interface FolderLookup {
  /** フォルダ。 */
  folder: FolderRecord;
  /** 指定した slug が、別名か。 */
  isAlias: boolean;
}

/**
 * slug または別名から、フォルダを 1 回の問い合わせで引く。
 *
 * @param db - D1 データベース。
 * @param slug - 正規化済みの slug または別名。
 * @returns フォルダ。存在しない場合は `null`。
 */
export async function findFolderBySlug(
  db: D1Database,
  slug: string,
): Promise<FolderLookup | null> {
  const row = await db
    .prepare(
      `SELECT f.*, (f.slug <> ?1) AS is_alias
      FROM folders f
      WHERE f.slug = ?1
        OR f.id = (SELECT folder_id FROM folder_aliases WHERE alias_slug = ?1)
      LIMIT 1`,
    )
    .bind(slug)
    .first<FolderRecord & { is_alias: number }>();

  if (!row) {
    return null;
  }
  const { is_alias: isAlias, ...folder } = row;
  return { folder, isAlias: isAlias === 1 };
}

/**
 * ID からフォルダを引く。
 *
 * @param db - D1 データベース。
 * @param id - フォルダの ID。
 * @returns フォルダ。存在しない場合は `null`。
 */
export async function findFolderById(
  db: D1Database,
  id: string,
): Promise<FolderRecord | null> {
  return db
    .prepare('SELECT * FROM folders WHERE id = ? LIMIT 1')
    .bind(id)
    .first<FolderRecord>();
}

/**
 * フォルダが保護の継承を受ける場合に、パスコードを照合する境界のフォルダを返す。
 *
 * 境界は、自分を含めて最も近い保護のフォルダである。自分が保護なら自分を返す。
 * 保護を継承しないフォルダ (実効の公開範囲が保護でない) では `null`。
 *
 * @param db - D1 データベース。
 * @param folder - 対象のフォルダ。
 * @returns 境界のフォルダ。無ければ `null`。
 */
export async function resolveAccessRoot(
  db: D1Database,
  folder: FolderRecord,
): Promise<FolderRecord | null> {
  if (!folder.access_root_id) {
    return null;
  }
  if (folder.access_root_id === folder.id) {
    return folder;
  }
  return findFolderById(db, folder.access_root_id);
}

/**
 * フォルダの別名の slug を、作成の古い順に返す。
 *
 * @param db - D1 データベース。
 * @param folderId - フォルダの ID。
 * @returns 別名の slug の一覧。
 */
export async function listFolderAliases(
  db: D1Database,
  folderId: string,
): Promise<string[]> {
  const { results } = await db
    .prepare(
      'SELECT alias_slug FROM folder_aliases WHERE folder_id = ? ORDER BY created_at ASC, alias_slug ASC',
    )
    .bind(folderId)
    .all<Pick<FolderAliasRecord, 'alias_slug'>>();
  return results.map((row) => row.alias_slug);
}

/** フォルダ一覧の条件。 */
export interface ListFoldersOptions {
  /** 指定すると、この所有者のフォルダを公開範囲によらず返す。省くと、公開のフォルダだけを返す。 */
  owner?: FolderOwner;
  /** ページ番号 (1 始まり)。 */
  page: number;
  /** 1 ページあたりの最大件数。 */
  limit: number;
}

/** 一覧の 1 行。文書の件数を含む。 */
export interface FolderListRow extends FolderRecord {
  /** 公開中で期限内の文書の件数。所有者の一覧以外は、一覧に出る公開範囲が公開の文書だけを数える。 */
  document_count: number;
}

/**
 * フォルダの一覧を新着順に返す。
 *
 * @param db - D1 データベース。
 * @param options - 一覧の条件。
 * @param now - 文書の期限を判定する現在日時。
 * @returns 該当ページの行と、次のページの有無。総件数は数えない。
 */
export async function listFolders(
  db: D1Database,
  options: ListFoldersOptions,
  now: Date,
): Promise<{ rows: FolderListRow[]; hasNext: boolean }> {
  const where = options.owner
    ? 'f.owner_provider = ? AND f.owner_user_id = ?'
    : "f.effective_visibility = 'public'";
  const whereParams = options.owner
    ? [options.owner.ownerProvider, options.owner.ownerUserId]
    : [];

  const { results } = await db
    .prepare(
      `SELECT f.*, (
        SELECT COUNT(*) FROM documents d
        WHERE d.folder_id = f.id AND d.status = 'published'
          AND (d.expires_at IS NULL OR d.expires_at > ?)
          ${options.owner ? '' : "AND d.visibility = 'public'"}
      ) AS document_count
      FROM folders f
      WHERE ${where}
      ORDER BY f.created_at DESC, f.id DESC
      LIMIT ? OFFSET ?`,
    )
    .bind(
      now.toISOString(),
      ...whereParams,
      options.limit + 1,
      (options.page - 1) * options.limit,
    )
    .all<FolderListRow>();

  // 次のページの有無は、1 件多く読んで判定する。
  const hasNext = results.length > options.limit;
  return { rows: hasNext ? results.slice(0, options.limit) : results, hasNext };
}

/** 子フォルダの 1 行。文書の件数と、さらに下の子フォルダの数を含む。 */
export interface FolderChildRow extends FolderListRow {
  /** 直下の子フォルダの数。 */
  child_count: number;
}

/**
 * フォルダの祖先を、最上位から親の順に返す。自分は含めない。
 *
 * 経路に含まれる ID を使って 1 回の問い合わせで引くため、深さによらず読み取りは 1 回である。
 *
 * @param db - D1 データベース。
 * @param folder - 対象のフォルダ。
 * @returns 祖先のフォルダ。最上位のフォルダでは空。
 */
export async function listAncestorFolders(
  db: D1Database,
  folder: FolderRecord,
): Promise<FolderRecord[]> {
  const ancestorIds = getFolderAncestorIds(folder.path);
  if (ancestorIds.length === 0) {
    return [];
  }
  const { results } = await db
    .prepare(
      `SELECT * FROM folders
      WHERE id IN (SELECT value FROM json_each(?))
      ORDER BY depth ASC`,
    )
    .bind(JSON.stringify(ancestorIds))
    .all<FolderRecord>();
  return results;
}

/**
 * 子フォルダを閲覧者へ見せてよいかを判定する SQL の条件を返す。
 *
 * すべてを見せる閲覧者 (フォルダの所有者) には、すべてを見せる。それ以外には、実効の公開範囲が公開のフォルダと、
 * 親と同じパスコードの境界を持つ保護のフォルダ (パスコードを通した閲覧者だけ) を見せる。
 * 実効の公開範囲が限定公開の子と、親とは別のパスコードを持つ子は、存在を知らせない。
 *
 * @param child - 子の行を表す SQL の別名。
 * @param parentAccessRoot - 親の境界を表す SQL の式。
 * @param options - `showAll` はすべてを見せるか、`includeBoundary` は同じ境界の保護の子を見せるか。
 * @returns 条件の SQL。値は束縛しない。
 */
function visibleChildCondition(
  child: string,
  parentAccessRoot: string,
  options: { showAll: boolean; includeBoundary: boolean },
): string {
  if (options.showAll) {
    return '1 = 1';
  }
  if (!options.includeBoundary) {
    return `${child}.effective_visibility = 'public'`;
  }
  return `(${child}.effective_visibility = 'public'
        OR (${child}.effective_visibility = 'protected'
          AND ${parentAccessRoot} IS NOT NULL
          AND ${child}.access_root_id = ${parentAccessRoot}))`;
}

/**
 * フォルダ自身の文書の件数を返す。子孫のフォルダの文書は含めない。
 *
 * 一覧の各行の `document_count` と同じく、公開中で期限内の文書を数える。
 * 管理者でなければ、文書の一覧に出る公開範囲が公開の文書だけを数える (限定公開と保護の文書は数えない)。
 *
 * @param db - D1 データベース。
 * @param folderId - 対象のフォルダの ID。
 * @param now - 文書の期限を判定する現在日時。
 * @param options - `isAdmin` は、公開範囲によらず数える閲覧者 (所有者) か。
 * @returns 文書の件数。
 */
export async function countFolderDocuments(
  db: D1Database,
  folderId: string,
  now: Date,
  options: { isAdmin: boolean },
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS document_count FROM documents d
      WHERE d.folder_id = ? AND d.status = 'published'
        AND (d.expires_at IS NULL OR d.expires_at > ?)
        ${options.isAdmin ? '' : "AND d.visibility = 'public'"}`,
    )
    .bind(folderId, now.toISOString())
    .first<{ document_count: number }>();
  return Number(row?.document_count ?? 0);
}

/**
 * フォルダの直下の子フォルダを、名前の順に返す。
 *
 * 管理者以外には、見せてよい子だけを返し、孫の数も見せてよいものだけを数える。
 * 見せてよい子は、実効の公開範囲が公開のフォルダと、親と同じパスコードの境界を持つ保護のフォルダである。
 *
 * @param db - D1 データベース。
 * @param parent - 親のフォルダ。
 * @param now - 文書の期限を判定する現在日時。
 * @param options - `isAdmin` は、すべてを見せる閲覧者 (所有者) か。`includeBoundary` は、パスコードを通した閲覧者に、
 *   同じ境界の保護の子を見せるか。
 * @returns 子フォルダの行。文書の件数 (管理者以外は公開の文書だけ) と、見せてよい子フォルダの数を含む。
 */
export async function listChildFolders(
  db: D1Database,
  parent: FolderRecord,
  now: Date,
  options: { isAdmin: boolean; includeBoundary: boolean },
): Promise<FolderChildRow[]> {
  const visibility = {
    showAll: options.isAdmin,
    includeBoundary: options.includeBoundary,
  };
  const { results } = await db
    .prepare(
      `SELECT f.*, (
        SELECT COUNT(*) FROM documents d
        WHERE d.folder_id = f.id AND d.status = 'published'
          AND (d.expires_at IS NULL OR d.expires_at > ?1)
          ${options.isAdmin ? '' : "AND d.visibility = 'public'"}
      ) AS document_count,
      (SELECT COUNT(*) FROM folders g WHERE g.parent_id = f.id
        AND ${visibleChildCondition('g', 'f.access_root_id', visibility)}) AS child_count
      FROM folders f
      WHERE f.parent_id = ?2
        AND ${visibleChildCondition('f', '?3', visibility)}
      ORDER BY f.title ASC, f.id ASC`,
    )
    // 境界を参照しない条件では、参照しない番号の値は束縛しない。
    .bind(
      ...(options.isAdmin || !options.includeBoundary
        ? [now.toISOString(), parent.id]
        : [now.toISOString(), parent.id, parent.access_root_id]),
    )
    .all<FolderChildRow>();
  return results;
}

/**
 * フォルダの行を、API の詳細の応答の形へ変換する。パスコードと管理用トークンのハッシュは含めない。
 *
 * @param folder - フォルダの行。
 * @param aliases - 別名の slug の一覧。
 * @returns 詳細の応答。
 */
export function toFolderResponse(
  folder: FolderRecord,
  aliases: string[],
): FolderResponse {
  return {
    id: folder.id,
    slug: folder.slug,
    title: folder.title,
    description: folder.description,
    parentId: folder.parent_id,
    depth: folder.depth,
    visibility: folder.visibility,
    effectiveVisibility: folder.effective_visibility,
    isProtected: folder.effective_visibility === 'protected',
    acceptSubmissions: folder.accept_submissions === 1,
    tagLimit: folder.tag_limit,
    ownerUserId: folder.owner_user_id,
    ownerProvider: folder.owner_provider,
    aliases,
    createdAt: folder.created_at,
    updatedAt: folder.updated_at,
  };
}
