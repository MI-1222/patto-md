/**
 * フォルダ、別名の D1 への永続化。
 *
 * slug と別名は 1 つの名前空間を共有する。重複は、D1 の一意制約とトリガーが拒否する。
 * 件数の上限は、確認と書き込みの間に他の要求が割り込まないよう、書き込みの SQL の条件に含める。
 */

import {
  type FolderAliasRecord,
  type FolderRecord,
  type FolderResponse,
  type FolderVisibility,
  type OwnerProvider,
  computeFolderPlacement,
  generateCapabilityToken,
  generateRandomFolderSlug,
  hashToken,
  MAX_FOLDER_ALIASES,
  MAX_FOLDERS_PER_OWNER,
} from '@patto-md/shared';
import { hashPasscode } from './passcode.ts';

/** ランダムな slug が衝突した場合に、引き直す最大回数。 */
export const MAX_FOLDER_SLUG_RETRIES = 5;

/** 指定した slug が、他のフォルダの slug または別名と重複する場合のエラー。 */
export class FolderSlugTakenError extends Error {
  constructor(message = 'この URL はすでに使われています。') {
    super(message);
    this.name = 'FolderSlugTakenError';
  }
}

/** 所有者のフォルダ数が上限に達している場合のエラー。 */
export class FolderLimitError extends Error {
  constructor(
    message = `作成できるフォルダは ${MAX_FOLDERS_PER_OWNER} 件までです。不要なフォルダを削除してください。`,
  ) {
    super(message);
    this.name = 'FolderLimitError';
  }
}

/** フォルダの別名の数が上限に達している場合のエラー。 */
export class FolderAliasLimitError extends Error {
  constructor(
    message = `別名は ${MAX_FOLDER_ALIASES} 件までです。不要な別名を削除してください。`,
  ) {
    super(message);
    this.name = 'FolderAliasLimitError';
  }
}

/** 文書が残るフォルダを削除しようとした場合のエラー。 */
export class FolderNotEmptyError extends Error {
  constructor(
    message = 'フォルダ内に文書が残っています。文書を移動または削除してから、フォルダを削除してください。',
  ) {
    super(message);
    this.name = 'FolderNotEmptyError';
  }
}

/** 保護の公開範囲に、パスコードが無い場合のエラー。 */
export class FolderPasscodeRequiredError extends Error {
  constructor(
    message = '公開範囲を保護にするには、パスコードを指定してください。',
  ) {
    super(message);
    this.name = 'FolderPasscodeRequiredError';
  }
}

/** フォルダが見つからない場合のエラー (更新や削除の間に、別の要求が削除した場合など)。 */
export class FolderNotFoundError extends Error {
  constructor(message = 'フォルダが見つかりません。') {
    super(message);
    this.name = 'FolderNotFoundError';
  }
}

/** 読み取った後に、別の要求がフォルダの slug を変えていた場合のエラー。 */
export class FolderStaleError extends Error {
  constructor(
    message = 'フォルダが別の操作で変更されました。最新の状態を読み込んでから、やり直してください。',
  ) {
    super(message);
    this.name = 'FolderStaleError';
  }
}

/** フォルダの slug と別名の重複を表す、D1 のエラーメッセージの断片。 */
const SLUG_CONFLICT_MESSAGES = [
  'UNIQUE constraint failed: folders.slug',
  'UNIQUE constraint failed: folder_aliases.alias_slug',
  'conflicts with an existing folder alias',
  'conflicts with an existing folder slug',
] as const;

/**
 * D1 のエラーが、slug または別名の重複によるものかを判定する。
 *
 * @param error - 捕捉したエラー。
 * @returns slug または別名の重複の場合は `true`。
 */
export function isSlugConflictError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return SLUG_CONFLICT_MESSAGES.some((fragment) => message.includes(fragment));
}

/**
 * 外部キー制約の違反を表すエラーかを判定する。
 *
 * @param error - 捕捉したエラー。
 * @returns 外部キー制約の違反の場合は `true`。
 */
export function isForeignKeyError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /FOREIGN KEY constraint failed/i.test(message);
}

/** フォルダの所有者。 */
export interface FolderOwner {
  /** プロバイダ側の利用者 ID。 */
  ownerUserId: string;
  /** プロバイダ。 */
  ownerProvider: OwnerProvider;
}

/**
 * 最上位のフォルダの配置 (経路、深さ、継承の結果) を計算する。
 *
 * @param id - フォルダの ID。
 * @param visibility - 自分に設定した公開範囲。
 * @returns 配置。
 */
function placeTopLevelFolder(id: string, visibility: FolderVisibility) {
  const computed = computeFolderPlacement({ id, visibility, parent: null });
  if (!computed.ok) {
    throw new Error('最上位のフォルダの配置の計算に失敗しました。');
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
  /** 所有者 (匿名で作る場合は省く)。 */
  owner?: FolderOwner | null;
}

/** フォルダ作成の結果。 */
export interface CreateFolderResult {
  /** 作成したフォルダ。 */
  folder: FolderRecord;
  /** 管理用 (`edit`) トークン (平文)。この結果でだけ得られる。 */
  editToken: string;
}

/**
 * フォルダを D1 へ作成する。
 *
 * `slug` を省くと、ランダムな slug を発行し、重複した場合は `MAX_FOLDER_SLUG_RETRIES` 回まで引き直す。
 * `slug` を指定した場合は、重複したときに引き直さずに失敗する。
 * 所有者のフォルダ数の上限は、書き込みの SQL の条件で確かめる。
 *
 * @param db - D1 データベース。
 * @param input - 作成の入力。
 * @returns 作成したフォルダと、管理用トークン。
 * @throws {FolderSlugTakenError} 指定した slug が使われている場合と、ランダムな slug の発行を引き直しても重複した場合。
 * @throws {FolderLimitError} 所有者のフォルダ数が上限に達している場合。
 * @throws {FolderPasscodeRequiredError} 保護の公開範囲で、パスコードが無い場合。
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
  const owner = input.owner ?? null;
  const attempts = input.slug ? 1 : MAX_FOLDER_SLUG_RETRIES;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const slug = input.slug ?? generateRandomFolderSlug();
    const id = crypto.randomUUID();
    const placement = placeTopLevelFolder(id, input.visibility);

    try {
      const result = await db
        .prepare(
          `INSERT INTO folders (
            id, slug, title, description, owner_user_id, owner_provider,
            parent_id, path, depth, visibility, effective_visibility, access_root_id,
            passcode_hash, accept_submissions, edit_token_hash, created_at, updated_at
          ) SELECT ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          WHERE ? IS NULL OR (
            SELECT COUNT(*) FROM folders WHERE owner_provider = ? AND owner_user_id = ?
          ) < ?`,
        )
        .bind(
          id,
          slug,
          input.title,
          input.description ?? null,
          owner?.ownerUserId ?? null,
          owner?.ownerProvider ?? null,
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
        )
        .run();

      if (result.meta.changes === 0) {
        throw new FolderLimitError();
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
          parent_id: null,
          path: placement.path,
          depth: placement.depth,
          visibility: input.visibility,
          effective_visibility: placement.effectiveVisibility,
          access_root_id: placement.accessRootId,
          passcode_hash: passcodeHash,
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
 * 更新は、読み取った時点の `updated_at` を条件に含める。読み取りの後に別の要求が変更していた場合は、
 * 古い値で上書きせず失敗させる。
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

  if (folder.parent_id !== null) {
    throw new Error('階層の下にあるフォルダの更新には、まだ対応していません。');
  }
  const placement = placeTopLevelFolder(folder.id, visibility);
  const next: FolderRecord = {
    ...folder,
    effective_visibility: placement.effectiveVisibility,
    access_root_id: placement.accessRootId,
    title: input.title ?? folder.title,
    description:
      input.description === undefined ? folder.description : input.description,
    slug: input.slug ?? folder.slug,
    visibility,
    passcode_hash: passcodeHash,
    accept_submissions:
      input.acceptSubmissions === undefined
        ? folder.accept_submissions
        : input.acceptSubmissions
          ? 1
          : 0,
    updated_at: nextUpdatedAt(folder.updated_at),
  };

  const renamed = next.slug !== folder.slug;
  const updateSql = `UPDATE folders
    SET slug = ?, title = ?, description = ?, visibility = ?, effective_visibility = ?,
        access_root_id = ?, passcode_hash = ?, accept_submissions = ?, updated_at = ?
    WHERE id = ? AND slug = ? AND updated_at = ?`;
  const updateParams = [
    next.slug,
    next.title,
    next.description,
    next.visibility,
    next.effective_visibility,
    next.access_root_id,
    next.passcode_hash,
    next.accept_submissions,
    next.updated_at,
    folder.id,
    folder.slug,
    folder.updated_at,
  ];

  try {
    if (!renamed) {
      const result = await db
        .prepare(updateSql)
        .bind(...updateParams)
        .run();
      if (result.meta.changes === 0) {
        await throwFolderChangedError(db, folder.id);
      }
      return next;
    }

    // 新しい slug が自分の別名なら先に消し、フォルダの slug を更新してから、古い slug を別名にする。
    // 別名の数の上限は更新の条件に含め、満たさない場合は 3 つの文がどれも行を変えないようにする。
    const [, updateResult] = await db.batch([
      db
        .prepare(
          `DELETE FROM folder_aliases
          WHERE alias_slug = ? AND folder_id = ?
            AND EXISTS (
              SELECT 1 FROM folders WHERE id = ? AND slug = ? AND updated_at = ?
            )`,
        )
        .bind(next.slug, folder.id, folder.id, folder.slug, folder.updated_at),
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
            SELECT 1 FROM folders WHERE id = ? AND slug = ? AND updated_at = ?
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
          folder.slug,
        ),
    ]);

    if (updateResult.meta.changes === 0) {
      const current = await findFolderById(db, folder.id);
      if (
        current &&
        current.slug === folder.slug &&
        current.updated_at === folder.updated_at
      ) {
        throw new FolderAliasLimitError();
      }
      await throwFolderChangedError(db, folder.id);
    }
    return next;
  } catch (error) {
    if (isSlugConflictError(error)) {
      throw new FolderSlugTakenError();
    }
    throw error;
  }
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
 * @throws {FolderNotEmptyError} 削除済みでない文書が残っている場合。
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
            )`,
        )
        .bind(folder.id, folder.id),
      db
        .prepare(
          `DELETE FROM folders
          WHERE id = ?
            AND NOT EXISTS (SELECT 1 FROM documents WHERE folder_id = ?)`,
        )
        .bind(folder.id, folder.id),
    ]);
    if (deleteResult.meta.changes === 0) {
      throw new FolderNotEmptyError();
    }
  } catch (error) {
    if (isForeignKeyError(error)) {
      throw new FolderNotEmptyError();
    }
    throw error;
  }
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
  /** 公開中で期限内の文書の件数。 */
  document_count: number;
}

/**
 * フォルダの一覧を新着順に返す。
 *
 * @param db - D1 データベース。
 * @param options - 一覧の条件。
 * @param now - 文書の期限を判定する現在日時。
 * @returns 該当ページの行と、条件に合う総件数。
 */
export async function listFolders(
  db: D1Database,
  options: ListFoldersOptions,
  now: Date,
): Promise<{ rows: FolderListRow[]; total: number }> {
  const where = options.owner
    ? 'f.owner_provider = ? AND f.owner_user_id = ?'
    : "f.visibility = 'public'";
  const whereParams = options.owner
    ? [options.owner.ownerProvider, options.owner.ownerUserId]
    : [];

  const totalRow = await db
    .prepare(`SELECT COUNT(*) AS total FROM folders f WHERE ${where}`)
    .bind(...whereParams)
    .first<{ total: number }>();

  const { results } = await db
    .prepare(
      `SELECT f.*, (
        SELECT COUNT(*) FROM documents d
        WHERE d.folder_id = f.id AND d.status = 'published'
          AND (d.expires_at IS NULL OR d.expires_at > ?)
      ) AS document_count
      FROM folders f
      WHERE ${where}
      ORDER BY f.created_at DESC, f.id DESC
      LIMIT ? OFFSET ?`,
    )
    .bind(
      now.toISOString(),
      ...whereParams,
      options.limit,
      (options.page - 1) * options.limit,
    )
    .all<FolderListRow>();

  return { rows: results, total: totalRow?.total ?? 0 };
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
    ownerUserId: folder.owner_user_id,
    ownerProvider: folder.owner_provider,
    aliases,
    createdAt: folder.created_at,
    updatedAt: folder.updated_at,
  };
}
