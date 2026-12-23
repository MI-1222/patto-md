/**
 * フォルダ、別名の D1 への書き込み。
 *
 * slug と別名は 1 つの名前空間を共有する。重複は、D1 の一意制約とトリガーが拒否する。
 * 件数の上限は、確認と書き込みの間に他の要求が割り込まないよう、書き込みの SQL の条件に含める。
 *
 * @module
 */

import {
  type FolderRecord,
  type FolderVisibility,
  type OwnerProvider,
  computeFolderPlacement,
  findBoundaryChangedFolders,
  findLoosenedFolders,
  type FolderPlacement,
  generateCapabilityToken,
  generateRandomFolderSlug,
  getSubtreePathRange,
  hashToken,
  MAX_FOLDER_ALIASES,
  MAX_FOLDER_DEPTH,
  MAX_FOLDERS_PER_OWNER,
  planSubtreePlacement,
} from '@patto-md/shared';
import { hashPasscode } from '../auth/passcode.ts';
import { isForeignKeyError, isSlugConflictError } from '../d1-errors.ts';
import {
  FolderAliasLimitError,
  FolderConfirmRequiredError,
  FolderCycleError,
  FolderDepthError,
  FolderHasChildrenError,
  FolderLimitError,
  FolderNotEmptyError,
  FolderNotFoundError,
  FolderParentInvalidError,
  FolderPasscodeRequiredError,
  FolderSlugTakenError,
  FolderStaleError,
  FolderTagLimitError,
  isFolderTagLimitError,
} from './errors.ts';
import { type FolderOwner, findFolderById, toFolderPlacement } from './read.ts';
import {
  prepareSubtreeRecompute,
  stricterVisibilitySql,
  visibilityLiteral,
} from './visibility-sql.ts';

/** ランダムな slug が衝突する場合の、最大の試行回数 (初回を含む)。 */
export const MAX_FOLDER_SLUG_RETRIES = 5;

/**
 * 新しいフォルダの配置 (経路、深さ、継承の結果) を計算する。
 *
 * @param id - フォルダの ID。
 * @param visibility - 自分に設定した公開範囲。
 * @param parent - 親のフォルダ。最上位は `null`。
 * @returns 配置。
 * @throws {FolderDepthError} 階層の深さの上限を超える場合。
 */
function placeFolder(
  id: string,
  visibility: FolderVisibility,
  parent: FolderRecord | null,
): FolderPlacement {
  const computed = computeFolderPlacement({
    id,
    visibility,
    parent: parent ? toFolderPlacement(parent) : null,
  });
  if (!computed.ok) {
    throw new FolderDepthError();
  }
  return computed.placement;
}

/** フォルダ作成の入力。 */
export interface CreateFolderInput {
  /** フォルダの名前。 */
  title: string;
  /** フォルダの説明。 */
  description?: string | null;
  /** カスタム URL の slug (検証と正規化の済んだ値)。省くとランダムに発行する。 */
  slug?: string;
  /** 公開範囲。 */
  visibility: FolderVisibility;
  /** 保護の公開範囲で使う平文パスコード。 */
  passcode?: string;
  /** 他のユーザーからの投稿を受け付けるか。 */
  acceptSubmissions: boolean;
  /** 所有者 (匿名で作る場合は省く)。親を指定する場合は、親の所有者を使うため、指定しない。 */
  owner?: FolderOwner | null;
  /**
   * 親のフォルダ (最上位のフォルダは省く)。呼び出し側が、親を管理する権限を確かめてから渡す。
   * 所有者は親の所有者になり、匿名のフォルダは親にできない。
   */
  parent?: FolderRecord;
}

/** フォルダ作成の結果。 */
export interface CreateFolderResult {
  /** 作成したフォルダ。 */
  folder: FolderRecord;
  /** 管理用 (`edit`) トークン (平文)。この結果でだけ得られる。 */
  editToken: string;
}

/**
 * 作成の条件に合わなかった理由を調べて、失敗させる。
 *
 * 件数の上限と、親の状態 (削除、変更) のどちらも、書き込みの SQL の条件に含めている。
 * 条件に合わなかった場合に、原因を区別するために読み直す。
 *
 * @param db - D1 データベース。
 * @param owner - 所有者。
 * @param parent - 作成時に読んでいた親。最上位は `null`。
 * @throws {FolderLimitError} 所有者のフォルダ数が上限に達している場合。
 * @throws {FolderNotFoundError} 親が削除されている場合。
 * @throws {FolderStaleError} 親が、読んだ後に別の要求で変更された場合。
 */
async function throwFolderCreateRefusedError(
  db: D1Database,
  owner: FolderOwner | null,
  parent: FolderRecord | null,
): Promise<never> {
  if (owner) {
    const row = await db
      .prepare(
        'SELECT COUNT(*) AS total FROM folders WHERE owner_provider = ? AND owner_user_id = ?',
      )
      .bind(owner.ownerProvider, owner.ownerUserId)
      .first<{ total: number }>();
    if ((row?.total ?? 0) >= MAX_FOLDERS_PER_OWNER) {
      throw new FolderLimitError();
    }
  } else if (!parent) {
    throw new FolderLimitError();
  }
  if (parent) {
    await throwFolderChangedError(db, parent.id);
  }
  throw new FolderLimitError();
}

/**
 * フォルダを D1 へ作成する。
 *
 * `slug` を省くと、ランダムな slug を発行し、重複した場合は引き直して、初回を含めて `MAX_FOLDER_SLUG_RETRIES` 回まで試す。
 * `slug` を指定した場合は、重複したときに引き直さずに失敗する。
 * 所有者のフォルダ数の上限は、書き込みの SQL の条件で確かめる。
 *
 * @param db - D1 データベース。
 * @param input - 作成の入力。
 * @returns 作成したフォルダと、管理用トークン。
 * @throws {FolderSlugTakenError} 指定した slug が使われている場合と、ランダムな slug の発行を引き直しても重複した場合。
 * @throws {FolderLimitError} 所有者のフォルダ数が上限に達している場合。
 * @throws {FolderPasscodeRequiredError} 保護の公開範囲で、パスコードが無い場合。
 * @throws {FolderDepthError} 階層の深さの上限を超える場合。
 * @throws {FolderParentInvalidError} 親が、所有者のいないフォルダの場合。
 * @throws {FolderNotFoundError} 作成の間に、親が削除された場合。
 * @throws {FolderStaleError} 作成の間に、別の要求が親を変更した場合。
 */
export async function createFolder(
  db: D1Database,
  input: CreateFolderInput,
): Promise<CreateFolderResult> {
  if (input.visibility === 'protected' && !input.passcode) {
    throw new FolderPasscodeRequiredError();
  }

  const editToken = generateCapabilityToken('edit');
  const [editTokenHash, passcodeHash] = await Promise.all([
    hashToken(editToken),
    input.visibility === 'protected' && input.passcode
      ? hashPasscode(input.passcode)
      : Promise.resolve(null),
  ]);

  const now = new Date().toISOString();
  const parent = input.parent ?? null;
  if (parent && (!parent.owner_user_id || !parent.owner_provider)) {
    throw new FolderParentInvalidError();
  }
  const owner: FolderOwner | null = parent
    ? {
        ownerUserId: parent.owner_user_id as string,
        ownerProvider: parent.owner_provider as OwnerProvider,
      }
    : (input.owner ?? null);
  const attempts = input.slug ? 1 : MAX_FOLDER_SLUG_RETRIES;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const slug = input.slug ?? generateRandomFolderSlug();
    const id = crypto.randomUUID();
    const placement = placeFolder(id, input.visibility, parent);

    try {
      const result = await db
        .prepare(
          `INSERT INTO folders (
            id, slug, title, description, owner_user_id, owner_provider,
            parent_id, path, depth, visibility, effective_visibility, access_root_id,
            passcode_hash, accept_submissions, edit_token_hash, created_at, updated_at
          ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE (? IS NULL OR (
            SELECT COUNT(*) FROM folders WHERE owner_provider = ? AND owner_user_id = ?
          ) < ?)
          AND (? IS NULL OR EXISTS (
            SELECT 1 FROM folders p
            WHERE p.id = ? AND p.path = ? AND p.effective_visibility = ?
              AND p.access_root_id IS ? AND p.owner_user_id = ? AND p.owner_provider = ?
          ))`,
        )
        .bind(
          id,
          slug,
          input.title,
          input.description ?? null,
          owner?.ownerUserId ?? null,
          owner?.ownerProvider ?? null,
          parent?.id ?? null,
          placement.path,
          placement.depth,
          input.visibility,
          placement.effectiveVisibility,
          placement.accessRootId,
          passcodeHash,
          input.acceptSubmissions ? 1 : 0,
          editTokenHash,
          now,
          now,
          owner?.ownerUserId ?? null,
          owner?.ownerProvider ?? null,
          owner?.ownerUserId ?? null,
          MAX_FOLDERS_PER_OWNER,
          parent?.id ?? null,
          parent?.id ?? null,
          parent?.path ?? null,
          parent?.effective_visibility ?? null,
          parent?.access_root_id ?? null,
          parent?.owner_user_id ?? null,
          parent?.owner_provider ?? null,
        )
        .run();

      if (result.meta.changes === 0) {
        await throwFolderCreateRefusedError(db, owner, parent);
      }

      return {
        editToken,
        folder: {
          id,
          slug,
          title: input.title,
          description: input.description ?? null,
          owner_user_id: owner?.ownerUserId ?? null,
          owner_provider: owner?.ownerProvider ?? null,
          parent_id: parent?.id ?? null,
          path: placement.path,
          depth: placement.depth,
          visibility: input.visibility,
          effective_visibility: placement.effectiveVisibility,
          access_root_id: placement.accessRootId,
          passcode_hash: passcodeHash,
          tag_limit: null,
          accept_submissions: input.acceptSubmissions ? 1 : 0,
          edit_token_hash: editTokenHash,
          created_at: now,
          updated_at: now,
        },
      };
    } catch (error) {
      if (!isSlugConflictError(error)) {
        throw error;
      }
      if (input.slug) {
        throw new FolderSlugTakenError();
      }
    }
  }

  throw new FolderSlugTakenError('フォルダの URL の発行に失敗しました。');
}

/** フォルダ更新の入力。指定した項目だけを更新する。 */
export interface UpdateFolderInput {
  /** フォルダの名前。 */
  title?: string;
  /** フォルダの説明 (`null` で消す)。 */
  description?: string | null;
  /** 新しい正規の slug。古い slug は別名として残す。 */
  slug?: string;
  /** 公開範囲。 */
  visibility?: FolderVisibility;
  /** 平文パスコード。 */
  passcode?: string;
  /** 他のユーザーからの投稿を受け付けるか。 */
  acceptSubmissions?: boolean;
  /** 部分木の文書で使えるタグの種類の上限 (`null` で既定に戻す)。既定の上限を超える値は、DB が拒否する。 */
  tagLimit?: number | null;
}

/**
 * フォルダの文書から、指定したタグを外す。
 *
 * 他の利用者が投稿した文書のタグも外す。タグを外した文書の更新日時を更新し、外す前に取得した内容からの、
 * 更新 (更新日時を条件にする更新) が、外したタグを黙って戻さないようにする。削除済みの文書は対象にしない。
 * 部分木を対象にする場合は、フォルダの経路の範囲検索で子孫のフォルダの文書を含める。
 * 読み取りの後にフォルダが移動した場合、古い経路の範囲には他のフォルダが無いため、何も外さない。
 *
 * @param db - D1 データベース。
 * @param folder - 対象のフォルダ。
 * @param tag - 外すタグ (正規化済み)。
 * @param includeDescendants - 子孫のフォルダの文書も対象にするか。
 * @returns タグを外した文書の件数。
 */
export async function removeTagFromFolderDocuments(
  db: D1Database,
  folder: FolderRecord,
  tag: string,
  includeDescendants: boolean,
): Promise<number> {
  const range = getSubtreePathRange(folder.path);
  const folderCondition = includeDescendants
    ? 'f.path >= ? AND f.path < ?'
    : 'f.id = ? AND f.path = ?';
  const folderParams = includeDescendants
    ? [range.lower, range.upper]
    : [folder.id, folder.path];
  const targetsSql = `SELECT d.id
        FROM folders f CROSS JOIN documents d
        WHERE ${folderCondition}
          AND d.folder_id = f.id AND d.status != 'deleted'`;
  // 更新日時の更新は、タグの行を消す前に行う。同じ batch で、どちらも成功するか、どちらも失敗する。
  const [, result] = await db.batch([
    db
      .prepare(
        `UPDATE documents SET updated_at = ?
        WHERE id IN (${targetsSql})
          AND EXISTS (
            SELECT 1 FROM document_tags t WHERE t.document_id = documents.id AND t.tag = ?
          )`,
      )
      .bind(new Date().toISOString(), ...folderParams, tag),
    db
      .prepare(
        `DELETE FROM document_tags
        WHERE tag = ? AND document_id IN (${targetsSql})`,
      )
      .bind(tag, ...folderParams),
  ]);
  return result.meta.changes;
}

/**
 * 更新の条件に合わなかったフォルダについて、削除されたか、別の要求が変更したかを区別して失敗させる。
 *
 * @param db - D1 データベース。
 * @param folderId - フォルダの ID。
 * @throws {FolderNotFoundError} フォルダが削除されている場合。
 * @throws {FolderStaleError} フォルダが残っていて、別の要求が変更した場合。
 */
async function throwFolderChangedError(
  db: D1Database,
  folderId: string,
): Promise<never> {
  if (!(await findFolderById(db, folderId))) {
    throw new FolderNotFoundError();
  }
  throw new FolderStaleError();
}

/**
 * 更新後の `updated_at` を返す。
 *
 * 更新の競合の検出に `updated_at` を使うため、直前の値と同じ時刻にならないよう、
 * 現在の時刻が直前の値以前なら直前の値の 1 ミリ秒後にする。
 *
 * @param previous - 更新前の `updated_at` (ISO 8601)。
 * @returns 更新後の `updated_at` (ISO 8601)。
 */
function nextUpdatedAt(previous: string): string {
  const now = new Date();
  const previousTime = Date.parse(previous);
  return Number.isFinite(previousTime) && now.getTime() <= previousTime
    ? new Date(previousTime + 1).toISOString()
    : now.toISOString();
}

/**
 * フォルダを更新し、更新後の行を返す。
 *
 * 公開範囲を保護以外へ変えると、パスコードのハッシュを消す。保護にする場合は、パスコードの指定か、
 * 設定済みのパスコードが要る。保護以外の公開範囲のまま、パスコードだけを指定することはできない。
 * slug を変える場合は、古い slug を別名として残す。新しい slug が自分の別名ならその別名を消し、
 * 別名の数が上限に達している場合は何も変更しない。
 * 更新は、読み取った時点の `updated_at` と `path` を条件に含める。読み取りの後に別の要求が変更していた場合や、
 * 祖先の移動で経路が変わっていた場合は、古い値で上書きせず失敗させる。
 * 公開範囲を変えた場合は、同じ batch で子孫の実効の公開範囲と保護の境界を書き換える。
 *
 * @param db - D1 データベース。
 * @param folder - 更新前のフォルダ。
 * @param input - 更新の入力。
 * @returns 更新後のフォルダ。
 * @throws {FolderSlugTakenError} 新しい slug が、他のフォルダの slug または別名と重複する場合。
 * @throws {FolderAliasLimitError} 古い slug を別名として残せない場合。
 * @throws {FolderPasscodeRequiredError} 保護にするためのパスコードが無い場合、または保護でないのにパスコードを指定した場合。
 * @throws {FolderNotFoundError} 更新の間に、フォルダが削除された場合。
 * @throws {FolderStaleError} 更新の間に、別の要求がフォルダを変更した場合。
 */
export async function updateFolder(
  db: D1Database,
  folder: FolderRecord,
  input: UpdateFolderInput,
): Promise<FolderRecord> {
  const visibility = input.visibility ?? folder.visibility;
  let passcodeHash = folder.passcode_hash;

  if (visibility !== 'protected') {
    if (input.passcode) {
      throw new FolderPasscodeRequiredError(
        'パスコードを指定できるのは、公開範囲が保護の場合だけです。',
      );
    }
    passcodeHash = null;
  } else if (input.passcode) {
    passcodeHash = await hashPasscode(input.passcode);
  } else if (!passcodeHash) {
    throw new FolderPasscodeRequiredError();
  }

  const visibilityChanged = visibility !== folder.visibility;
  const next: FolderRecord = {
    ...folder,
    title: input.title ?? folder.title,
    description:
      input.description === undefined ? folder.description : input.description,
    slug: input.slug ?? folder.slug,
    visibility,
    passcode_hash: passcodeHash,
    tag_limit: input.tagLimit === undefined ? folder.tag_limit : input.tagLimit,
    accept_submissions:
      input.acceptSubmissions === undefined
        ? folder.accept_submissions
        : input.acceptSubmissions
          ? 1
          : 0,
    updated_at: nextUpdatedAt(folder.updated_at),
  };

  const renamed = next.slug !== folder.slug;
  // 実効の公開範囲とパスコードの境界は、親のその時点の値から SQL の中で求める。
  // 公開範囲が変わらない更新では、これらを変えない。
  const visibilityLiteralSql = visibilityLiteral(visibility);
  const inheritanceSql = visibilityChanged
    ? `effective_visibility = ${stricterVisibilitySql(
        "COALESCE((SELECT p.effective_visibility FROM folders p WHERE p.id = folders.parent_id), 'public')",
        visibilityLiteralSql,
      )},
        access_root_id = CASE WHEN ${visibilityLiteralSql} = 'protected' THEN folders.id
          ELSE (SELECT p.access_root_id FROM folders p WHERE p.id = folders.parent_id) END,`
    : '';
  const updateSql = `UPDATE folders
    SET slug = ?, title = ?, description = ?, visibility = ?, ${inheritanceSql}
        passcode_hash = ?, tag_limit = ?, accept_submissions = ?, updated_at = ?
    WHERE id = ? AND slug = ? AND updated_at = ? AND path = ?`;
  const updateParams = [
    next.slug,
    next.title,
    next.description,
    next.visibility,
    next.passcode_hash,
    next.tag_limit,
    next.accept_submissions,
    next.updated_at,
    folder.id,
    folder.slug,
    folder.updated_at,
    folder.path,
  ];

  /**
   * 書き換え後の行を返す。公開範囲が変わった場合と、親を持つ場合は、継承の結果が親の変更で、
   * 古くなりうるため、読み直す。それ以外は `next` を返す。
   */
  const settle = async (): Promise<FolderRecord> =>
    visibilityChanged || folder.parent_id !== null
      ? { ...((await findFolderById(db, folder.id)) ?? next) }
      : next;

  try {
    if (!renamed) {
      const statements = [db.prepare(updateSql).bind(...updateParams)];
      if (visibilityChanged) {
        statements.push(
          prepareSubtreeRecompute(db, folder.id, next.updated_at, folder.path),
        );
      }
      const [result] = await db.batch(statements);
      if (result.meta.changes === 0) {
        await throwFolderChangedError(db, folder.id);
      }
      return await settle();
    }

    // 新しい slug が自分の別名なら先に消し、フォルダの slug を更新してから、古い slug を別名にする。
    // 別名の数の上限は更新の条件に含め、満たさない場合は 3 つの文がどれも行を変えないようにする。
    const batchStatements = [
      db
        .prepare(
          `DELETE FROM folder_aliases
          WHERE alias_slug = ? AND folder_id = ?
            AND EXISTS (
              SELECT 1 FROM folders
              WHERE id = ? AND slug = ? AND updated_at = ? AND path = ?
            )`,
        )
        .bind(
          next.slug,
          folder.id,
          folder.id,
          folder.slug,
          folder.updated_at,
          folder.path,
        ),
      db
        .prepare(
          `${updateSql}
            AND (SELECT COUNT(*) FROM folder_aliases WHERE folder_id = ?) < ?`,
        )
        .bind(...updateParams, folder.id, MAX_FOLDER_ALIASES),
      db
        .prepare(
          `INSERT INTO folder_aliases (alias_slug, folder_id, created_at)
          SELECT ?, ?, ?
          WHERE EXISTS (
            SELECT 1 FROM folders
            WHERE id = ? AND slug = ? AND updated_at = ? AND path = ?
          )
            AND NOT EXISTS (SELECT 1 FROM folder_aliases WHERE alias_slug = ?)`,
        )
        .bind(
          folder.slug,
          folder.id,
          next.updated_at,
          folder.id,
          next.slug,
          next.updated_at,
          folder.path,
          folder.slug,
        ),
    ];
    if (visibilityChanged) {
      batchStatements.push(
        prepareSubtreeRecompute(db, folder.id, next.updated_at, folder.path),
      );
    }
    const [, updateResult] = await db.batch(batchStatements);

    if (updateResult.meta.changes === 0) {
      const current = await findFolderById(db, folder.id);
      if (
        current &&
        current.slug === folder.slug &&
        current.updated_at === folder.updated_at &&
        current.path === folder.path
      ) {
        throw new FolderAliasLimitError();
      }
      await throwFolderChangedError(db, folder.id);
    }
    return await settle();
  } catch (error) {
    if (isSlugConflictError(error)) {
      throw new FolderSlugTakenError();
    }
    throw error;
  }
}

/** フォルダの移動の入力。 */
export interface MoveFolderInput {
  /** 移動先の親のフォルダ。最上位へ移す場合は `null`。 */
  parent: FolderRecord | null;
  /** 実効の公開範囲が緩む移動を許可するか。 */
  confirm: boolean;
}

/**
 * フォルダを、部分木ごと別の親の下 (または最上位) へ移し、移動後の行を返す。
 *
 * 書き込みの前に、部分木の行を読み、循環、深さの上限、公開範囲が緩むかを検査する。
 * 実効の公開範囲が緩む場合 (保護の祖先から外れるなど) は、`confirm` が `true` でなければ失敗させる。
 * 書き込みは 1 つの batch で、根の付け替えと、子孫の経路、深さ、継承の結果の書き換えを行う。
 * 根の更新は、読み取った時点の `updated_at`、経路、実効の公開範囲 (祖先の変更を検出する)、新しい親の配置、
 * 部分木の深さの上限を条件に含める。
 * 読み取りの後に別の要求が変更していた場合は、何も書き換えずに失敗させる。
 * 所有者のいないフォルダは、移動できない。親にできるのは、同じ所有者のフォルダだけである。
 *
 * @param db - D1 データベース。
 * @param folder - 移動するフォルダ。
 * @param input - 移動の入力。
 * @returns 移動後のフォルダ。
 * @throws {FolderParentInvalidError} 所有者のいないフォルダの場合、または親が別の所有者のフォルダの場合。
 * @throws {FolderCycleError} 自分の部分木の下へ移そうとした場合。
 * @throws {FolderDepthError} 移動後に、部分木が深さの上限を超える場合。
 * @throws {FolderConfirmRequiredError} 公開範囲が緩むか、閲覧に要るパスコードが変わるのに、確認が無い場合。
 * @throws {FolderTagLimitError} 移動先の祖先のタグの種類の上限を超える場合。
 * @throws {FolderNotFoundError} 移動の間に、フォルダが削除された場合。
 * @throws {FolderStaleError} 移動の間に、別の要求がフォルダや新しい親を変更した場合。
 */
export async function moveFolder(
  db: D1Database,
  folder: FolderRecord,
  input: MoveFolderInput,
): Promise<FolderRecord> {
  const { parent, confirm } = input;
  if (!folder.owner_user_id || !folder.owner_provider) {
    throw new FolderParentInvalidError(
      '所有者のいないフォルダは、移動できません。',
    );
  }
  if (
    parent &&
    (parent.owner_user_id !== folder.owner_user_id ||
      parent.owner_provider !== folder.owner_provider)
  ) {
    throw new FolderParentInvalidError();
  }

  const range = getSubtreePathRange(folder.path);
  const { results: subtreeRows } = await db
    .prepare(
      `SELECT id, parent_id, visibility, effective_visibility, access_root_id FROM folders
      WHERE path >= ? AND path < ?`,
    )
    .bind(range.lower, range.upper)
    .all<
      Pick<
        FolderRecord,
        | 'id'
        | 'parent_id'
        | 'visibility'
        | 'effective_visibility'
        | 'access_root_id'
      >
    >();
  const plan = planSubtreePlacement({
    rootId: folder.id,
    newParent: parent ? { id: parent.id, ...toFolderPlacement(parent) } : null,
    folders: subtreeRows.map((row) => ({
      id: row.id,
      parentId: row.parent_id,
      visibility: row.visibility,
    })),
  });
  if (!plan.ok) {
    if (plan.reason === 'cycle') throw new FolderCycleError();
    if (plan.reason === 'depth') throw new FolderDepthError();
    // 根が読めないのは、読み取りの後に、削除または経路の変更があった場合。
    return await throwFolderMoveRefusedError(db, folder, parent);
  }
  const loosened = findLoosenedFolders(
    subtreeRows.map((row) => ({
      id: row.id,
      effectiveVisibility: row.effective_visibility,
    })),
    plan.placements,
  );
  // 閲覧に要るパスコードの境界が、別の保護のフォルダへ付け替わるフォルダも、閲覧できる人が変わるため、確認を要する。
  const boundaryChanged = findBoundaryChangedFolders(
    subtreeRows.map((row) => ({
      id: row.id,
      accessRootId: row.access_root_id,
    })),
    plan.placements,
  );
  const needsConfirm = new Set([...loosened, ...boundaryChanged]);
  if (needsConfirm.size > 0 && !confirm) {
    throw new FolderConfirmRequiredError(needsConfirm.size);
  }

  const rootPlacement = plan.placements[0];
  const updatedAt = nextUpdatedAt(folder.updated_at);
  let result;
  try {
    [result] = await db.batch([
      db
        .prepare(
          `UPDATE folders
        SET parent_id = ?, path = ?, depth = ?, effective_visibility = ?,
            access_root_id = ?, updated_at = ?
        WHERE id = ? AND updated_at = ? AND path = ? AND parent_id IS ?
          AND effective_visibility = ? AND access_root_id IS ?
          AND (? IS NULL OR EXISTS (
            SELECT 1 FROM folders p
            WHERE p.id = ? AND p.path = ? AND p.effective_visibility = ?
              AND p.access_root_id IS ? AND p.owner_user_id = ? AND p.owner_provider = ?
          ))
          AND (
            SELECT COALESCE(MAX(s.depth), ?) FROM folders s
            WHERE s.path >= ? AND s.path < ?
          ) - ? + ? < ?`,
        )
        .bind(
          parent?.id ?? null,
          rootPlacement.path,
          rootPlacement.depth,
          rootPlacement.effectiveVisibility,
          rootPlacement.accessRootId,
          updatedAt,
          folder.id,
          folder.updated_at,
          folder.path,
          folder.parent_id,
          folder.effective_visibility,
          folder.access_root_id,
          parent?.id ?? null,
          parent?.id ?? null,
          parent?.path ?? null,
          parent?.effective_visibility ?? null,
          parent?.access_root_id ?? null,
          folder.owner_user_id,
          folder.owner_provider,
          folder.depth,
          range.lower,
          range.upper,
          folder.depth,
          rootPlacement.depth,
          MAX_FOLDER_DEPTH,
        ),
      prepareSubtreeRecompute(db, folder.id, updatedAt, folder.path),
    ]);
  } catch (error) {
    if (isFolderTagLimitError(error)) {
      throw new FolderTagLimitError(
        '移動先のフォルダのタグの種類の上限を超えるため、移動できません。',
      );
    }
    throw error;
  }
  if (result.meta.changes === 0) {
    await throwFolderMoveRefusedError(db, folder, parent);
  }
  // 子孫の書き換えは、読み取りの後の変更を反映するため、書き換え後の行を読み直して返す。
  const moved = await findFolderById(db, folder.id);
  if (!moved) {
    throw new FolderNotFoundError();
  }
  return { ...moved };
}

/**
 * 移動の条件に合わなかった理由を調べて、失敗させる。
 *
 * @param db - D1 データベース。
 * @param folder - 移動しようとしたフォルダ (読み取り時点の行)。
 * @param parent - 移動先の親 (読み取り時点の行)。
 * @throws {FolderNotFoundError} フォルダが削除されている場合。
 * @throws {FolderStaleError} フォルダや新しい親が、読み取りの後に変更された場合。
 * @throws {FolderDepthError} 変更が無く、深さの上限が原因の場合 (読み取りの後に、部分木が深くなった場合)。
 */
async function throwFolderMoveRefusedError(
  db: D1Database,
  folder: FolderRecord,
  parent: FolderRecord | null,
): Promise<never> {
  const current = await findFolderById(db, folder.id);
  if (!current) {
    throw new FolderNotFoundError();
  }
  if (
    current.updated_at !== folder.updated_at ||
    current.path !== folder.path ||
    current.parent_id !== folder.parent_id ||
    current.effective_visibility !== folder.effective_visibility ||
    current.access_root_id !== folder.access_root_id
  ) {
    throw new FolderStaleError();
  }
  if (parent) {
    const currentParent = await findFolderById(db, parent.id);
    if (
      !currentParent ||
      currentParent.path !== parent.path ||
      currentParent.effective_visibility !== parent.effective_visibility ||
      currentParent.access_root_id !== parent.access_root_id ||
      currentParent.owner_user_id !== parent.owner_user_id ||
      currentParent.owner_provider !== parent.owner_provider
    ) {
      throw new FolderStaleError();
    }
  }
  throw new FolderDepthError();
}

/**
 * フォルダへ別名を追加する。
 *
 * @param db - D1 データベース。
 * @param folder - 別名を追加するフォルダ。
 * @param alias - 検証と正規化の済んだ別名。
 * @throws {FolderSlugTakenError} 他のフォルダの slug または別名と重複する場合。
 * @throws {FolderAliasLimitError} 別名の数が上限に達している場合。
 * @throws {FolderNotFoundError} 追加の間に、フォルダが削除された場合。
 */
export async function addFolderAlias(
  db: D1Database,
  folder: FolderRecord,
  alias: string,
): Promise<void> {
  try {
    const result = await db
      .prepare(
        `INSERT INTO folder_aliases (alias_slug, folder_id, created_at)
        SELECT ?, ?, ?
        WHERE (SELECT COUNT(*) FROM folder_aliases WHERE folder_id = ?) < ?`,
      )
      .bind(
        alias,
        folder.id,
        new Date().toISOString(),
        folder.id,
        MAX_FOLDER_ALIASES,
      )
      .run();
    if (result.meta.changes === 0) {
      throw new FolderAliasLimitError();
    }
  } catch (error) {
    if (isSlugConflictError(error)) {
      throw new FolderSlugTakenError();
    }
    if (isForeignKeyError(error)) {
      throw new FolderNotFoundError();
    }
    throw error;
  }
}

/**
 * フォルダの別名を削除する。
 *
 * @param db - D1 データベース。
 * @param folder - 別名を持つフォルダ。
 * @param alias - 削除する別名。
 * @returns 削除した場合は `true`。別名が無かった場合は `false`。
 */
export async function removeFolderAlias(
  db: D1Database,
  folder: FolderRecord,
  alias: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      'DELETE FROM folder_aliases WHERE alias_slug = ? AND folder_id = ?',
    )
    .bind(alias, folder.id)
    .run();
  return result.meta.changes > 0;
}

/**
 * フォルダを削除する。別名も一緒に消える。
 *
 * 削除済みの文書の所属は外す。それ以外の文書が残る場合は、削除しない。
 * 所属を外した文書が、保護の継承を失って公開されるのを避けるためである。
 *
 * @param db - D1 データベース。
 * @param folder - 削除するフォルダ。
 * @throws {FolderHasChildrenError} 子フォルダが残っている場合。
 * @throws {FolderNotEmptyError} 削除済みでない文書が残っている場合。
 * @throws {FolderNotFoundError} 別の要求が先に削除していた場合。
 */
export async function deleteFolder(
  db: D1Database,
  folder: FolderRecord,
): Promise<void> {
  try {
    const [, deleteResult] = await db.batch([
      db
        .prepare(
          `UPDATE documents SET folder_id = NULL
          WHERE folder_id = ? AND status = 'deleted'
            AND NOT EXISTS (
              SELECT 1 FROM documents WHERE folder_id = ? AND status <> 'deleted'
            )
            AND NOT EXISTS (SELECT 1 FROM folders WHERE parent_id = ?)`,
        )
        .bind(folder.id, folder.id, folder.id),
      db
        .prepare(
          `DELETE FROM folders
          WHERE id = ?
            AND NOT EXISTS (SELECT 1 FROM documents WHERE folder_id = ?)
            AND NOT EXISTS (SELECT 1 FROM folders WHERE parent_id = ?)`,
        )
        .bind(folder.id, folder.id, folder.id),
    ]);
    if (deleteResult.meta.changes === 0) {
      await throwFolderNotDeletableError(db, folder);
    }
  } catch (error) {
    if (isForeignKeyError(error)) {
      await throwFolderNotDeletableError(db, folder);
    }
    throw error;
  }
}

/**
 * 削除できなかった理由を調べて、失敗させる。
 * 削除済みの場合と、子フォルダが残る場合と、文書が残る場合を区別する。
 *
 * @param db - D1 データベース。
 * @param folder - 削除しようとしたフォルダ。
 * @throws {FolderNotFoundError} 別の要求が先に削除していた場合。
 * @throws {FolderHasChildrenError} 子フォルダが残っている場合。
 * @throws {FolderNotEmptyError} それ以外の場合。
 */
async function throwFolderNotDeletableError(
  db: D1Database,
  folder: FolderRecord,
): Promise<never> {
  if (!(await findFolderById(db, folder.id))) {
    throw new FolderNotFoundError();
  }
  const child = await db
    .prepare('SELECT 1 AS found FROM folders WHERE parent_id = ? LIMIT 1')
    .bind(folder.id)
    .first();
  throw child ? new FolderHasChildrenError() : new FolderNotEmptyError();
}
