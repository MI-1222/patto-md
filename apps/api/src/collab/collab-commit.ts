/**
 * 同時編集の部屋が、確定した本文を文書として保存する処理。
 *
 * 既存の更新 (`PUT /api/documents/:id`) と同じ規則で、本文を新しい R2 キーへ書き、D1 の文書を更新する。
 * 保存容量の確認、リビジョンの退避、置き換えられた本文と OGP 画像の削除を含む。
 * 部屋が基準にした本文 (`baseContentKey`) から文書の本文が変わっている場合は、何も書き込まずに `conflict` を返す。
 * 添付、公開範囲、パスコードは変更しない。
 *
 * @module
 */

import { MAX_SINGLE_FILE_SIZE } from '@patto-md/shared';
import type { AuthenticatedDocument } from '../types.ts';
import {
  buildRevisionStatements,
  discardRevisionObjects,
  prepareRevision,
  type PreparedRevision,
  type RevisionActor,
} from '../lib/documents/document-revisions.ts';
import { findReferencedR2Keys } from '../lib/documents/document-store.ts';
import { discardDetachedOgpImages } from '../lib/documents/ogp-image.ts';
import {
  createUniqueR2Key,
  resolveDocumentExpectedPrefix,
} from '../lib/storage/r2.ts';
import { checkOwnerStorageQuota } from '../lib/storage/storage-quota.ts';

/** 確定保存に使う、環境のバインディング。 */
export interface CollabCommitEnv {
  DB: D1Database;
  BUCKET: R2Bucket;
}

/** 確定保存の入力。 */
export interface CollabCommitInput {
  /** 対象の文書の識別子。 */
  documentId: string;
  /** 部屋が基準にした、文書の本文の R2 キー。 */
  baseContentKey: string;
  /** 確定する Markdown の本文。 */
  markdown: string;
  /** 新しい題名。`null` なら、現在の題名を保つ。 */
  title: string | null;
  /**
   * 新しい概要。`undefined` なら現在の概要を保ち、`null` なら概要を外す。
   * 概要は本文の冒頭から作る値のため、本文の冒頭が変わる場合は、呼び出し側が渡す。
   */
  description?: string | null;
  /** 置き換えられる版を、リビジョンとして残すか。 */
  createRevision: boolean;
  /** リビジョンを作った実行者。分からない場合は `null`。 */
  actor: RevisionActor;
}

/** 確定保存の結果。 */
export type CollabCommitResult =
  /** 保存に成功。新しい版の日時と、本文の R2 キー。 */
  | { status: 'committed'; updatedAt: string; contentKey: string }
  /** 文書の本文が部屋の外で更新された。何も書き込んでいない。 */
  | { status: 'conflict' }
  /** 文書が削除、凍結、期限切れで、保存できない。 */
  | { status: 'gone' }
  /** 保存容量の上限を超える。 */
  | { status: 'quota'; message: string }
  /** 本文が大きすぎて保存できない。 */
  | { status: 'too-large' };

/** 確定保存で読む、文書の列の型。 */
type CommitTarget = Pick<
  AuthenticatedDocument,
  | 'id'
  | 'title'
  | 'description'
  | 'content_r2_key'
  | 'status'
  | 'expires_at'
  | 'owner_user_id'
  | 'owner_provider'
  | 'revisions_enabled'
  | 'content_size'
  | 'ogp_image_key'
  | 'ogp_image_size'
  | 'created_at'
  | 'updated_at'
>;

/** 確定保存で読む、文書の列。 */
const DOCUMENT_COLUMNS = `id, title, description, content_r2_key, status, expires_at,
  owner_user_id, owner_provider, revisions_enabled, content_size,
  ogp_image_key, ogp_image_size, created_at, updated_at`;

/**
 * 同時編集で確定した本文を、文書として保存する。
 *
 * 保存の判定と、R2 の後始末の流れは次のとおり。角の丸いノードは戻り値の `status` を示す。
 *
 * ```mermaid
 * flowchart TD
 *   Read["文書を読む"] --> Check["書き込みの前に順に確認<br>（文書の状態、基準のキー、<br>本文の大きさ、保存容量）"]
 *   Check -- "削除、凍結、期限切れ" --> Gone(["gone"])
 *   Check -- "本文のキーが基準と違う" --> Conflict(["conflict"])
 *   Check -- "本文が大きすぎる" --> TooLarge(["too-large"])
 *   Check -- "所有者の容量を超える" --> Over(["quota"])
 *   Check -- "通過" --> Put["新しいキーで R2 へ書き込み<br>必要なら置き換える版を退避"]
 *   Put --> Batch["条件付きで D1 を更新<br>（基準のキーと公開状態を再確認）"]
 *   Batch -- "更新した" --> Cleanup["古い本文、超過した版、<br>外れた OGP 画像を削除"]
 *   Cleanup --> Committed(["committed"])
 *   Batch -- "0件" --> Undo["書いた本文と退避を削除して<br>文書を読み直す"]
 *   Undo -- "削除、凍結、期限切れ" --> Gone
 *   Undo -- "それ以外" --> Conflict
 *   Batch -- "例外" --> Rethrow["参照が無いと分かる分を削除して<br>例外を送出"]
 * ```
 *
 * @param env - D1 と R2 のバインディング。
 * @param input - 確定する内容。
 * @returns 保存の結果。
 * @throws {Error} D1 または R2 の操作に失敗した場合。呼び出し側は、再試行する。
 */
export async function commitCollabContent(
  env: CollabCommitEnv,
  input: CollabCommitInput,
): Promise<CollabCommitResult> {
  const doc = await env.DB.prepare(
    `SELECT ${DOCUMENT_COLUMNS} FROM documents WHERE id = ? LIMIT 1`,
  )
    .bind(input.documentId)
    .first<CommitTarget>();

  if (
    !doc ||
    doc.status !== 'published' ||
    (doc.expires_at !== null && doc.expires_at <= new Date().toISOString())
  ) {
    return { status: 'gone' };
  }
  if (doc.content_r2_key !== input.baseContentKey) {
    return { status: 'conflict' };
  }

  const body = new TextEncoder().encode(input.markdown);
  if (body.byteLength > MAX_SINGLE_FILE_SIZE) {
    return { status: 'too-large' };
  }

  const title = input.title ?? doc.title;
  const description =
    input.description === undefined ? doc.description : input.description;
  // 題名か概要が変わると、既存の OGP 画像と食い違うため、画像を外す。
  const dropsOgpImage =
    doc.ogp_image_key !== null &&
    (title !== doc.title || description !== doc.description);
  const keptOgpSize = dropsOgpImage ? 0 : (doc.ogp_image_size ?? 0);

  if (doc.owner_user_id && doc.owner_provider) {
    const attachments = await env.DB.prepare(
      'SELECT COALESCE(SUM(file_size), 0) AS total FROM attachments WHERE document_id = ?',
    )
      .bind(doc.id)
      .first<{ total: number }>();
    const willRevise = input.createRevision && doc.revisions_enabled === 1;
    const violation = await checkOwnerStorageQuota(
      env.DB,
      { ownerProvider: doc.owner_provider, ownerUserId: doc.owner_user_id },
      {
        documents: 0,
        bytes:
          body.byteLength +
          Number(attachments?.total ?? 0) +
          keptOgpSize +
          (willRevise ? (doc.content_size ?? 0) : 0),
      },
      doc.id,
    );
    if (violation) {
      return { status: 'quota', message: violation };
    }
  }

  const prefix = resolveDocumentExpectedPrefix(doc);
  const newKey = createUniqueR2Key(doc.content_r2_key, prefix);
  await env.BUCKET.put(newKey, body, {
    httpMetadata: { contentType: 'text/markdown' },
  });

  let revision: PreparedRevision | null = null;
  try {
    revision =
      input.createRevision && doc.revisions_enabled === 1
        ? await prepareRevision(env.DB, env.BUCKET, doc, prefix)
        : null;
  } catch (error) {
    await env.BUCKET.delete(newKey);
    throw error;
  }

  // 部屋の基準にした本文から変わっていないことを、書き込みの条件にする。
  // 題名やフォルダなど、本文を変えない更新は、`updated_at` を変えても衝突にしない。
  const guard = {
    sql: `EXISTS (
      SELECT 1 FROM documents
      WHERE id = ? AND content_r2_key = ? AND status = 'published'
        AND (expires_at IS NULL OR expires_at > ?)
    )`,
    params: [doc.id, input.baseContentKey, new Date().toISOString()],
  };
  const updatedAt = new Date().toISOString();
  const documentStatement = env.DB.prepare(
    `UPDATE documents
    SET title = ?,
        description = ?,
        content_r2_key = ?,
        updated_at = ?,
        content_size = ?,
        ogp_image_key = ?,
        ogp_image_size = ?
    WHERE id = ? AND ${guard.sql}`,
  ).bind(
    title,
    description,
    newKey,
    updatedAt,
    body.byteLength,
    dropsOgpImage ? null : doc.ogp_image_key,
    keptOgpSize,
    doc.id,
    ...guard.params,
  );

  try {
    const results = await env.DB.batch([
      ...(revision
        ? buildRevisionStatements(env.DB, revision, {
            documentId: doc.id,
            createdAt: updatedAt,
            actor: input.actor,
            // 履歴の経路の種類に同時編集は無く、API の更新と同じ扱いにする。
            via: 'api',
            guard: { sql: guard.sql, params: guard.params },
          })
        : []),
      documentStatement,
    ]);
    if (results.at(-1)?.meta.changes === 0) {
      // どの文も書き込まれていない。書いた本文と退避の本文を、参照が無いものとして削除する。
      await env.BUCKET.delete(newKey);
      if (revision) {
        await discardRevisionObjects(env.DB, env.BUCKET, [
          revision.contentR2Key,
        ]);
      }
      // 原因が、文書の更新か、削除や期限切れかを読み直して分ける。
      const current = await env.DB.prepare(
        'SELECT status, expires_at FROM documents WHERE id = ?',
      )
        .bind(doc.id)
        .first<{ status: string; expires_at: string | null }>();
      const isGone =
        !current ||
        current.status !== 'published' ||
        (current.expires_at !== null &&
          current.expires_at <= new Date().toISOString());
      return { status: isGone ? 'gone' : 'conflict' };
    }
  } catch (error) {
    // 確定した後に届いた失敗の可能性があるため、参照の無い退避の本文だけを削除する。
    if (revision) {
      await discardRevisionObjects(env.DB, env.BUCKET, [revision.contentR2Key]);
    }
    // 確定していない場合は、書いた本文が参照されないまま残るため削除する。確かめられない場合は残す。
    const committed = await readsContentKey(env.DB, doc.id, newKey);
    if (committed === false) {
      await env.BUCKET.delete(newKey);
    }
    throw error;
  }

  // 置き換えられた本文と、上限を超えた古い版、外れた OGP 画像を削除する。失敗は保存の結果に影響しない。
  await discardRevisionObjects(env.DB, env.BUCKET, [
    ...(await withoutDocumentReferences(env.DB, [doc.content_r2_key])),
    ...(revision?.purgedR2Keys ?? []),
  ]);
  if (dropsOgpImage && doc.ogp_image_key) {
    await discardDetachedOgpImages(env.DB, env.BUCKET, [doc.ogp_image_key]);
  }
  return { status: 'committed', updatedAt, contentKey: newKey };
}

/**
 * D1 の更新が例外を返した後に、文書が指定の本文キーを指しているかを読み直す。
 *
 * @returns 指していれば `true`、指していなければ `false`、読み直しに失敗した場合は `null`。
 */
async function readsContentKey(
  db: D1Database,
  documentId: string,
  contentKey: string,
): Promise<boolean | null> {
  try {
    const current = await db
      .prepare('SELECT content_r2_key FROM documents WHERE id = ?')
      .bind(documentId)
      .first<{ content_r2_key: string }>();
    return current?.content_r2_key === contentKey;
  } catch (error) {
    console.error('同時編集の確定後の読み直しに失敗しました。', error);
    return null;
  }
}

/**
 * R2 キーのうち、文書、添付、OGP 画像のいずれからも参照されていないものを返す。
 * 参照を確かめられない場合は、削除しないよう空にする。
 */
async function withoutDocumentReferences(
  db: D1Database,
  keys: string[],
): Promise<string[]> {
  try {
    const referenced = await findReferencedR2Keys(db, keys);
    return keys.filter((key) => !referenced.has(key));
  } catch (error) {
    console.warn('置き換えられた本文の参照の確認に失敗しました。', error);
    return [];
  }
}
