/**
 * 文書の詳細 (`GET /:id`) のルーター。
 *
 * @module
 */

import {
  DOCUMENT_META_EXCERPT_BYTES,
  documentFolderSummarySchema,
  calculateGraceCutoff,
  calculateGraceEndsAt,
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
  RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
  type AttachmentRecord,
  type DocumentFolderSummary,
  type FolderRecord,
  type DocumentRecord,
  type DocumentResponse,
  SLUG_PATTERN,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { calculateDocumentCacheControl } from '../../lib/http/cache.ts';
import { resolveDocumentViewAccess } from '../../lib/documents/document-view-access.ts';
import {
  getR2Text,
  getR2TextPrefix,
  resolveDocumentExpiration,
  resolveR2FallbackCredentials,
} from '../../lib/storage/r2.ts';
import { hasCloudflareClientIp } from '../../lib/http/client-ip.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';
import { respondDatabaseError, errorBody } from '../../lib/http/responses.ts';

/**
 * 文書の詳細 (`GET /api/documents/:id`) のルーター。
 *
 * 指定された `Slug` に基づき、D1 からメタデータを取得してオンデマンドで有効期限を判定する。
 * 有効期限を過ぎた文書は、猶予の期間内に限り、所有者 (セッション、`documents:read` の PAT) と、
 * フォルダ管理者にだけ返し、`graceEndsAt` を含める。それ以外には、存在しない文書と同じ 404 を返す。
 * 猶予の期間内でも、文書自身がパスコード保護の場合は、有効期限内と同じく、文書の認可 (特権トークン、
 * 閲覧認証、所有者) を要し、フォルダ管理者でも文書のパスコードが要る。
 * パスコード保護のフォルダに所属する文書は、フォルダの保護を継承し、フォルダの閲覧認証、フォルダ管理者、
 * 文書の所有者、文書の特権トークンのいずれかを要求する。
 * パスコード保護ドキュメントの場合は特権トークンまたは閲覧認証トークンを検証し、未認可時は、
 * 本文実体の取得を遮断して 401 を返却する。認可済みまたは全体公開ドキュメントであれば、
 * R2 から Markdown 本文実体を取得し、残存有効期限に応じた `Cache-Control` ヘッダーを付与して返却する。
 *
 * `view=meta` を指定すると、本文の全体を読まず、`content` は空文字列になる。閲覧の認可は同じである。
 * 保存した説明文があれば `description` を含める。説明文が無いか、応答に含める OGP 画像が無い場合は、
 * OGP の材料として本文の先頭 (`excerpt`) と添付も返し、それ以外は `attachments` を空にする。
 * IP 単位のレートリミットは、`cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
 */
export const detailRouter = new Hono<AppEnv>();

/** 非同期の処理の結果。例外を値として持ち、呼び出し側が評価の順序を決める。 */
type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * 非同期の処理を実行し、成功と失敗を値として返す。
 *
 * 並行に始めた複数の処理の失敗を、始めた順ではなく、呼び出し側が決めた優先順位で扱うために使う。
 *
 * @param task - 実行する処理。
 * @returns 成功した値、または失敗の例外。
 */
async function settle<T>(task: () => Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await task() };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * 文書に紐づく添付の一覧を、登録の古い順に取得する。
 *
 * @param db - D1 データベース。
 * @param documentId - 文書の ID。
 * @returns 添付の一覧。
 * @throws {Error} D1 の参照に失敗した場合。
 */
async function fetchAttachments(
  db: D1Database,
  documentId: string,
): Promise<AttachmentRecord[]> {
  const attachmentResults = await db
    .prepare(
      `SELECT
        id,
        document_id,
        file_name,
        file_size,
        mime_type,
        r2_key,
        created_at
      FROM attachments
      WHERE document_id = ?
      ORDER BY created_at ASC`,
    )
    .bind(documentId)
    .all<AttachmentRecord>();
  return attachmentResults.results ?? [];
}

/** 詳細の取得の問い合わせが、文書の列に加えて返す JSON 文字列の列。 */
interface DocumentDetailExtras {
  /** タグの JSON 配列 (タグ順)。 */
  tags_json: string | null;
  /** 公開のフォルダの要約の JSON。所属しない場合と、公開でないフォルダの場合は `null`。 */
  folder_json: string | null;
  /** 所属するフォルダの実効の公開範囲。所属しない場合と、フォルダの行が無い場合は `null`。 */
  folder_visibility: FolderRecord['effective_visibility'] | null;
  /** OGP 画像の R2 キー。無い場合は `null`。 */
  ogp_image_key: string | null;
  /** 公開時に保存した説明文。無い場合は `null`。 */
  description: string | null;
}

/**
 * タグの JSON 配列を、文字列の配列に直す。
 *
 * @param value - `json_group_array` が返した JSON 文字列。
 * @returns タグの配列。読めない場合は空配列。
 */
function parseTagsJson(value: string | null | undefined): string[] {
  if (!value) {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((tag): tag is string => typeof tag === 'string')
      : [];
  } catch {
    return [];
  }
}

/**
 * フォルダの要約の JSON を、オブジェクトに直す。
 *
 * @param value - `json_object` が返した JSON 文字列。
 * @returns フォルダの要約。読めない場合は `null`。
 */
function parseFolderJson(
  value: string | null | undefined,
): DocumentFolderSummary | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = documentFolderSummarySchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// 閲覧は D1 と R2 を読むため、繰り返し呼ばれると無料枠を消費する。
// Web の SSR は Service Binding で呼び、クライアントの IP を渡さないため、
// `cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
// SSR 経由のページの閲覧は、エッジの WAF のレート制限で抑える。
detailRouter.get(
  '/:id',
  createRateLimitMiddleware({
    action: 'document-view',
    limit: RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

detailRouter.get('/:id', async (c) => {
  const id = c.req.param('id');

  // Slug形式の事前検証(不正リクエストによるD1クォータ消費を防止)。
  if (!id || !SLUG_PATTERN.test(id)) {
    c.header('Cache-Control', 'no-store');
    return c.json(errorBody('ドキュメントが見つかりません。'), 404);
  }

  const now = new Date();

  // D1からのメタデータ取得およびオンデマンド有効期限判定(遅延評価)。
  let doc: (DocumentRecord & DocumentDetailExtras) | null = null;
  try {
    // タグ、公開のフォルダの要約、フォルダの実効の公開範囲は、部分問い合わせで同じ 1 回の問い合わせに含める。
    doc = await c.env.DB.prepare(
      `SELECT
        id,
        title,
        content_r2_key,
        status,
        expires_at,
        edit_token_hash,
        modify_token_hash,
        owner_user_id,
        owner_provider,
        visibility,
        passcode_hash,
        folder_id,
        revisions_enabled,
        ogp_image_key,
        description,
        created_at,
        updated_at,
        (SELECT json_group_array(tag) FROM (
          SELECT tag FROM document_tags WHERE document_id = documents.id ORDER BY tag
        )) AS tags_json,
        (SELECT json_object('id', f.id, 'slug', f.slug, 'title', f.title)
          FROM folders f
          WHERE f.id = documents.folder_id AND f.effective_visibility = 'public') AS folder_json,
        (SELECT f.effective_visibility FROM folders f WHERE f.id = documents.folder_id) AS folder_visibility
      FROM documents
      WHERE id = ?
        AND status = 'published'
        AND (expires_at IS NULL OR expires_at > ?)
      LIMIT 1`,
    )
      .bind(id, calculateGraceCutoff(now))
      .first<DocumentRecord & DocumentDetailExtras>();
  } catch (error) {
    console.error('D1ドキュメントメタデータ取得エラー:', error);
    return respondDatabaseError(c);
  }

  // レコードが存在しない、または期限切れの場合は404を返却する。
  if (!doc) {
    c.header('Cache-Control', 'no-store');
    return c.json(errorBody('ドキュメントが見つかりません。'), 404);
  }

  // 有効期限、フォルダの保護の継承、文書自身の保護の順に、閲覧できる要求かを確かめる。
  const access = await resolveDocumentViewAccess(c, doc, now);
  if (access.status === 'lookup-error') {
    return respondDatabaseError(c);
  }
  if (access.status === 'not-found') {
    c.header('Cache-Control', 'no-store');
    return c.json(errorBody('ドキュメントが見つかりません。'), 404);
  }
  if (access.status === 'folder-protected') {
    const { folder } = access;
    c.header('Cache-Control', 'private, no-cache, no-store');
    return c.json(
      {
        error: {
          message:
            'このドキュメントはパスコードで保護されたフォルダにあります。',
        },
        document: {
          id: doc.id,
          title: '',
          content: '',
          visibility: doc.visibility,
          isProtected: true,
          status: doc.status,
          ownerUserId: null,
          ownerProvider: null,
          expiresAt: null,
          createdAt: doc.created_at,
          updatedAt: doc.updated_at,
          attachments: [],
        },
        folder: {
          id: folder.id,
          slug: folder.slug,
          title: folder.title,
          // 保護を継承するフォルダでは、閲覧トークンを境界のフォルダの ID で保存し、検証する。
          accessRootId: folder.access_root_id ?? folder.id,
        },
      },
      401,
    );
  }
  if (access.status === 'document-protected') {
    c.header('Cache-Control', 'private, no-cache, no-store');
    return c.json(
      {
        error: {
          message: 'このドキュメントはパスコードで保護されています。',
        },
        document: {
          id: doc.id,
          title: doc.title,
          content: '',
          visibility: doc.visibility,
          isProtected: true,
          status: doc.status,
          ownerUserId: doc.owner_user_id,
          ownerProvider: doc.owner_provider,
          expiresAt: doc.expires_at,
          createdAt: doc.created_at,
          updatedAt: doc.updated_at,
          attachments: [],
        },
      },
      401,
    );
  }
  const { isExpired, protectedFolder, bearerToken } = access;

  // OGP 画像には題名と説明が描かれているため、パスコード保護の文書と、保護のフォルダの文書には含めない。
  const ogpImageAllowed = doc.visibility !== 'protected' && !protectedFolder;

  // メタデータだけを求められた場合 (閲覧ページの HTML を本文なしで返す経路) は、本文の全体と添付を読まない。
  // 説明文が保存されていない文書と、OGP 画像が無い文書だけ、OGP の説明と先頭画像のために、本文の先頭と添付を読む。
  const metaOnly = c.req.query('view') === 'meta';
  const needsExcerpt =
    metaOnly && (!doc.description || !(doc.ogp_image_key && ogpImageAllowed));

  // 添付の一覧と本文 (または本文の先頭) の取得は、互いに独立しているため、並行して始める。
  // 失敗の応答は、先に失敗した側ではなく、従来どおり添付、本文の順に評価する。
  const needsAttachments = !metaOnly || needsExcerpt;
  const r2Creds = resolveR2FallbackCredentials(c.env);
  const [attachmentOutcome, contentOutcome] = await Promise.all([
    needsAttachments
      ? settle(() => fetchAttachments(c.env.DB, id))
      : Promise.resolve(null),
    !metaOnly
      ? settle(() => getR2Text(c.env.BUCKET, doc.content_r2_key, r2Creds))
      : needsExcerpt
        ? settle(() =>
            getR2TextPrefix(
              c.env.BUCKET,
              doc.content_r2_key,
              DOCUMENT_META_EXCERPT_BYTES,
            ),
          )
        : Promise.resolve(null),
  ]);

  // 紐づく添付ファイル一覧。
  let attachments: AttachmentRecord[] = [];
  if (attachmentOutcome) {
    if (!attachmentOutcome.ok) {
      console.error('D1添付ファイル情報取得エラー:', attachmentOutcome.error);
      return c.json(errorBody('添付ファイルの参照に失敗しました。'), 500);
    }
    attachments = attachmentOutcome.value;
  }

  // R2からのMarkdown本文実体取得(ローカル開発時S3フォールバック対応)。
  let content = '';
  let excerpt: string | undefined;
  if (!metaOnly) {
    if (contentOutcome && !contentOutcome.ok) {
      console.error('R2ドキュメント本文読み込みエラー:', contentOutcome.error);
      return c.json(
        errorBody('ドキュメント本文の読み込みに失敗しました。'),
        500,
      );
    }
    const text = contentOutcome?.value ?? null;
    if (text === null) {
      console.error(`R2オブジェクト欠落エラー: ${doc.content_r2_key}`);
      return c.json(errorBody('ドキュメント本文が見つかりません。'), 500);
    }
    content = text;
  } else if (needsExcerpt && contentOutcome) {
    // 先頭が読めなくても、OGP が既定の説明と画像になるだけのため、失敗は無視して続ける。
    if (contentOutcome.ok) {
      excerpt = contentOutcome.value ?? undefined;
    } else {
      console.warn(
        'R2ドキュメント本文の先頭の読み込みエラー:',
        contentOutcome.error,
      );
    }
  }

  // 残存有効期間に基づくCache-Controlヘッダーの付与。
  // パスコード保護ドキュメント、または認証ヘッダー(PAT / ケイパビリティトークン)が付与されているリクエストは、
  // エッジキャッシュの混入・汚染を防止するため、常に private, no-cache, no-store を強制し、Vary ヘッダーを設定する。
  if (
    doc.visibility === 'protected' ||
    protectedFolder ||
    bearerToken ||
    isExpired
  ) {
    c.header('Cache-Control', 'private, no-cache, no-store');
    c.header('Vary', 'Accept-Encoding, Authorization');
  } else {
    const cacheControl = calculateDocumentCacheControl(doc.expires_at, now);
    c.header('Cache-Control', cacheControl);
  }

  // レスポンスの構築(スネークケースからキャメルケースへの変換)。
  const responsePayload: DocumentResponse = {
    id: doc.id,
    title: doc.title,
    content,
    visibility: doc.visibility,
    isProtected: false,
    status: doc.status,
    ownerUserId: doc.owner_user_id,
    ownerProvider: doc.owner_provider,
    expiresAt: doc.expires_at,
    expiration: resolveDocumentExpiration(doc),
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
    attachments: attachments.map((attachment) => ({
      id: attachment.id,
      fileName: attachment.file_name,
      fileSize: attachment.file_size,
      mimeType: attachment.mime_type,
      r2Key: attachment.r2_key,
    })),
    tags: parseTagsJson(doc.tags_json),
    revisionsEnabled: doc.revisions_enabled === 1,
  };
  if (isExpired && doc.expires_at) {
    responsePayload.graceEndsAt =
      calculateGraceEndsAt(doc.expires_at) ?? undefined;
  }
  responsePayload.ogpImageAllowed = ogpImageAllowed;
  if (metaOnly) {
    if (doc.description) {
      responsePayload.description = doc.description;
    }
    if (excerpt) {
      responsePayload.excerpt = excerpt;
    }
  }
  if (doc.ogp_image_key && ogpImageAllowed) {
    responsePayload.ogpImageKey = doc.ogp_image_key;
  }
  // 限定公開とパスコード保護のフォルダの slug は、フォルダへ入る手がかりになるため、応答に含めない。
  if (!doc.folder_id) {
    responsePayload.folder = null;
  } else {
    const folderSummary = parseFolderJson(doc.folder_json);
    if (folderSummary) {
      responsePayload.folder = folderSummary;
    }
  }

  return c.json(responsePayload, 200);
});
