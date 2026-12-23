/**
 * `update_document` ツール。既存の文書の本文、タイトル、メタデータを更新する。
 *
 * @module
 */

import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { Context } from 'hono';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Buffer } from 'node:buffer';
import {
  BYTES_PER_MIB,
  type DocumentVisibility,
  type FolderRecord,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_TOTAL_FILE_SIZE,
  mcpUpdateDocumentBaseSchema,
  mcpUpdateDocumentSchema,
  RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
  RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
  RATE_LIMIT_EXCEEDED_MESSAGE,
  resolveExpiryState,
} from '@patto-md/shared';
import {
  processAndUploadMcpImages,
  formatImageWarnings,
  isAssetReferenced,
  replaceMarkdownAssetPaths,
  resolvePublicUrl,
  rollbackUploadedR2Objects,
  type AssetPathMapping,
  type AssetPathReplacementResult,
  type ProcessMcpImageItem,
  type ProcessedMcpAttachmentRecord,
} from '../mcp.ts';
import {
  exceedsStoredContentLimit,
  findEditScopeError,
  findFolderPostError,
  findMcpStorageQuotaError,
  REPLACED_CONTENT_TOO_LARGE_MESSAGE,
} from '../tool-checks.ts';
import {
  requireScope,
  stageError,
  type ToolStageResult,
  toolError,
  toolText,
} from '../tool-result.ts';
import { revokeCollabSessions } from '../../../collab/collab-revoke.ts';
import {
  COLLAB_ACTIVE_MESSAGE,
  COLLAB_LEASE_FREE_SQL,
  isCollabLeaseActive,
} from '../../../collab/collab-lease.ts';
import {
  FOLDER_TAG_LIMIT_MESSAGE,
  isFolderTagLimitError,
} from '../../folders/errors.ts';
import { isForeignKeyError } from '../../d1-errors.ts';
import { findFolderById } from '../../folders/read.ts';
import { toSingleLine } from '../mcp-format.ts';
import { UPDATE_GUIDANCE } from '../mcp-guidance.ts';
import {
  buildRevisionStatements,
  discardRevisionObjects,
  prepareRevision,
  resolveRevisionActor,
  type PreparedRevision,
} from '../../documents/document-revisions.ts';
import { hashPasscode } from '../../auth/passcode.ts';
import { parseUserId, safelyGetExecutionCtx } from '../../auth/pat.ts';
import {
  createUniqueR2Key,
  resolveDocumentExpectedPrefix,
} from '../../storage/r2.ts';
import { findReferencedR2Keys } from '../../documents/document-store.ts';
import { discardDetachedOgpImages } from '../../documents/ogp-image.ts';
import { checkRateLimit } from '../../http/rate-limit.ts';
import type {
  AppEnv,
  AuthenticatedDocument,
  PatAuthContext,
} from '../../../types.ts';
import type { McpToolContext } from './context.ts';
import {
  sumAttachmentBytes,
  sumAttachmentRowBytes,
} from '../../storage/storage-quota.ts';
import { isOwnedBy } from '../../auth/ownership.ts';

/**
 * D1 の更新が例外を返した後に、文書が指定の本文キーを指しているかを読み直す。
 *
 * 例外は、更新が確定した後に届くこともある。確定していれば、そのキーの本文は公開中であり削除できない。
 *
 * @param db - D1 のバインディング。
 * @param documentId - 文書 ID。
 * @param contentKey - 更新で書き込んだ本文キー。
 * @returns 指していれば true、指していなければ false、読み直しに失敗した場合は null。
 */
async function confirmContentKey(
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
    console.error('MCP D1 更新後の読み直しエラー:', error);
    return null;
  }
}

/**
 * 更新の対象の文書を読み取り、この利用者が今更新できるかを確かめる。
 *
 * 存在、削除と凍結、有効期限、所有者、編集の範囲、同時編集の貸出、取得後の更新を、この順に確かめる。
 *
 * @param c - 要求のコンテキスト。
 * @param patUser - 解決済みの PAT 利用者。
 * @param id - 文書 ID。
 * @param expectedUpdatedAt - 呼び出し側が取得した時点の更新日時。指定がなければ `undefined`。
 * @returns 更新できる場合は文書の行。できない場合は、そのまま返せるエラーの応答。
 */
async function loadUpdatableDocument(
  c: Context<AppEnv>,
  patUser: PatAuthContext,
  id: string,
  expectedUpdatedAt: string | undefined,
): Promise<ToolStageResult<AuthenticatedDocument>> {
  const doc = await c.env.DB.prepare('SELECT * FROM documents WHERE id = ?')
    .bind(id)
    .first<AuthenticatedDocument>();

  if (!doc || doc.status === 'deleted') {
    return stageError('ドキュメントが見つかりません。');
  }

  if (doc.status === 'suspended') {
    return stageError(
      'このドキュメントは規約違反または通報により凍結されています。',
    );
  }

  // 有効期限を過ぎた文書は、猶予の期間内でも更新できない。日時が不正な文書も、安全側で拒否する。
  const expiryState = resolveExpiryState(doc.expires_at, new Date());
  if (expiryState !== 'permanent' && expiryState !== 'active') {
    return stageError('このドキュメントは有効期限切れです。');
  }

  const parsedUser = parseUserId(patUser.userId);
  if (!parsedUser || !isOwnedBy(doc, parsedUser)) {
    return stageError(
      'このドキュメントの更新権限がありません(所有者が一致しません)。',
    );
  }

  // 編集を保護フォルダに限る設定では、保護フォルダの外の文書は更新できない。
  const updateScopeError = await findEditScopeError(c, doc.folder_id);
  if (updateScopeError) {
    return stageError(updateScopeError);
  }

  // 同時編集中は、本文のキーを変える更新を断る。部屋が基準にした本文を、部屋の外から書き換えさせない。
  if (isCollabLeaseActive(doc.collab_until)) {
    return stageError(COLLAB_ACTIVE_MESSAGE);
  }

  // 取得の後に他の更新があった場合は、保存より前に断る。現在の更新日時は返さず、取得し直させる。
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== doc.updated_at) {
    return stageError(
      'ドキュメントが、取得の後に更新されています。get_document で最新の内容を取得し直し、他の更新を反映してから更新してください。',
    );
  }

  return { ok: true, value: doc };
}

/** 文書の移動先の確認結果。 */
interface FolderMove {
  /** 更新後の文書のフォルダ ID。所属しない場合は `null`。 */
  nextFolderId: string | null;
  /** 移動先として読み取ったフォルダ。移動しない場合と、フォルダから外す場合は `null`。 */
  targetFolder: FolderRecord | null;
}

/**
 * 文書の移動先のフォルダを、R2 への保存より前に確かめる。
 *
 * 保護フォルダの外へは移せない。現在と同じフォルダへは、投稿の権限を確かめない。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 更新の対象の文書。
 * @param requestedFolderId - 要求のフォルダ ID。指定がなければ `undefined`、外す場合は `null`。
 * @returns 移動先の確認結果。移せない場合は、そのまま返せるエラーの応答。
 */
async function resolveFolderMove(
  c: Context<AppEnv>,
  doc: AuthenticatedDocument,
  requestedFolderId: string | null | undefined,
): Promise<ToolStageResult<FolderMove>> {
  // 移動先のフォルダは、R2 への保存より前に確かめる。現在と同じフォルダへは、投稿の権限を確かめない。
  const currentFolderId = doc.folder_id ?? null;
  let nextFolderId = currentFolderId;
  let targetFolder: FolderRecord | null = null;
  if (requestedFolderId !== undefined) {
    nextFolderId = requestedFolderId;
    // 保護フォルダの外へは移せない。
    if (requestedFolderId !== currentFolderId) {
      const moveScopeError = await findEditScopeError(c, requestedFolderId);
      if (moveScopeError) {
        return stageError(moveScopeError);
      }
    }
    if (requestedFolderId !== null && requestedFolderId !== currentFolderId) {
      try {
        targetFolder = await findFolderById(c.env.DB, requestedFolderId);
        if (!targetFolder) {
          return stageError('フォルダが見つかりません。');
        }
        const postError = await findFolderPostError(c, targetFolder);
        if (postError) {
          return stageError(postError);
        }
      } catch (error) {
        console.error('MCP フォルダの移動先の確認エラー:', error);
        return stageError('フォルダの移動先の確認に失敗しました。');
      }
    }
  }

  return { ok: true, value: { nextFolderId, targetFolder } };
}

/** 画像の保存と本文の組み立ての結果。 */
interface PreparedContent {
  /** 画像のパスを置換した後の本文。 */
  finalMarkdown: string;
  /** 本文の置換の結果。警告の表示に使う。 */
  replacement: AssetPathReplacementResult;
  /** 新しい本文の大きさ (バイト)。 */
  contentSize: number;
  /** この要求で保存した画像の R2 キー。失敗した場合に削除する。 */
  uploadedImageKeys: string[];
  /** この要求で追加する添付の記録。 */
  newAttachments: ProcessedMcpAttachmentRecord[];
  /** 新しい本文が参照しない既存の添付。更新で外す。 */
  unusedAttachments: { id: string; r2_key: string; file_size: number }[];
}

/**
 * 画像を保存して本文のパスを置換し、添付と保存容量の上限を確かめる。
 *
 * 失敗した場合は、この要求で保存した画像を削除してから応答を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 更新の対象の文書。
 * @param input - 要求の文書 ID、本文、画像、保存先のプレフィックス、OGP 画像を外すかどうか。
 * @returns 保存と検査を済ませた結果。上限を超える場合は、そのまま返せるエラーの応答。
 */
async function prepareContentAndAttachments(
  c: Context<AppEnv>,
  doc: AuthenticatedDocument,
  input: {
    id: string;
    content: string;
    images: ProcessMcpImageItem[];
    expectedPrefix: string;
    dropsOgpImage: boolean;
  },
): Promise<ToolStageResult<PreparedContent>> {
  const { id, content, images, expectedPrefix, dropsOgpImage } = input;
  let pathMappings: AssetPathMapping[] = [];
  let newAttachments: ProcessedMcpAttachmentRecord[] = [];
  let uploadedImageKeys: string[] = [];

  if (images.length > 0) {
    const uploadResult = await processAndUploadMcpImages(
      c.env.BUCKET,
      images,
      expectedPrefix,
    );

    if (!uploadResult.success) {
      return stageError(uploadResult.error);
    }

    pathMappings = uploadResult.data.pathMappings;
    newAttachments = uploadResult.data.attachmentRecords;
    uploadedImageKeys = uploadResult.data.uploadedR2Keys;
  }

  const replacement = replaceMarkdownAssetPaths(content, pathMappings);
  const finalMarkdown = replacement.content;

  if (exceedsStoredContentLimit(finalMarkdown)) {
    await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
    return stageError(REPLACED_CONTENT_TOO_LARGE_MESSAGE);
  }

  const existingAttachments = await c.env.DB.prepare(
    'SELECT id, r2_key, file_size FROM attachments WHERE document_id = ?',
  )
    .bind(id)
    .all<{ id: string; r2_key: string; file_size: number }>();

  /** 新しい本文が参照しない既存の添付。更新で外す。 */
  const unusedAttachments = (existingAttachments.results ?? []).filter(
    (att) => !isAssetReferenced(finalMarkdown, att.r2_key),
  );
  /** 新しい本文の大きさ (バイト)。 */
  const contentSize = Buffer.byteLength(finalMarkdown, 'utf8');
  /** 更新後も残す既存の添付。 */
  const keptAttachments = (existingAttachments.results ?? []).filter(
    (att) => !unusedAttachments.includes(att),
  );
  const keptBytes = sumAttachmentRowBytes(keptAttachments);

  // 更新後の添付が、Web の更新と同じ件数と合計サイズの上限を超えないようにする。
  // 呼び出しを繰り返すと、上限を超える文書ができる。
  const attachmentCount = keptAttachments.length + newAttachments.length;
  const attachmentBytes = keptBytes + sumAttachmentBytes(newAttachments);
  const attachmentLimitError =
    attachmentCount > MAX_ATTACHMENTS_PER_DOCUMENT
      ? `添付画像は 1 つの文書に ${MAX_ATTACHMENTS_PER_DOCUMENT} 件までです (更新後: ${attachmentCount} 件)。`
      : attachmentBytes > MAX_TOTAL_FILE_SIZE
        ? `添付画像の合計サイズは 1 つの文書に ${MAX_TOTAL_FILE_SIZE / BYTES_PER_MIB}MB までです (更新後: ${(attachmentBytes / BYTES_PER_MIB).toFixed(1)}MB)。`
        : null;
  if (attachmentLimitError) {
    await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
    return stageError(attachmentLimitError);
  }

  // 所有者の使用量から、この文書の以前の分を除き、新しい本文と残す添付と新しい画像を足して確かめる。
  if (doc.owner_user_id && doc.owner_provider) {
    const quotaError = await findMcpStorageQuotaError(
      c.env.DB,
      {
        ownerProvider: doc.owner_provider,
        ownerUserId: doc.owner_user_id,
      },
      {
        documents: 0,
        bytes:
          contentSize +
          keptBytes +
          sumAttachmentBytes(newAttachments) +
          // 外さない OGP 画像は、この文書の以前の分から引き続き使う。
          (dropsOgpImage ? 0 : (doc.ogp_image_size ?? 0)) +
          // 履歴を保存する文書は、置き換える版がリビジョンとして増える。
          (doc.revisions_enabled === 1 ? (doc.content_size ?? 0) : 0),
      },
      id,
    );
    if (quotaError) {
      await rollbackUploadedR2Objects(c.env.BUCKET, uploadedImageKeys);
      return stageError(quotaError);
    }
  }

  return {
    ok: true,
    value: {
      finalMarkdown,
      replacement,
      contentSize,
      uploadedImageKeys,
      newAttachments,
      unusedAttachments,
    },
  };
}

/** 更新の文の組み立てに使う、更新後の値と要求の内容。 */
interface UpdateStatementInput {
  /** 文書 ID。 */
  id: string;
  /** 更新後のタイトル。 */
  nextTitle: string;
  /** 更新後の概要。 */
  nextDescription: string | null;
  /** 更新後の公開範囲。 */
  nextVisibility: DocumentVisibility;
  /** 更新後のパスコードのハッシュ。 */
  nextPasscodeHash: string | null;
  /** 更新後のフォルダ ID。 */
  nextFolderId: string | null;
  /** 新しい本文の R2 キー。 */
  newContentKey: string;
  /** 新しい本文の大きさ (バイト)。 */
  contentSize: number;
  /** 更新日時 (ISO 8601)。 */
  updatedAt: string;
  /** 更新前の OGP 画像のキー。 */
  oldOgpKey: string | null;
  /** OGP 画像を外すかどうか。 */
  dropsOgpImage: boolean;
  /** 更新で外す既存の添付。 */
  unusedAttachments: PreparedContent['unusedAttachments'];
  /** 更新で追加する添付。 */
  newAttachments: ProcessedMcpAttachmentRecord[];
  /** 指定されたタグ。省いた場合は `undefined`。 */
  tags: string[] | undefined;
}

/**
 * 文書の更新で D1 へ流す文を組み立てる。
 *
 * 文書の更新と、その前に置く文は、読み取った後に文書が変更されていれば行を変更しない条件を持つ。
 * 文書の更新の後に置くタグの挿入は、この更新が済んでいることを条件にする。
 *
 * @param db - D1 のバインディング。
 * @param doc - 更新前の文書。
 * @param input - 更新後の値と要求の内容。
 * @returns 種類ごとの文と、変更の有無の条件 (`unchanged`)。
 */
function buildUpdateStatements(
  db: D1Database,
  doc: AuthenticatedDocument,
  input: UpdateStatementInput,
) {
  const {
    id,
    nextTitle,
    nextDescription,
    nextVisibility,
    nextPasscodeHash,
    nextFolderId,
    newContentKey,
    contentSize,
    updatedAt,
    oldOgpKey,
    dropsOgpImage,
    unusedAttachments,
    newAttachments,
    tags,
  } = input;
  // 読み取った後に文書が変更された場合は、どの文も行を変更しない。
  // 有効期限の延長などが付け替えた本文のキーを、古い読み取りで上書きしないためである。
  // 文書の更新は `updated_at` を変えるため、この条件を使う文は文書の更新より前に置く。
  // 文書の更新より後に置く文 (追加するタグの挿入) は、別の条件を使う。
  const unchanged = {
    sql: `EXISTS (
    SELECT 1 FROM documents
    WHERE id = ? AND updated_at = ? AND status = ?
      AND ${COLLAB_LEASE_FREE_SQL}
  )`,
    params: [id, doc.updated_at, doc.status, new Date().toISOString()],
  };

  const updateDocStatement = db
    .prepare(
      `UPDATE documents SET
    title = ?,
    description = ?,
    content_r2_key = ?,
    content_size = ?,
    visibility = ?,
    passcode_hash = ?,
    folder_id = ?,
    updated_at = ?,
    ogp_image_key = ?,
    ogp_image_size = ?
  WHERE id = ? AND ${unchanged.sql}`,
    )
    .bind(
      nextTitle,
      nextDescription,
      newContentKey,
      contentSize,
      nextVisibility,
      nextPasscodeHash,
      nextFolderId,
      updatedAt,
      // 読み取り以降に文書が変わった場合は、上の条件で何も書かれないため、読み取った値を書き戻せる。
      dropsOgpImage ? null : oldOgpKey,
      dropsOgpImage ? 0 : (doc.ogp_image_size ?? 0),
      id,
      ...unchanged.params,
    );

  const deleteUnusedStatements = unusedAttachments.map(({ id: attId }) =>
    db
      .prepare(`DELETE FROM attachments WHERE id = ? AND ${unchanged.sql}`)
      .bind(attId, ...unchanged.params),
  );

  const attachmentStatements = newAttachments.map((att) => {
    return db
      .prepare(
        `INSERT INTO attachments (
      id,
      document_id,
      file_name,
      file_size,
      mime_type,
      r2_key,
      created_at
    ) SELECT ?, ?, ?, ?, ?, ?, ?
    WHERE ${unchanged.sql}`,
      )
      .bind(
        att.id,
        id,
        att.fileName,
        att.fileSize,
        att.mimeType,
        att.r2Key,
        updatedAt,
        ...unchanged.params,
      );
  });

  // タグは、指定した内容で全体を置き換える。順序は、外すタグの削除、文書の更新、追加するタグの挿入とする。
  // 上限の検査は DB のトリガーが行い、文書の所属が変わった後の状態で新しい種類を数える。
  // 外すタグを先に消すため、移動と同時に付け替える場合に、外すタグが移動先の種類に数えられない。
  // 指定に残るタグは消さず、すでに付いているタグは追加しない。上限を下げた後も、今のタグを保てるようにするためである。
  // 追加の条件は、この要求が付け替えた本文のキーが文書に入っていること (この更新が済んでいること) とする。
  const tagDeleteStatements =
    tags === undefined
      ? []
      : [
          db
            .prepare(
              `DELETE FROM document_tags WHERE document_id = ?${
                tags.length > 0
                  ? ` AND tag NOT IN (${tags.map(() => '?').join(', ')})`
                  : ''
              } AND ${unchanged.sql}`,
            )
            .bind(id, ...tags, ...unchanged.params),
        ];
  const tagInsertStatements =
    tags === undefined
      ? []
      : tags.map((tag) =>
          db
            .prepare(
              `INSERT INTO document_tags (document_id, tag, doc_created_at, created_at)
          SELECT ?, ?, (SELECT created_at FROM documents WHERE id = ?), ?
          WHERE EXISTS (
            SELECT 1 FROM documents WHERE id = ? AND content_r2_key = ? AND status = ?
          ) AND NOT EXISTS (
            SELECT 1 FROM document_tags WHERE document_id = ? AND tag = ?
          )`,
            )
            .bind(
              id,
              tag,
              id,
              updatedAt,
              id,
              newContentKey,
              doc.status,
              id,
              tag,
            ),
        );

  return {
    unchanged,
    updateDocStatement,
    deleteUnusedStatements,
    attachmentStatements,
    tagDeleteStatements,
    tagInsertStatements,
  };
}

/** `buildUpdateStatements` が組み立てた文の一式。 */
type UpdateStatements = ReturnType<typeof buildUpdateStatements>;

/** 更新の確定で使う、文と、失敗したときに後始末するキー。 */
interface CommitUpdateInput {
  /** 文書 ID。 */
  id: string;
  /** 更新日時 (ISO 8601)。 */
  updatedAt: string;
  /** 置き換える版の退避。履歴を残さない文書では `null`。 */
  revision: PreparedRevision | null;
  /** D1 へ流す文の一式。 */
  updateStatements: UpdateStatements;
  /** 新しい本文の R2 キー。 */
  newContentKey: string;
  /** 失敗した場合に削除する、この要求で保存したキー。 */
  storedKeys: string[];
  /** 移動先として読み取ったフォルダ。 */
  targetFolder: FolderRecord | null;
}

/**
 * 組み立てた文を D1 へまとめて流し、更新を確定する。
 *
 * 文書の行が変わらなかった場合や、失敗した場合は、保存した R2 のオブジェクトを後始末する。
 * D1 の失敗は、確定した後に届いた可能性があるため、本文のキーを読み直して扱いを分ける。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 更新前の文書。
 * @param input - 文、保存したキー、退避した版。
 * @returns 更新が確定した場合は `null`。失敗した場合は、そのまま返せるエラーの応答。
 */
async function commitUpdate(
  c: Context<AppEnv>,
  doc: AuthenticatedDocument,
  input: CommitUpdateInput,
): Promise<CallToolResult | null> {
  const {
    id,
    updatedAt,
    revision,
    updateStatements,
    newContentKey,
    storedKeys,
    targetFolder,
  } = input;
  try {
    const revisionStatements = revision
      ? buildRevisionStatements(c.env.DB, revision, {
          documentId: id,
          createdAt: updatedAt,
          actor: await resolveRevisionActor(c, {
            provider: doc.owner_provider,
            userId: doc.owner_user_id,
          }),
          via: 'mcp',
          guard: updateStatements.unchanged,
        })
      : [];
    const statements = [
      ...revisionStatements,
      ...updateStatements.deleteUnusedStatements,
      ...updateStatements.attachmentStatements,
      ...updateStatements.tagDeleteStatements,
      updateStatements.updateDocStatement,
      ...updateStatements.tagInsertStatements,
    ];
    const updateIndex =
      revisionStatements.length +
      updateStatements.deleteUnusedStatements.length +
      updateStatements.attachmentStatements.length +
      updateStatements.tagDeleteStatements.length;
    const batchResults = await c.env.DB.batch(statements);
    if (batchResults[updateIndex]?.meta.changes === 0) {
      await rollbackUploadedR2Objects(c.env.BUCKET, storedKeys);
      if (revision) {
        await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
          revision.contentR2Key,
        ]);
      }
      return toolError(
        '他の操作と競合したため、更新を中止しました。再度お試しください。',
      );
    }
  } catch (error) {
    console.error('MCP D1 更新エラー:', error);
    const committed = await confirmContentKey(c.env.DB, id, newContentKey);
    // 確定した後に届いた失敗の可能性があるため、参照の無い本文だけを削除する。
    if (revision) {
      await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
        revision.contentR2Key,
      ]);
    }
    if (committed === false) {
      // 確定した後に別の操作が本文を差し替えた場合は、その操作が画像を引き継いでいる。
      // 参照の無いキーだけを削除し、参照を確かめられなければ削除しない。
      try {
        const referenced = await findReferencedR2Keys(c.env.DB, storedKeys);
        await rollbackUploadedR2Objects(
          c.env.BUCKET,
          storedKeys.filter((key) => !referenced.has(key)),
        );
      } catch (referenceError) {
        console.warn(
          '保存したキーの参照の確認に失敗しました。',
          referenceError,
        );
      }
    }
    if (committed !== true) {
      // 確認の後に移動先のフォルダが削除された場合は、外部キーの違反になる。
      if (targetFolder && isForeignKeyError(error)) {
        return toolError('フォルダが見つかりません。');
      }
      if (isFolderTagLimitError(error)) {
        return toolError(FOLDER_TAG_LIMIT_MESSAGE);
      }
      return toolError('ドキュメント情報の更新に失敗しました。');
    }
  }

  return null;
}

/** 更新の確定後の後始末に使う、更新前の状態。 */
interface CleanupInput {
  /** 置き換えた版の退避。履歴を残さない文書では `null`。 */
  revision: PreparedRevision | null;
  /** 更新前の本文の R2 キー。 */
  oldContentKey: string;
  /** 更新前の OGP 画像のキー。 */
  oldOgpKey: string | null;
  /** OGP 画像を外したかどうか。 */
  dropsOgpImage: boolean;
}

/**
 * 更新が D1 で確定した後に、不要になった R2 のオブジェクトを削除し、同時編集の部屋を閉じる。
 *
 * 更新は確定済みのため、削除の失敗は応答に影響させない。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 更新前の文書。
 * @param input - 更新前の状態と、退避した版。
 */
async function cleanupAfterUpdate(
  c: Context<AppEnv>,
  doc: AuthenticatedDocument,
  input: CleanupInput,
): Promise<void> {
  const { revision, oldContentKey, oldOgpKey, dropsOgpImage } = input;

  // 上限を超えて D1 から外れた古い版の本文と、確定の直前に履歴が無効になって参照されなくなった退避の本文を削除する。
  // どのリビジョンも参照しないキーだけが削除される。失敗は応答に影響しない。
  if (revision) {
    await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
      revision.contentR2Key,
      ...revision.purgedR2Keys,
    ]);
  }

  // 更新は D1 で確定しているため、旧本文の削除の失敗は記録に留める。
  // 削除に失敗した旧本文は、有効期限の無い文書では残り続ける。
  try {
    const referenced = await findReferencedR2Keys(c.env.DB, [oldContentKey]);
    if (!referenced.has(oldContentKey)) {
      await c.env.BUCKET.delete(oldContentKey);
    }
  } catch (error) {
    console.warn('旧本文の削除に失敗しました。', error);
  }

  // 外した OGP 画像の実体を、どの文書も参照していない場合に限って削除する。
  if (dropsOgpImage && oldOgpKey) {
    await discardDetachedOgpImages(c.env.DB, c.env.BUCKET, [oldOgpKey]);
  }

  // 貸出の期限が切れたまま接続が残る部屋は、基準の本文を失うため、部屋を捨てて接続を切る。
  await revokeCollabSessions(c.env, doc, 'changed');
}

/**
 * `update_document` ツールを MCP サーバーへ登録する。
 *
 * ツールの呼び出しから応答までの順序と、D1 の更新の結果ごとの後始末を次の図に示す。
 * 公開中の本文は上書きせず、新しいキーへ保存してから D1 の参照を切り替える。
 * D1 の例外は更新が確定した後にも届くため、本文のキーを読み直して扱いを分ける。
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Client as MCP クライアント
 *   participant Tool as update_document
 *   participant DB as D1
 *   participant R2 as R2
 *   participant Room as 同時編集の部屋
 *   Client->>Tool: 更新の要求
 *   Tool->>Tool: スコープ、回数の上限、入力を検証
 *   Tool->>DB: 文書を読み、更新できるかを確認
 *   Tool->>DB: 移動先のフォルダを確認（移動する場合）
 *   Tool->>Tool: 保護に必要なパスコードの有無を確認
 *   Tool->>R2: 画像を保存（指定された場合）
 *   Tool->>DB: 添付と保存容量の上限を確認
 *   Note over Tool,R2: 上限を超える場合は、保存した画像を削除して中止
 *   Tool->>R2: 本文を新しいキーへ保存
 *   Tool->>R2: 置き換える版を退避（履歴が有効な場合）
 *   Note over Tool,R2: 本文の保存や退避に失敗した場合は、保存したキーを削除して中止
 *   Tool->>DB: 版の追加、添付、タグ、文書の更新をバッチで実行
 *   alt 競合して文書の行が変わらない
 *     Tool->>R2: 保存したキーと、退避した版を削除
 *     Tool-->>Client: 競合のエラー
 *   else 例外が起き、確定していないか確認できない
 *     Tool->>DB: 本文のキーを読み直す
 *     Tool->>R2: 参照の無い退避した版を削除
 *     opt 確定していないと確認できた
 *       Tool->>R2: 参照の無い保存キーを削除
 *     end
 *     Tool-->>Client: 更新の失敗のエラー
 *   else 確定した（例外の後の読み直しで確認した場合を含む）
 *     Tool->>R2: 不要になった旧本文、版、OGP 画像を削除
 *     Tool->>Room: 部屋を閉じる
 *     Tool-->>Client: 更新の結果と画像の警告
 *   end
 * ```
 *
 * @param server - 登録先の MCP サーバー。
 * @param context - 要求のコンテキストと、解決済みの PAT 利用者。
 */
export function registerUpdateDocumentTool(
  server: McpServer,
  { c, patUser }: McpToolContext,
): void {
  server.registerTool(
    'update_document',
    {
      description: `既存のドキュメントの Markdown 本文やタイトル、メタデータを更新します。folderId でフォルダを移し、tags でタグを置き換えられます。自分が所有するドキュメントのみ更新可能です。${UPDATE_GUIDANCE}`,
      inputSchema: mcpUpdateDocumentBaseSchema.shape,
    },
    async (params) => {
      const scopeError = requireScope(patUser, 'documents:write');
      if (scopeError) {
        return scopeError;
      }

      // 保存の回数を、REST と同じ値で利用者ごとに数える。MCP 全体の制限は、書き込みに対して緩い。
      const { allowed } = await checkRateLimit({
        action: 'mcp-update-document',
        key: patUser.userId,
        limit: RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
        windowSeconds: RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
        executionCtx: safelyGetExecutionCtx(c) as ExecutionContext | undefined,
      });
      if (!allowed) {
        return toolError(RATE_LIMIT_EXCEEDED_MESSAGE);
      }

      const parseResult = mcpUpdateDocumentSchema.safeParse(params);
      if (!parseResult.success) {
        return toolError(
          parseResult.error.issues[0]?.message ??
            '入力パラメータの検証に失敗しました。',
        );
      }

      const {
        id,
        content,
        title,
        description,
        visibility,
        passcode,
        images = [],
        folderId: requestedFolderId,
        tags,
        expectedUpdatedAt,
      } = parseResult.data;

      const loaded = await loadUpdatableDocument(
        c,
        patUser,
        id,
        expectedUpdatedAt,
      );
      if (!loaded.ok) {
        return loaded.response;
      }
      const doc = loaded.value;

      const currentFolderId = doc.folder_id ?? null;
      const move = await resolveFolderMove(c, doc, requestedFolderId);
      if (!move.ok) {
        return move.response;
      }
      const { nextFolderId, targetFolder } = move.value;

      const nextTitle = title !== undefined ? title : doc.title;
      const nextDescription =
        description !== undefined ? description || null : doc.description;
      const nextVisibility =
        visibility !== undefined ? visibility : doc.visibility;

      // OGP 画像には題名と説明が描かれている。これらが変わる更新と、保護への切り替えでは、画像を外す。
      // MCP は画像を生成できないため、古い題名の画像を残さない。
      const oldOgpKey = doc.ogp_image_key ?? null;
      const dropsOgpImage =
        oldOgpKey !== null &&
        (nextTitle !== doc.title ||
          nextDescription !== (doc.description || null) ||
          nextVisibility === 'protected');

      // 更新後の公開範囲が protected なら、公開範囲を省いた更新でもパスコードを変える。
      let nextPasscodeHash = doc.passcode_hash;
      if (nextVisibility === 'protected' && passcode) {
        nextPasscodeHash = await hashPasscode(passcode);
      } else if (visibility && visibility !== 'protected') {
        nextPasscodeHash = null;
      }

      // 拒否する要求で画像や本文を保存しないように、保存より前に検査する。
      if (nextVisibility === 'protected' && !nextPasscodeHash) {
        return toolError(
          '公開範囲を protected に設定する場合は、パスコードの指定が必須です。',
        );
      }

      const expectedPrefix = resolveDocumentExpectedPrefix(doc);
      const prepared = await prepareContentAndAttachments(c, doc, {
        id,
        content,
        images,
        expectedPrefix,
        dropsOgpImage,
      });
      if (!prepared.ok) {
        return prepared.response;
      }
      const {
        finalMarkdown,
        replacement,
        contentSize,
        uploadedImageKeys,
        newAttachments,
        unusedAttachments,
      } = prepared.value;

      // 公開中の本文は D1 の更新が確定するまで書き換えない。
      // 新しいキーへ保存し、D1 で参照を切り替える。
      const oldContentKey = doc.content_r2_key;
      const newContentKey = createUniqueR2Key(oldContentKey, expectedPrefix);
      /** 失敗した場合に削除する、この要求で保存したキー。 */
      const storedKeys = [...uploadedImageKeys, newContentKey];

      try {
        await c.env.BUCKET.put(newContentKey, finalMarkdown, {
          httpMetadata: { contentType: 'text/markdown; charset=utf-8' },
        });
      } catch (error) {
        console.error('MCP 本文更新エラー:', error);
        await rollbackUploadedR2Objects(c.env.BUCKET, storedKeys);
        return toolError('Markdown 本文の更新に失敗しました。');
      }

      const updatedAt = new Date().toISOString();

      // 置き換える現行の版を、リビジョンとして退避する。
      // 文書が更新されない場合は、リビジョンも追加しない。
      let revision: PreparedRevision | null = null;
      try {
        // 履歴の保存が無効な文書は、置き換える版を残さない。
        revision =
          doc.revisions_enabled === 1
            ? await prepareRevision(c.env.DB, c.env.BUCKET, doc, expectedPrefix)
            : null;
      } catch (error) {
        console.error('MCP 更新前の版の退避エラー:', error);
        await rollbackUploadedR2Objects(c.env.BUCKET, storedKeys);
        return toolError('更新前の版の退避に失敗しました。');
      }

      const updateStatements = buildUpdateStatements(c.env.DB, doc, {
        id,
        nextTitle,
        nextDescription,
        nextVisibility,
        nextPasscodeHash,
        nextFolderId,
        newContentKey,
        contentSize,
        updatedAt,
        oldOgpKey,
        dropsOgpImage,
        unusedAttachments,
        newAttachments,
        tags,
      });

      const commitError = await commitUpdate(c, doc, {
        id,
        updatedAt,
        revision,
        updateStatements,
        newContentKey,
        storedKeys,
        targetFolder,
      });
      if (commitError) {
        return commitError;
      }

      await cleanupAfterUpdate(c, doc, {
        revision,
        oldContentKey,
        oldOgpKey,
        dropsOgpImage,
      });

      const publicUrl = resolvePublicUrl(c.req.url, c.env.FRONTEND_ORIGIN, id);

      return toolText(
        [
          'ドキュメントを正常に更新しました。',
          '',
          `- タイトル: ${nextTitle}`,
          `- 公開URL: ${publicUrl}`,
          `- 更新日時: ${updatedAt}`,
          requestedFolderId === undefined
            ? null
            : requestedFolderId === null
              ? currentFolderId === null
                ? '- フォルダ: なし (変更なし)'
                : '- フォルダ: なし (フォルダから外しました)'
              : targetFolder
                ? `- フォルダ: ${toSingleLine(targetFolder.title)} (ID: ${targetFolder.id})`
                : `- フォルダ: ID ${requestedFolderId} (変更なし)`,
          tags === undefined
            ? null
            : `- タグ: ${tags.length > 0 ? tags.join(', ') : 'なし'}`,
          ...formatImageWarnings(replacement),
        ]
          .filter((line) => line !== null)
          .join('\n'),
      );
    },
  );
}
