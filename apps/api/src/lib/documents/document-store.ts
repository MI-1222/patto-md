import {
  type DocumentVisibility,
  type ExpirationPreset,
  type OwnerProvider,
  generateCapabilityToken,
  hashToken,
  isValidPasscodeLength,
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
} from '@patto-md/shared';
import { calculateExpiresAt } from './date.ts';
import { hashPasscode } from '../auth/passcode.ts';
import { generateSlug } from './slug.ts';

/** ドキュメント登録時の添付ファイル情報。 */
export interface CreateDocumentAttachmentItem {
  /** 添付ファイルID(UUID)。 */
  id: string;
  /** 元ファイル名。 */
  fileName: string;
  /** ファイルサイズ(バイト)。 */
  fileSize: number;
  /** MIMEタイプ。 */
  mimeType: string;
  /** R2オブジェクトキー。 */
  r2Key: string;
}

/** ドキュメント永続化の入力パラメータ。 */
export interface CreateDocumentInput {
  /** ドキュメントタイトル。 */
  title: string;
  /** 本文抜粋・要約(任意)。 */
  description?: string | null;
  /** R2上のMarkdown本文キー。 */
  contentR2Key: string;
  /** 本文の大きさ (バイト)。保存容量の集計に使う。省略時は 0。 */
  contentSize?: number;
  /** 有効期限プリセット。 */
  expiration: ExpirationPreset;
  /** 公開範囲(省略時は 'public')。 */
  visibility?: DocumentVisibility;
  /**
   * 保護時のパスコード(平文、任意)。
   * 受け取った値のまま長さを検査してハッシュ化するため、入力のスキーマで前後の空白を除いた値を渡す。
   */
  passcode?: string;
  /** オーナーユーザーID(任意)。 */
  ownerUserId?: string | null;
  /** オーナープロバイダ(任意)。 */
  ownerProvider?: OwnerProvider | null;
  /** 添付ファイル一覧(省略時は空配列)。 */
  attachments?: CreateDocumentAttachmentItem[];
  /** 所属させるフォルダの ID(省略時は所属しない)。存在の確認と投稿の可否は、呼び出し側が済ませる。 */
  folderId?: string | null;
  /** 付けるタグ(省略時は付けない)。検証と正規化の済んだ値を渡す。 */
  tags?: string[];
  /** OGP 画像 (省略時は無し)。実体と型の検査は、呼び出し側が済ませる。 */
  ogpImage?: { r2Key: string; fileSize: number };
  /** 作成日時(ISO 8601、省略時は現在日時)。 */
  createdAt?: string;
}

/** ドキュメント永続化の実行結果。 */
export interface CreateDocumentResult {
  /** 発行されたドキュメントID(Slug)。 */
  slug: string;
  /** 編集用ケイパビリティトークン(平文)。 */
  editToken: string;
  /** 更新用ケイパビリティトークン(平文)。 */
  modifyToken: string;
  /** 作成日時(ISO 8601文字列)。 */
  createdAt: string;
  /** 更新日時(ISO 8601文字列)。 */
  updatedAt: string;
  /** 有効期限日時(ISO 8601文字列、無期限時は null)。 */
  expiresAt: string | null;
}

/** Slug の衝突による採番失敗エラー。 */
export class SlugCollisionError extends Error {
  constructor(message = 'ドキュメント識別子の採番に失敗しました。') {
    super(message);
    this.name = 'SlugCollisionError';
  }
}

/** 添付ファイル ID が、登録済みか同じ要求内の ID と重複した場合のエラー。 */
export class DuplicateAttachmentIdError extends Error {
  constructor(message = '添付ファイルのIDが重複しています。') {
    super(message);
    this.name = 'DuplicateAttachmentIdError';
  }
}

/** R2 キーが、他の文書に参照されている場合のエラー。 */
export class R2KeyInUseError extends Error {
  constructor(
    message = '指定されたストレージキーは、他のドキュメントで使用されています。',
  ) {
    super(message);
    this.name = 'R2KeyInUseError';
  }
}

/**
 * 指定の文書以外が、いずれの R2 キーも参照していないことを表す SQL の条件を組み立てる。
 *
 * 確認と書き込みの間に他の要求が割り込まないように、書き込む文の `WHERE` に含めて使う。
 * 同じバッチのすべての文に付けると、条件が偽の場合はどの文も行を変更しない。
 * 削除済みや期限切れの文書の参照も対象とする。
 *
 * @param documentId 書き込み対象の文書 ID。この文書自身の参照は除く。
 * @param r2Keys 本文、添付、OGP 画像の R2 キー。束縛数の上限を避けるため、JSON 配列 1 つにまとめて渡す。
 * @returns 条件の SQL と、`?` の順に束縛する値。
 */
export function buildR2KeysUnusedCondition(
  documentId: string,
  r2Keys: string[],
): { sql: string; params: string[] } {
  const keys = JSON.stringify(r2Keys);

  return {
    sql: `NOT EXISTS (
      SELECT 1 FROM documents
      WHERE content_r2_key IN (SELECT value FROM json_each(?)) AND id <> ?
      UNION ALL
      SELECT 1 FROM attachments
      WHERE r2_key IN (SELECT value FROM json_each(?)) AND document_id <> ?
      UNION ALL
      SELECT 1 FROM documents
      WHERE ogp_image_key IN (SELECT value FROM json_each(?)) AND id <> ?
    )`,
    params: [keys, documentId, keys, documentId, keys, documentId],
  };
}

/**
 * 指定した R2 キーのうち、いずれかの文書が参照しているものを返す。
 *
 * 本文、添付、OGP 画像を調べ、削除済みや期限切れの文書の参照も含める。
 * 実体を削除する前の確認に使う。
 *
 * @param db D1データベースインスタンス。
 * @param r2Keys 調べる R2 キー。
 * @returns 参照されているキーの集合。
 */
export async function findReferencedR2Keys(
  db: D1Database,
  r2Keys: string[],
): Promise<Set<string>> {
  const keys = JSON.stringify(r2Keys);
  const { results } = await db
    .prepare(
      `SELECT content_r2_key AS r2_key FROM documents
      WHERE content_r2_key IN (SELECT value FROM json_each(?))
      UNION
      SELECT r2_key FROM attachments
      WHERE r2_key IN (SELECT value FROM json_each(?))
      UNION
      SELECT ogp_image_key AS r2_key FROM documents
      WHERE ogp_image_key IN (SELECT value FROM json_each(?))`,
    )
    .bind(keys, keys, keys)
    .all<{ r2_key: string }>();

  return new Set(results.map((row) => row.r2_key));
}

/** Slug が衝突する場合の、最大の試行回数 (初回を含む)。 */
export const MAX_SLUG_COLLISION_RETRIES = 3;

/**
 * ドキュメントおよび添付ファイルのメタデータを D1 へ永続化する。
 *
 * Slug の衝突検知とリトライ、ケイパビリティトークンの生成・ハッシュ化、
 * パスコードのハッシュ化、有効期限の算出をアトミックに実行する。
 * 他の文書が参照する R2 キーを含む場合は、何も保存しない。
 *
 * 保護ドキュメント時、パスコード指定を必須としており、永久ロックを防御している。
 *
 * @param db D1データベースインスタンス。
 * @param input ドキュメント永続化に必要な入力パラメータ。
 * @returns 永続化されたドキュメントのメタデータおよび平文トークン。
 * @throws {SlugCollisionError} 試行回数の上限まで Slug が衝突した場合。
 * @throws {DuplicateAttachmentIdError} 添付ファイル ID が重複した場合。
 * @throws {R2KeyInUseError} 他の文書が参照する R2 キーを指定した場合。
 * @throws {Error} `visibility` が `protected` で、パスコードが無いか、長さが範囲外の場合。
 * @throws {Error} フォルダのタグの種類の上限を超え、D1 が書き込みを拒否した場合 (`isFolderTagLimitError` で判別)。
 * @throws フォルダが存在しない場合 (外部キー制約の違反)。呼び出し側で、存在の確認を済ませておく。
 */
export async function createDocument(
  db: D1Database,
  input: CreateDocumentInput,
): Promise<CreateDocumentResult> {
  const {
    title,
    description = null,
    contentR2Key,
    contentSize = 0,
    expiration,
    visibility = 'public',
    passcode,
    ownerUserId = null,
    ownerProvider = null,
    attachments = [],
    folderId = null,
    tags = [],
    ogpImage,
    createdAt: inputCreatedAt,
  } = input;

  if (visibility === 'protected') {
    if (!passcode || !isValidPasscodeLength(passcode)) {
      throw new Error(
        `公開範囲に protected を指定する場合は、${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字のパスコードの指定が必須です。`,
      );
    }
  }

  const createdAt = inputCreatedAt ?? new Date().toISOString();
  const updatedAt = createdAt;
  const expiresAt = calculateExpiresAt(expiration, new Date(createdAt));

  const editToken = generateCapabilityToken('edit');
  const modifyToken = generateCapabilityToken('modify');
  const [editTokenHash, modifyTokenHash] = await Promise.all([
    hashToken(editToken),
    hashToken(modifyToken),
  ]);

  let passcodeHash: string | null = null;
  if (visibility === 'protected' && passcode) {
    passcodeHash = await hashPasscode(passcode);
  }

  const r2Keys = [
    contentR2Key,
    ...attachments.map((attachment) => attachment.r2Key),
    ...(ogpImage ? [ogpImage.r2Key] : []),
  ];

  let committedSlug: string | null = null;
  let lastError: unknown = null;

  for (let attempt = 0; attempt < MAX_SLUG_COLLISION_RETRIES; attempt++) {
    const candidateSlug = generateSlug();
    const keysUnused = buildR2KeysUnusedCondition(candidateSlug, r2Keys);

    const documentStatement = db
      .prepare(
        `INSERT INTO documents (
        id,
        title,
        description,
        content_r2_key,
        status,
        expires_at,
        edit_token_hash,
        modify_token_hash,
        visibility,
        passcode_hash,
        owner_user_id,
        owner_provider,
        created_at,
        updated_at,
        content_size,
        folder_id,
        ogp_image_key,
        ogp_image_size
      ) SELECT ?, ?, ?, ?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE ${keysUnused.sql}`,
      )
      .bind(
        candidateSlug,
        title,
        description,
        contentR2Key,
        expiresAt,
        editTokenHash,
        modifyTokenHash,
        visibility,
        passcodeHash,
        ownerUserId,
        ownerProvider,
        createdAt,
        updatedAt,
        contentSize,
        folderId,
        ogpImage?.r2Key ?? null,
        ogpImage?.fileSize ?? 0,
        ...keysUnused.params,
      );

    const attachmentStatements = attachments.map((attachment) => {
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
        WHERE ${keysUnused.sql}`,
        )
        .bind(
          attachment.id,
          candidateSlug,
          attachment.fileName,
          attachment.fileSize,
          attachment.mimeType,
          attachment.r2Key,
          createdAt,
          ...keysUnused.params,
        );
    });

    const tagStatements = tags.map((tag) =>
      db
        .prepare(
          `INSERT INTO document_tags (document_id, tag, doc_created_at, created_at)
        SELECT ?, ?, (SELECT created_at FROM documents WHERE id = ?), ?
        WHERE ${keysUnused.sql}`,
        )
        .bind(
          candidateSlug,
          tag,
          candidateSlug,
          createdAt,
          ...keysUnused.params,
        ),
    );

    try {
      const [documentResult] = await db.batch([
        documentStatement,
        ...attachmentStatements,
        ...tagStatements,
      ]);
      if (documentResult?.meta.changes === 0) {
        throw new R2KeyInUseError();
      }
      committedSlug = candidateSlug;
      break;
    } catch (error) {
      lastError = error;
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      // 添付 ID は呼び出し元の指定値のため、Slug を採番し直しても解消しない。
      if (errorMessage.includes('UNIQUE constraint failed: attachments.id')) {
        throw new DuplicateAttachmentIdError();
      }

      if (errorMessage.includes('UNIQUE constraint failed: documents.id')) {
        console.warn(
          `Slug衝突を検知しました(${candidateSlug})。再試行中(${attempt + 1}/${MAX_SLUG_COLLISION_RETRIES})...`,
        );
        continue;
      }

      throw error;
    }
  }

  if (!committedSlug) {
    console.error('Slug生成とD1コミットのリトライ上限超過:', lastError);
    throw new SlugCollisionError();
  }

  return {
    slug: committedSlug,
    editToken,
    modifyToken,
    createdAt,
    updatedAt,
    expiresAt,
  };
}
