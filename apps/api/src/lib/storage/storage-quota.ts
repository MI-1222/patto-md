/**
 * 利用者ごとの保存容量と文書数の上限。
 *
 * 所有する公開中の文書 (削除済み、凍結、猶予の期間も過ぎた期限切れを除く) の本文、添付、OGP 画像、
 * リビジョン (履歴として残した過去の版) の大きさを合計し、登録、更新、再公開、同時編集 (画像の追加と本文の確定)、MCP の公開と更新で、上限を超える要求を拒否する。
 * 有効期限を過ぎて猶予の期間内にある文書は、R2 に実体が残り再公開もできるため、数えに含める。
 * 確認と書き込みは別の文で行うため、同時の要求で上限をわずかに超えうる。
 * 上限を設ける前の文書は本文の大きさが 0 で、次の更新か再公開で記録する。
 * リビジョンの大きさも、更新の時点の本文の大きさを記録するため、その分は 0 と数える。
 *
 * @module
 */

import { BYTES_PER_MIB, calculateGraceCutoff } from '@patto-md/shared';

/** 1 人が所有できる公開中の文書 (猶予の期間内の期限切れを含む) の数。 */
export const MAX_DOCUMENTS_PER_OWNER = 500;

/** 1 人が所有できる公開中の文書 (猶予の期間内の期限切れを含む) の、本文、添付、OGP 画像、リビジョンの合計の大きさ (バイト)。 */
export const MAX_STORAGE_BYTES_PER_OWNER = 500 * 1024 * 1024;

/** 文書数の上限を超えるときの文言。 */
export const DOCUMENT_COUNT_EXCEEDED_MESSAGE = `保存できる文書数の上限 (${MAX_DOCUMENTS_PER_OWNER} 件) を超えます。不要な文書を削除してください。`;

/** 保存容量の上限を超えるときの文言。 */
export const STORAGE_EXCEEDED_MESSAGE = `保存容量の上限 (${MAX_STORAGE_BYTES_PER_OWNER / BYTES_PER_MIB} MB) を超えます。不要な文書を削除してください。`;

/** 文書の所有者。 */
export interface DocumentOwner {
  /** プロバイダ (`github` など)。 */
  ownerProvider: string;
  /** プロバイダでの利用者 ID。 */
  ownerUserId: string;
}

/** 所有者の使用量。 */
export interface StorageUsage {
  /** 公開中の文書 (猶予の期間内の期限切れを含む) の数。 */
  documentCount: number;
  /** 公開中の文書 (猶予の期間内の期限切れを含む) の、本文、添付、OGP 画像、リビジョンの合計の大きさ (バイト)。 */
  totalBytes: number;
}

/** 要求で増える分。 */
export interface StorageAddition {
  /** 増える文書の数。 */
  documents: number;
  /** 増える大きさ (バイト)。 */
  bytes: number;
}

/**
 * 添付の大きさ (バイト) の合計を求める。
 *
 * @param attachments - 登録する添付。`fileSize` に大きさを持つ。
 * @returns 合計の大きさ (バイト)。空なら 0。
 */
export function sumAttachmentBytes(
  attachments: readonly { fileSize: number }[],
): number {
  return attachments.reduce((sum, att) => sum + att.fileSize, 0);
}

/**
 * D1 から読んだ添付の行の、大きさ (バイト) の合計を求める。
 *
 * @param rows - `attachments` テーブルの行。`file_size` に大きさを持つ。
 * @returns 合計の大きさ (バイト)。空なら 0。
 */
export function sumAttachmentRowBytes(
  rows: readonly { file_size: number }[],
): number {
  return rows.reduce((sum, row) => sum + row.file_size, 0);
}

/**
 * 所有者の公開中の文書の数と、本文、添付、OGP 画像、リビジョンの合計の大きさを求める。
 *
 * 有効期限を過ぎても、猶予の期間内の文書は数える。猶予の期間も過ぎた文書は数えない。
 * 集計から除く文書も、残るリビジョンの大きさは数える。更新と再公開は、リビジョンを消さないためである。
 *
 * 無期限の文書と期限のある文書は、別々の `SELECT` で引いて合わせる。
 * 1 つの条件に `OR` でまとめると、有効期限を索引で絞れず、猶予の期間も過ぎた文書まで読む。
 *
 * @param db - D1 データベース。
 * @param owner - 所有者。
 * @param now - 猶予の期間の終わりを判定する現在時刻。
 * @param excludeDocumentId - 集計から除く文書の ID。更新と再公開で、対象の文書の以前の分を除くために使う。
 * @returns 使用量。
 * @throws {Error} D1 の参照に失敗した場合。
 */
export async function getOwnerStorageUsage(
  db: D1Database,
  owner: DocumentOwner,
  now: Date,
  excludeDocumentId = '',
): Promise<StorageUsage> {
  const row = await db
    .prepare(
      `SELECT
        COUNT(*) AS document_count,
        COALESCE(SUM(owned.content_size
          + owned.ogp_image_size
          + COALESCE(
            (SELECT SUM(a.file_size) FROM attachments a WHERE a.document_id = owned.id),
            0
          )
          + COALESCE(
            (SELECT SUM(r.content_size) FROM document_revisions r WHERE r.document_id = owned.id),
            0
          )), 0)
          + COALESCE(
            (SELECT SUM(r.content_size) FROM document_revisions r WHERE r.document_id = ?),
            0
          ) AS total_bytes
      FROM (
        SELECT id, content_size, ogp_image_size
        FROM documents
        WHERE owner_provider = ?
          AND owner_user_id = ?
          AND status = 'published'
          AND expires_at IS NULL
        UNION ALL
        SELECT id, content_size, ogp_image_size
        FROM documents
        WHERE owner_provider = ?
          AND owner_user_id = ?
          AND status = 'published'
          AND expires_at > ?
      ) AS owned
      WHERE owned.id <> ?`,
    )
    .bind(
      excludeDocumentId,
      owner.ownerProvider,
      owner.ownerUserId,
      owner.ownerProvider,
      owner.ownerUserId,
      calculateGraceCutoff(now),
      excludeDocumentId,
    )
    .first<{ document_count: number; total_bytes: number }>();

  return {
    documentCount: Number(row?.document_count ?? 0),
    totalBytes: Number(row?.total_bytes ?? 0),
  };
}

/**
 * 使用量に要求の分を足したときに超える上限の文言を返す。
 *
 * @param usage - 要求の前の使用量。
 * @param addition - 要求で増える分。
 * @returns 超える上限の文言。超えなければ `null`。文書数を先に判定する。
 */
export function findStorageQuotaViolation(
  usage: StorageUsage,
  addition: StorageAddition,
): string | null {
  if (usage.documentCount + addition.documents > MAX_DOCUMENTS_PER_OWNER) {
    return DOCUMENT_COUNT_EXCEEDED_MESSAGE;
  }
  if (usage.totalBytes + addition.bytes > MAX_STORAGE_BYTES_PER_OWNER) {
    return STORAGE_EXCEEDED_MESSAGE;
  }
  return null;
}

/**
 * 所有者の使用量を求め、要求の分を足して超える上限の文言を返す。
 *
 * @param db - D1 データベース。
 * @param owner - 所有者。
 * @param addition - 要求で増える分。更新と再公開では、対象の文書を除いた使用量に足す新しい分を渡す。
 * @param excludeDocumentId - 集計から除く文書の ID。
 * @returns 超える上限の文言。超えなければ `null`。
 * @throws {Error} D1 の参照に失敗した場合。
 */
export async function checkOwnerStorageQuota(
  db: D1Database,
  owner: DocumentOwner,
  addition: StorageAddition,
  excludeDocumentId?: string,
): Promise<string | null> {
  const usage = await getOwnerStorageUsage(
    db,
    owner,
    new Date(),
    excludeDocumentId,
  );
  return findStorageQuotaViolation(usage, addition);
}
