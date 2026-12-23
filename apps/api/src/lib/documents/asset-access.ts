/**
 * アセットの配信の可否を、D1 の文書の状態から判定する。
 *
 * @module
 */

import { calculateGraceCutoff, type FolderRecord } from '@patto-md/shared';

/** フォルダの実効の公開範囲。 */
type FolderVisibility = FolderRecord['effective_visibility'];

/** 配信できるアセットの情報。 */
export interface ServableAsset {
  /** アセットを参照する文書の有効期限 (ISO 8601形式)。無期限の場合は `null`。 */
  expiresAt: string | null;
  /** アセットを参照する文書が所属するフォルダの ID。所属しない場合は `null`。 */
  folderId: string | null;
  /** 文書が所属するフォルダの実効の公開範囲。所属しない場合と、フォルダの行が無い場合は `null`。 */
  folderVisibility: FolderVisibility | null;
  /** 文書の所有者のユーザー識別子。所有者がいない場合は `null`。 */
  ownerUserId: string | null;
  /** 文書の所有者の認証プロバイダ。所有者がいない場合は `null`。 */
  ownerProvider: string | null;
}

/**
 * 配信の可否を引く SQL。実行計画の検査からも参照する。
 *
 * 引く対象は、添付として登録されたキー (`attachments`) と、文書の OGP 画像のキー (`documents.ogp_image_key`)。
 * OGP 画像は、パスコード保護の文書では配信しない (画像の URL を知るだけで中身が見えるため)。
 * 文書が所属するフォルダの実効の公開範囲 (`folder_visibility`) も同時に引き、保護のフォルダだけを、呼び出し側が全列で引き直す。
 * 値は、キー、猶予を含む期限の下限、キー、期限の下限の順に束縛する。
 */
export const SERVABLE_ASSET_SQL = `SELECT expires_at, folder_id, folder_visibility, owner_user_id, owner_provider FROM (
    SELECT d.expires_at, d.folder_id, f.effective_visibility AS folder_visibility, d.owner_user_id, d.owner_provider
    FROM attachments a
    JOIN documents d ON d.id = a.document_id
    LEFT JOIN folders f ON f.id = d.folder_id
    WHERE a.r2_key = ?
      AND d.status = 'published'
      AND (d.expires_at IS NULL OR d.expires_at > ?)
    UNION ALL
    SELECT d.expires_at, d.folder_id, f.effective_visibility AS folder_visibility, d.owner_user_id, d.owner_provider
    FROM documents d
    LEFT JOIN folders f ON f.id = d.folder_id
    WHERE d.ogp_image_key = ?
      AND d.status = 'published'
      AND (d.expires_at IS NULL OR d.expires_at > ?)
      AND COALESCE(d.visibility, 'public') <> 'protected'
  )
  ORDER BY (expires_at IS NULL) DESC, expires_at DESC
  LIMIT 1`;

/**
 * R2 のキーが、配信してよいアセットかを D1 で確かめる。
 *
 * 引く対象は、公開中 (`published`) で、期限内か猶予の期間内の文書に添付として登録されたキーと、その文書の OGP 画像のキーである。
 * OGP 画像は、パスコード保護の文書では対象外とする。
 * 未登録のオブジェクト、削除・凍結の文書の添付、猶予も過ぎた文書の添付、文書の本文のキーは対象外とする。
 * 有効期限を過ぎた文書 (`expiresAt` が現在以前) の添付を配信してよいかは、呼び出し側が所有者かどうかで判定する。
 * 文書がフォルダに所属する場合は、そのフォルダの ID と実効の公開範囲も返す。保護のフォルダの認可は、呼び出し側が行う。
 * 同じキーは、登録時の検査で複数の文書に登録できない。重複がある場合は、無期限、期限の遅い順に選ぶ。
 * 期限内の文書があれば、猶予の期間内の文書より先に選び、一般の利用者への配信を妨げない。
 *
 * 照会は `attachments(r2_key)` と `documents(ogp_image_key)` の索引と `documents` の主キーだけで引くため、読む行数はキー 1 件あたり数行に収まる。
 *
 * @param db - D1 データベース。
 * @param key - 検証済みの R2 オブジェクトキー。
 * @param now - 猶予の期間の判定に使う現在日時。
 * @returns 配信できる場合はアセットの情報。配信できない場合は `null`。
 */
export async function findServableAsset(
  db: D1Database,
  key: string,
  now: Date,
): Promise<ServableAsset | null> {
  const graceCutoff = calculateGraceCutoff(now);
  const row = await db
    .prepare(SERVABLE_ASSET_SQL)
    .bind(key, graceCutoff, key, graceCutoff)
    .first<{
      expires_at: string | null;
      folder_id: string | null;
      folder_visibility: FolderVisibility | null;
      owner_user_id: string | null;
      owner_provider: string | null;
    }>();

  return row
    ? {
        expiresAt: row.expires_at,
        folderId: row.folder_id ?? null,
        folderVisibility: row.folder_visibility ?? null,
        ownerUserId: row.owner_user_id ?? null,
        ownerProvider: row.owner_provider ?? null,
      }
    : null;
}
