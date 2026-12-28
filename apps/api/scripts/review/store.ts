/**
 * 管理者の確認画面が使う、D1 と R2 の読み書き。
 *
 * API の認可を通さず、バインディングを直接使う。運営者が手元で起動する画面からだけ呼び出す。
 *
 * @module
 */

/** 一覧の 1 ページの件数。 */
export const REVIEW_PAGE_SIZE = 100;

/** 一覧の状態の絞り込み。`active` は公開中と停止中。 */
export const REVIEW_STATUS_FILTERS = [
  'active',
  'suspended',
  'deleted',
  'all',
] as const;

/** 一覧の状態の絞り込みの型。 */
export type ReviewStatusFilter = (typeof REVIEW_STATUS_FILTERS)[number];

/** 一覧の並び順。 */
export const REVIEW_SORTS = ['updated', 'size'] as const;

/** 一覧の並び順の型。 */
export type ReviewSort = (typeof REVIEW_SORTS)[number];

/** 画面の操作。 */
export const REVIEW_ACTIONS = ['suspend', 'unsuspend', 'delete'] as const;

/** 画面の操作の型。 */
export type ReviewAction = (typeof REVIEW_ACTIONS)[number];

/** 一覧の条件。 */
export interface ReviewListFilter {
  /** 状態の絞り込み。 */
  status: ReviewStatusFilter;
  /** 並び順。 */
  sort: ReviewSort;
  /** 更新日の下限 (日本時間の `YYYY-MM-DD`)。指定しない場合は空文字。 */
  from: string;
  /** 更新日の上限 (日本時間の `YYYY-MM-DD`。この日を含む)。指定しない場合は空文字。 */
  to: string;
  /** 1 始まりのページ番号。 */
  page: number;
}

/** 一覧と詳細で共通の、文書の情報。 */
export interface ReviewDocument {
  id: string;
  title: string;
  status: string;
  visibility: string;
  folderSlug: string | null;
  /** 所属するフォルダの実効の公開範囲。所属しない場合は `null`。 */
  folderVisibility: string | null;
  ownerProvider: string | null;
  ownerUserId: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  /** 本文、添付、OGP 画像、編集履歴の大きさの合計 (バイト)。 */
  bytes: number;
  attachmentCount: number;
  reportCount: number;
}

/** 添付の情報。 */
export interface ReviewAttachment {
  id: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  r2Key: string;
}

/** 通報の情報。 */
export interface ReviewReport {
  reason: string | null;
  createdAt: string;
}

/** 詳細の情報。 */
export interface ReviewDocumentDetail extends ReviewDocument {
  description: string | null;
  contentR2Key: string;
  ogpImageKey: string | null;
  attachments: ReviewAttachment[];
  reports: ReviewReport[];
}

/** 操作の結果。 */
export type ReviewOperationResult =
  | { ok: true; removedObjects: number; failedObjects: number }
  | { ok: false; reason: 'not-found' | 'not-applicable' };

/** 文書 1 件の、本文、添付、OGP 画像、編集履歴の大きさの合計。 */
const BYTES_SQL = `d.content_size + d.ogp_image_size
    + COALESCE((SELECT SUM(a.file_size) FROM attachments a WHERE a.document_id = d.id), 0)
    + COALESCE((SELECT SUM(r.content_size) FROM document_revisions r WHERE r.document_id = d.id), 0)`;

/** 文書の行の列。`SELECT` 句に使う。 */
const DOCUMENT_COLUMNS = `
  d.id, d.title, d.status, d.visibility, d.owner_provider, d.owner_user_id,
  d.created_at, d.updated_at, d.expires_at,
  f.slug AS folder_slug, f.effective_visibility AS folder_visibility,
  ${BYTES_SQL} AS bytes,
  (SELECT COUNT(*) FROM attachments a WHERE a.document_id = d.id) AS attachment_count,
  (SELECT COUNT(*) FROM abuse_reports ar WHERE ar.document_id = d.id) AS report_count`;

interface DocumentRow {
  id: string;
  title: string;
  status: string;
  visibility: string;
  owner_provider: string | null;
  owner_user_id: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  folder_slug: string | null;
  folder_visibility: string | null;
  bytes: number;
  attachment_count: number;
  report_count: number;
}

function toDocument(row: DocumentRow): ReviewDocument {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    visibility: row.visibility,
    folderSlug: row.folder_slug,
    folderVisibility: row.folder_visibility,
    ownerProvider: row.owner_provider,
    ownerUserId: row.owner_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
    bytes: row.bytes,
    attachmentCount: row.attachment_count,
    reportCount: row.report_count,
  };
}

/**
 * 日本時間の日付の開始時刻を、UTC の ISO 8601 にする。
 *
 * @param date - `YYYY-MM-DD`。
 * @param addDays - 加える日数。
 * @returns UTC の日時。日付として解釈できない場合は `null`。
 */
function toUtcDayStart(date: string, addDays = 0): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return null;
  }
  const time = Date.parse(`${date}T00:00:00+09:00`);
  return Number.isNaN(time)
    ? null
    : new Date(time + addDays * 86_400_000).toISOString();
}

/**
 * 文書の一覧を取得する。
 *
 * @param db - D1 データベース。
 * @param filter - 一覧の条件。
 * @returns 1 ページ分の文書、次のページの有無、条件に合う全件の件数と大きさの合計。
 */
export async function listReviewDocuments(
  db: D1Database,
  filter: ReviewListFilter,
): Promise<{
  documents: ReviewDocument[];
  hasNext: boolean;
  totalCount: number;
  totalBytes: number;
}> {
  const conditions: string[] = [];
  const params: (string | number)[] = [];

  if (filter.status === 'active') {
    conditions.push("d.status <> 'deleted'");
  } else if (filter.status !== 'all') {
    conditions.push('d.status = ?');
    params.push(filter.status);
  }
  const from = toUtcDayStart(filter.from);
  if (from) {
    conditions.push('datetime(d.updated_at) >= datetime(?)');
    params.push(from);
  }
  const to = toUtcDayStart(filter.to, 1);
  if (to) {
    conditions.push('datetime(d.updated_at) < datetime(?)');
    params.push(to);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const order =
    filter.sort === 'size'
      ? 'bytes DESC, d.id'
      : 'datetime(d.updated_at) DESC, d.id';

  const { results } = await db
    .prepare(
      `SELECT ${DOCUMENT_COLUMNS}
      FROM documents d
      LEFT JOIN folders f ON f.id = d.folder_id
      ${where}
      ORDER BY ${order}
      LIMIT ? OFFSET ?`,
    )
    .bind(...params, REVIEW_PAGE_SIZE + 1, (filter.page - 1) * REVIEW_PAGE_SIZE)
    .all<DocumentRow>();

  const total = await db
    .prepare(
      `SELECT COUNT(*) AS count, COALESCE(SUM(${BYTES_SQL}), 0) AS bytes
      FROM documents d ${where}`,
    )
    .bind(...params)
    .first<{ count: number; bytes: number }>();

  return {
    documents: results.slice(0, REVIEW_PAGE_SIZE).map(toDocument),
    hasNext: results.length > REVIEW_PAGE_SIZE,
    totalCount: total?.count ?? 0,
    totalBytes: total?.bytes ?? 0,
  };
}

/**
 * 文書の詳細を取得する。
 *
 * @param db - D1 データベース。
 * @param id - 文書の ID。
 * @returns 詳細。文書が無い場合は `null`。
 */
export async function findReviewDocument(
  db: D1Database,
  id: string,
): Promise<ReviewDocumentDetail | null> {
  const row = await db
    .prepare(
      `SELECT ${DOCUMENT_COLUMNS}, d.description, d.content_r2_key, d.ogp_image_key
      FROM documents d
      LEFT JOIN folders f ON f.id = d.folder_id
      WHERE d.id = ?`,
    )
    .bind(id)
    .first<
      DocumentRow & {
        description: string | null;
        content_r2_key: string;
        ogp_image_key: string | null;
      }
    >();
  if (!row) {
    return null;
  }

  const attachments = await db
    .prepare(
      `SELECT id, file_name, file_size, mime_type, r2_key
      FROM attachments WHERE document_id = ? ORDER BY file_name, id`,
    )
    .bind(id)
    .all<{
      id: string;
      file_name: string;
      file_size: number;
      mime_type: string;
      r2_key: string;
    }>();
  const reports = await db
    .prepare(
      `SELECT reason, created_at FROM abuse_reports
      WHERE document_id = ? ORDER BY created_at DESC, id DESC`,
    )
    .bind(id)
    .all<{ reason: string | null; created_at: string }>();

  return {
    ...toDocument(row),
    description: row.description,
    contentR2Key: row.content_r2_key,
    ogpImageKey: row.ogp_image_key,
    attachments: attachments.results.map((a) => ({
      id: a.id,
      fileName: a.file_name,
      fileSize: a.file_size,
      mimeType: a.mime_type,
      r2Key: a.r2_key,
    })),
    reports: reports.results.map((r) => ({
      reason: r.reason,
      createdAt: r.created_at,
    })),
  };
}

/**
 * 文書が持つ R2 のキーのうち、ほかの文書が参照していないものを返す。
 *
 * @param db - D1 データベース。
 * @param id - 削除する文書の ID。
 * @returns 削除してよいキー。
 */
async function findRemovableKeys(
  db: D1Database,
  id: string,
): Promise<string[]> {
  const own = await db
    .prepare(
      `SELECT content_r2_key AS r2_key FROM documents WHERE id = ?
      UNION SELECT r2_key FROM attachments WHERE document_id = ?
      UNION SELECT ogp_image_key FROM documents WHERE id = ? AND ogp_image_key IS NOT NULL
      UNION SELECT content_r2_key FROM document_revisions WHERE document_id = ?`,
    )
    .bind(id, id, id, id)
    .all<{ r2_key: string }>();
  const keys = own.results.map((row) => row.r2_key);
  const json = JSON.stringify(keys);

  const shared = await db
    .prepare(
      `SELECT content_r2_key AS r2_key FROM documents
      WHERE id <> ? AND content_r2_key IN (SELECT value FROM json_each(?))
      UNION SELECT r2_key FROM attachments
      WHERE document_id <> ? AND r2_key IN (SELECT value FROM json_each(?))
      UNION SELECT ogp_image_key FROM documents
      WHERE id <> ? AND ogp_image_key IN (SELECT value FROM json_each(?))
      UNION SELECT content_r2_key FROM document_revisions
      WHERE document_id <> ? AND content_r2_key IN (SELECT value FROM json_each(?))`,
    )
    .bind(id, json, id, json, id, json, id, json)
    .all<{ r2_key: string }>();
  const sharedKeys = new Set(shared.results.map((row) => row.r2_key));

  return keys.filter((key) => !sharedKeys.has(key));
}

/**
 * 文書を停止、停止の解除、削除のいずれかにする。
 *
 * - 停止は公開中の文書だけ、解除は停止中の文書だけに適用する。
 *   所有者が削除した文書を、停止と解除で再び公開しないためである。
 * - 削除は状態を `deleted` にしてから、R2 の本文、添付、OGP 画像、編集履歴を削除する。元に戻せない。
 *   削除済みの文書にも適用でき、残っているファイルを削除する。一部の削除に失敗した場合は、もう一度実行する。
 *
 * D1 の行は残す。
 *
 * @param env - D1 と R2 のバインディング。
 * @param action - 操作。
 * @param id - 文書の ID。
 * @param now - 更新日時にする現在日時。
 * @returns 操作の結果。
 */
export async function operateReviewDocument(
  env: { DB: D1Database; BUCKET: R2Bucket },
  action: ReviewAction,
  id: string,
  now: Date,
): Promise<ReviewOperationResult> {
  const statements: Record<ReviewAction, string> = {
    suspend: `UPDATE documents SET status = 'suspended', updated_at = ?
      WHERE id = ? AND status = 'published'`,
    unsuspend: `UPDATE documents SET status = 'published', updated_at = ?
      WHERE id = ? AND status = 'suspended'`,
    delete: `UPDATE documents SET status = 'deleted', updated_at = ?
      WHERE id = ?`,
  };

  const result = await env.DB.prepare(statements[action])
    .bind(now.toISOString(), id)
    .run();
  if (result.meta.changes === 0) {
    const exists = await env.DB.prepare('SELECT 1 FROM documents WHERE id = ?')
      .bind(id)
      .first();
    return { ok: false, reason: exists ? 'not-applicable' : 'not-found' };
  }

  if (action !== 'delete') {
    return { ok: true, removedObjects: 0, failedObjects: 0 };
  }

  const keys = await findRemovableKeys(env.DB, id);
  const deletions = await Promise.allSettled(
    keys.map((key) => env.BUCKET.delete(key)),
  );
  const failedObjects = deletions.filter((d) => d.status === 'rejected').length;
  return {
    ok: true,
    removedObjects: keys.length - failedObjects,
    failedObjects,
  };
}
