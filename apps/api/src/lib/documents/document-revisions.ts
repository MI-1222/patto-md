/**
 * 文書のリビジョン履歴 (更新で置き換えられた直前の版) の保存と整理。
 *
 * 更新の前に、現行の本文を、文書と同じ有効期限のプレフィックスの下へコピーして残す。
 * 本文のコピーは D1 の更新の前に行い、行の追加と古い版の削除は、文書の更新と同じバッチで確定する。
 * R2 と D1 はまとめて確定できないため、確定の失敗でコピーが残る場合に備えて、
 * 参照の無いコピーだけを後から削除する。
 *
 * @module
 */

import {
  MAX_DOCUMENT_REVISIONS,
  extractExpirationPrefix,
  type DocumentRevisionSource,
  type OwnerProvider,
} from '@patto-md/shared';
import type { Context } from 'hono';
import type { AppEnv } from '../../types.ts';
import { parseUserId } from '../auth/pat.ts';
import { copyR2Object } from '../storage/r2.ts';
import { resolveSessionUser } from '../auth/request-user.ts';

/** リビジョンを作った更新の実行者。トークンだけで更新した場合は `null`。 */
export type RevisionActor = {
  /** 認証プロバイダ。 */
  provider: OwnerProvider;
  /** プロバイダ側のユーザー ID。 */
  providerUserId: string;
} | null;

/** 退避の準備を終えたリビジョン。D1 の確定の前に作る。 */
export interface PreparedRevision {
  /** リビジョンの識別子(UUID)。 */
  id: string;
  /** 文書ごとの通し番号。 */
  revisionNumber: number;
  /** 退避した本文の R2 キー。 */
  contentR2Key: string;
  /** 置き換えられる版のタイトル。 */
  title: string;
  /** 置き換えられる版の本文の大きさ (バイト)。保存容量の集計に使う。 */
  contentSize: number;
  /** 上限を超えるため、確定と同時に D1 から削除する古い版の本文の R2 キー。 */
  purgedR2Keys: string[];
}

/** 退避の対象の文書。 */
export interface RevisionSourceDocument {
  /** 文書 ID。 */
  id: string;
  /** 置き換えられる版のタイトル。 */
  title: string;
  /** 置き換えられる版の本文の R2 キー。 */
  content_r2_key: string;
  /** 置き換えられる版の本文の大きさ (バイト)。取得していない場合は 0 と数える。 */
  content_size?: number;
}

/** 書き込みを許す条件を表す SQL。`unchanged` と同じく、バッチの各文に付ける。 */
export interface RevisionGuard {
  /** 条件の SQL。 */
  sql: string;
  /** `?` の順に束縛する値。 */
  params: (string | number)[];
}

/**
 * リビジョンの本文を置く R2 キーを作る。
 *
 * 識別子を含めるのは、並行した要求が同じ番号を採った場合に、一方の後始末が他方の実体を消さないようにするためである。
 * `uploads/` の下に置かないため、`isValidR2Key` を通らず、利用者が登録するキーとしては使えない。
 *
 * @param prefix - 文書と同じ有効期限のプレフィックス (`exp-7d/` など)。
 * @param documentId - 文書 ID。
 * @param revisionNumber - リビジョンの通し番号。
 * @returns リビジョンの本文の R2 キー。
 */
export function buildRevisionR2Key(
  prefix: string,
  documentId: string,
  revisionNumber: number,
): string {
  return `${prefix}revisions/${documentId}/${revisionNumber}-${crypto.randomUUID()}.md`;
}

/**
 * 有効期限の変更で、リビジョンの本文を移す先のキーを決める。
 *
 * プレフィックスが変わる場合は、毎回新しい識別子を持つキーにする。
 * プレフィックスが同じ場合は同じキーを返し、呼び出し側が再 PUT で起算日を更新する。
 *
 * @param oldKey - 現在の R2 キー。
 * @param newPrefix - 変更後のプレフィックス。
 * @param documentId - 文書 ID。
 * @param revisionNumber - リビジョンの通し番号。
 * @returns 移動先のキー。
 */
export function relocateRevisionR2Key(
  oldKey: string,
  newPrefix: string,
  documentId: string,
  revisionNumber: number,
): string {
  return extractExpirationPrefix(oldKey) === newPrefix
    ? oldKey
    : buildRevisionR2Key(newPrefix, documentId, revisionNumber);
}

/**
 * 実行した利用者を、リビジョンの記録用に解決する。
 *
 * PAT (MCP ではアクセストークンを含む) で認可された場合はトークンの持ち主、そうでなく、ログイン中の利用者が文書の所有者である場合はその利用者とする。
 * 編集用や更新用のトークンだけで更新した場合は `null` とする。
 *
 * @param c - Hono コンテキスト。
 * @param owner - 文書の所有者。
 * @returns 実行者。
 */
export async function resolveRevisionActor(
  c: Context<AppEnv>,
  owner: { provider: OwnerProvider | null; userId: string | null },
): Promise<RevisionActor> {
  const patUser = c.get('patUser');
  if (patUser) {
    return parseUserId(patUser.userId);
  }
  if (!owner.provider || !owner.userId) {
    return null;
  }
  try {
    const sessionUser = await resolveSessionUser(c);
    if (
      sessionUser &&
      sessionUser.provider === owner.provider &&
      sessionUser.providerUserId === owner.userId
    ) {
      return {
        provider: sessionUser.provider,
        providerUserId: sessionUser.providerUserId,
      };
    }
  } catch (error) {
    console.warn('リビジョンの実行者のセッションの解決に失敗しました。', error);
  }
  return null;
}

/**
 * 現行の本文を、リビジョンとして R2 へ退避する準備をする。
 *
 * 次の通し番号を求め、本文をコピーし、上限を超えて削除する古い版を調べる。
 * D1 は変更しない。呼び出し側が、文書の更新と同じバッチに `buildRevisionStatements` の文を含めて確定する。
 * 退避する本文が R2 に無い場合は、残せる版が無いため `null` を返す。
 *
 * @param db - D1 データベース。
 * @param bucket - R2 バケット。
 * @param document - 置き換えられる版の文書。
 * @param prefix - 文書と同じ有効期限のプレフィックス。
 * @returns 準備したリビジョン。本文が無い場合は `null`。
 * @throws {Error} D1 または R2 の操作に失敗した場合。
 */
export async function prepareRevision(
  db: D1Database,
  bucket: R2Bucket,
  document: RevisionSourceDocument,
  prefix: string,
): Promise<PreparedRevision | null> {
  const latest = await db
    .prepare(
      'SELECT MAX(revision_number) AS latest FROM document_revisions WHERE document_id = ?',
    )
    .bind(document.id)
    .first<{ latest: number | null }>();
  const revisionNumber = (latest?.latest ?? 0) + 1;

  const contentR2Key = buildRevisionR2Key(prefix, document.id, revisionNumber);
  let copied: boolean;
  try {
    copied = await copyR2Object(bucket, document.content_r2_key, contentR2Key);
  } catch (error) {
    // 書き込みの後に失敗を受け取った場合に備えて、コピー先を削除する。
    await discardRevisionObjects(db, bucket, [contentR2Key]);
    throw error;
  }
  if (!copied) {
    return null;
  }

  try {
    const { results } = await db
      .prepare(
        `SELECT content_r2_key FROM document_revisions
        WHERE document_id = ? AND revision_number <= ?`,
      )
      .bind(document.id, revisionNumber - MAX_DOCUMENT_REVISIONS)
      .all<{ content_r2_key: string }>();

    return {
      id: crypto.randomUUID(),
      revisionNumber,
      contentR2Key,
      title: document.title,
      contentSize: document.content_size ?? 0,
      purgedR2Keys: results.map((row) => row.content_r2_key),
    };
  } catch (error) {
    await discardRevisionObjects(db, bucket, [contentR2Key]);
    throw error;
  }
}

/**
 * 文書で履歴の保存が有効なことを表す条件。`?` には文書 ID を束縛する。
 *
 * 退避の準備の後に設定が無効へ変わった場合に、履歴を削除した文書へ行が加わらないようにする。
 */
const REVISIONS_ENABLED_SQL = `EXISTS (
  SELECT 1 FROM documents WHERE id = ? AND revisions_enabled = 1
)`;

/**
 * リビジョンの追加と、上限を超えた古い版の削除を行う D1 の文を作る。
 *
 * 文書の更新と同じバッチの、文書の更新より前に置く。
 * `guard` が偽の場合と、文書の履歴の保存が無効な場合は、どちらの文も行を変更しない。
 * 呼び出し側は、文書の読み取りで履歴の保存が有効な場合に限って、退避の準備をする。
 *
 * @param db - D1 データベース。
 * @param prepared - `prepareRevision` が返したリビジョン。
 * @param params - 追加する行の内容。
 * @param params.documentId - 文書 ID。
 * @param params.createdAt - 更新の日時 (ISO 8601 の文字列)。
 * @param params.actor - 更新の実行者。
 * @param params.via - 更新の経路。
 * @param params.guard - 書き込みを許す条件。
 * @returns バッチに含める文。
 */
export function buildRevisionStatements(
  db: D1Database,
  prepared: PreparedRevision,
  params: {
    documentId: string;
    createdAt: string;
    actor: RevisionActor;
    via: DocumentRevisionSource;
    guard: RevisionGuard;
  },
): D1PreparedStatement[] {
  const { documentId, createdAt, actor, via, guard } = params;
  return [
    db
      .prepare(
        `INSERT INTO document_revisions (
          id,
          document_id,
          revision_number,
          title,
          content_r2_key,
          content_size,
          created_at,
          created_by_user_id,
          created_by_provider,
          created_via
        ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ${guard.sql} AND ${REVISIONS_ENABLED_SQL}`,
      )
      .bind(
        prepared.id,
        documentId,
        prepared.revisionNumber,
        prepared.title,
        prepared.contentR2Key,
        prepared.contentSize,
        createdAt,
        actor?.providerUserId ?? null,
        actor?.provider ?? null,
        via,
        ...guard.params,
        documentId,
      ),
    db
      .prepare(
        `DELETE FROM document_revisions
        WHERE document_id = ? AND revision_number <= ? AND ${guard.sql}
          AND ${REVISIONS_ENABLED_SQL}`,
      )
      .bind(
        documentId,
        prepared.revisionNumber - MAX_DOCUMENT_REVISIONS,
        ...guard.params,
        documentId,
      ),
  ];
}

/**
 * どのリビジョンも参照していない R2 キーだけを削除する。
 *
 * 確定の失敗で残ったコピー、確定の直前に履歴が無効になって行が入らなかったコピー、
 * 上限を超えて D1 から外れた古い版に使う。
 * 参照を確かめられない場合は、削除せずに残す。失敗は記録に留め、呼び出し側へ送出しない。
 *
 * @param db - D1 データベース。
 * @param bucket - R2 バケット。
 * @param keys - 削除を試みる R2 キー。
 */
export async function discardRevisionObjects(
  db: D1Database,
  bucket: R2Bucket,
  keys: string[],
): Promise<void> {
  if (keys.length === 0) {
    return;
  }
  try {
    const referenced = await findReferencedRevisionKeys(db, keys);
    const deletions = await Promise.allSettled(
      keys
        .filter((key) => !referenced.has(key))
        .map((key) => bucket.delete(key)),
    );
    const failure = deletions.find((result) => result.status === 'rejected');
    if (failure) {
      throw failure.reason;
    }
  } catch (error) {
    console.warn('リビジョンの本文の削除に失敗しました。', error);
  }
}

/**
 * 指定した R2 キーのうち、いずれかのリビジョンが参照しているものを返す。
 *
 * @param db - D1 データベース。
 * @param keys - 調べる R2 キー。
 * @returns 参照されているキーの集合。
 */
export async function findReferencedRevisionKeys(
  db: D1Database,
  keys: string[],
): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      `SELECT content_r2_key FROM document_revisions
      WHERE content_r2_key IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(keys))
    .all<{ content_r2_key: string }>();
  return new Set(results.map((row) => row.content_r2_key));
}
