/**
 * MCP の文書一覧 (`list_documents`) とタグの一覧 (`list_tags`) が使う、管理対象の文書の問い合わせ。
 *
 * 公開向けの一覧 (`GET /api/documents`) と異なり、利用者が管理できる文書を、期限切れを含めて返す。
 * 管理できる文書は、利用者が所有する文書と、利用者が所有するフォルダに所属する文書である。
 * 削除済みの文書と、猶予の期間も過ぎた文書は含めない。
 */

import {
  calculateApproachingCutoff,
  calculateGraceCutoff,
  getSubtreePathRange,
  type DocumentVisibility,
  type McpDocumentExpiryFilter,
  type TagFilterNode,
} from '@patto-md/shared';
import type { DocumentScope } from './document-scope.ts';
import type { FolderOwner } from './folders/folder-store.ts';
import { buildTagFilterCondition } from './tag-filter-sql.ts';

/** 管理対象の文書を引く条件。 */
export interface ManagedDocumentQuery {
  /** 一覧を要求した利用者。 */
  owner: FolderOwner;
  /** 指定すると、このフォルダに所属する文書を、所有者を問わず返す。省くと、`owner` が所有する文書を返す。 */
  folderId?: string;
  /** 指定すると、`folderId` のフォルダの子孫に所属する文書も含める。フォルダの経路を渡す。`folderId` が無い場合は使わない。 */
  folderPath?: string;
  /** 指定すると、このタグの式を満たす文書に絞る。 */
  tag?: TagFilterNode;
  /** 指定すると、有効期限の状態で絞る。 */
  expiry?: McpDocumentExpiryFilter;
  /** ページ番号 (1 始まり)。 */
  page: number;
  /** 1 ページあたりの最大件数。 */
  limit: number;
  /** 有効期限の状態を判定する現在日時。 */
  now: Date;
}

/** 管理対象の文書の 1 行。 */
export interface ManagedDocumentRow {
  /** 文書 ID (slug)。 */
  id: string;
  /** タイトル。 */
  title: string;
  /** 概要 (未設定の場合は `null`)。 */
  description: string | null;
  /** 公開範囲。 */
  visibility: DocumentVisibility;
  /** 状態 (`published`、`suspended`)。 */
  status: string;
  /** 有効期限 (無期限は `null`)。 */
  expires_at: string | null;
  /** 作成日時。 */
  created_at: string;
  /** 更新日時。 */
  updated_at: string;
  /** 所有者のユーザー ID (匿名の文書は `null`)。 */
  owner_user_id: string | null;
  /** 所有者の認証プロバイダ (匿名の文書は `null`)。 */
  owner_provider: string | null;
  /** 所属するフォルダの ID (所属しない場合は `null`)。 */
  folder_id: string | null;
  /** 所属するフォルダの slug。 */
  folder_slug: string | null;
  /** 所属するフォルダの名前。 */
  folder_title: string | null;
  /** 添付ファイルの数。 */
  attachment_count: number;
}

/** 管理対象の文書の一覧の結果。 */
export interface ManagedDocumentPage {
  /** 該当ページの行。 */
  rows: ManagedDocumentRow[];
  /** 次のページがあるか。総件数は数えない。 */
  hasNext: boolean;
  /** 文書 ID ごとのタグ (タグ順)。 */
  tagsByDocument: Map<string, string[]>;
}

/**
 * 管理対象の文書の範囲を絞る条件を組み立てる。表の別名は `d`。
 *
 * 削除済みと、猶予の期間も過ぎた文書 (実体が消える) を除く。`folderId` を指定すると、そのフォルダの文書を
 * 所有者を問わず対象にし (`folderPath` を併せて指定すると、子孫のフォルダの文書も含める)、省くと `owner` の文書を対象にする。呼び出し側が、フォルダの所有者であることを確かめてから渡す。
 *
 * @param query - 範囲の指定。
 * @returns 条件と束縛値。
 */
export function buildManagedScope(
  query: Pick<
    ManagedDocumentQuery,
    'owner' | 'folderId' | 'folderPath' | 'now'
  >,
): DocumentScope {
  const conditions = [
    "d.status != 'deleted'",
    '(d.expires_at IS NULL OR d.expires_at > ?)',
  ];
  const params: unknown[] = [calculateGraceCutoff(query.now)];

  if (query.folderId && query.folderPath) {
    // 子孫のフォルダは、親と同じ所有者のため、公開範囲では絞らない。
    const range = getSubtreePathRange(query.folderPath);
    conditions.push(
      'd.folder_id IN (SELECT f.id FROM folders f WHERE f.path >= ? AND f.path < ?)',
    );
    params.push(range.lower, range.upper);
  } else if (query.folderId) {
    conditions.push('d.folder_id = ?');
    params.push(query.folderId);
  } else {
    conditions.push('d.owner_user_id = ? AND d.owner_provider = ?');
    params.push(query.owner.ownerUserId, query.owner.ownerProvider);
  }
  return { where: conditions.join(' AND '), params };
}

/**
 * 管理対象の文書を、条件に合うものだけ引く。
 *
 * 有効期限の絞り込みを指定した場合は、期限の近い順に並べる。指定しない場合は、新着順に並べる。
 *
 * @param db - D1 データベース。
 * @param query - 引く条件。
 * @returns 該当ページの行、次のページの有無、行ごとのタグ。
 */
export async function listManagedDocuments(
  db: D1Database,
  query: ManagedDocumentQuery,
): Promise<ManagedDocumentPage> {
  const nowIso = query.now.toISOString();
  const scope = buildManagedScope(query);
  const conditions = [scope.where];
  const params: unknown[] = [...scope.params];

  if (query.tag) {
    const tagCondition = buildTagFilterCondition(query.tag, 'd.id');
    conditions.push(tagCondition.sql);
    params.push(...tagCondition.params);
  }

  if (query.expiry === 'approaching') {
    conditions.push('d.expires_at > ? AND d.expires_at <= ?');
    params.push(nowIso, calculateApproachingCutoff(query.now));
  } else if (query.expiry === 'grace') {
    conditions.push('d.expires_at <= ?');
    params.push(nowIso);
  } else if (query.expiry === 'never') {
    conditions.push('d.expires_at IS NULL');
  }

  const where = conditions.join(' AND ');
  const orderBy = query.expiry
    ? 'd.expires_at ASC, d.created_at DESC, d.id'
    : 'd.created_at DESC, d.id';

  const { results } = await db
    .prepare(
      `SELECT
        d.id,
        d.title,
        d.description,
        d.visibility,
        d.status,
        d.expires_at,
        d.created_at,
        d.updated_at,
        d.owner_user_id,
        d.owner_provider,
        d.folder_id,
        fo.slug AS folder_slug,
        fo.title AS folder_title,
        (SELECT COUNT(*) FROM attachments a WHERE a.document_id = d.id) AS attachment_count
      FROM documents d
      LEFT JOIN folders fo ON fo.id = d.folder_id
      WHERE ${where}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?`,
    )
    .bind(...params, query.limit + 1, (query.page - 1) * query.limit)
    .all<ManagedDocumentRow>();
  // 次のページの有無は、1 件多く読んで判定する。総件数は数えない。
  const fetchedRows = results ?? [];
  const hasNext = fetchedRows.length > query.limit;
  const rows = hasNext ? fetchedRows.slice(0, query.limit) : fetchedRows;

  const tagsByDocument = new Map<string, string[]>();
  if (rows.length > 0) {
    const tagResult = await db
      .prepare(
        `SELECT document_id, tag FROM document_tags
        WHERE document_id IN (SELECT value FROM json_each(?))
        ORDER BY tag`,
      )
      .bind(JSON.stringify(rows.map((row) => row.id)))
      .all<{ document_id: string; tag: string }>();
    for (const tagRow of tagResult.results ?? []) {
      const tags = tagsByDocument.get(tagRow.document_id) ?? [];
      tags.push(tagRow.tag);
      tagsByDocument.set(tagRow.document_id, tags);
    }
  }

  return { rows, hasNext, tagsByDocument };
}
