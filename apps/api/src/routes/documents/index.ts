import { Buffer } from 'node:buffer';
import {
  ANONYMOUS_UPLOAD_DISABLED_MESSAGE,
  DOCUMENT_META_EXCERPT_BYTES,
  documentClaimRequestSchema,
  documentCommitRequestSchema,
  documentFolderSummarySchema,
  documentListFilterSchema,
  calculateApproachingCutoff,
  calculateGraceCutoff,
  calculateGraceEndsAt,
  documentOrganizeRequestSchema,
  documentRenewRequestSchema,
  documentReportRequestSchema,
  DOCUMENT_MODIFIED_REASON,
  documentUpdateRequestSchema,
  documentVerifyPasscodeRequestSchema,
  MAX_DOCUMENT_LIST_IDS,
  MAX_SINGLE_FILE_SIZE,
  MAX_TAGS_PER_DOCUMENT,
  RATE_LIMIT_DOCUMENT_CLAIM_LIMIT,
  RATE_LIMIT_DOCUMENT_CLAIM_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
  RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
  RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT,
  RATE_LIMIT_DOCUMENT_ORGANIZE_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_RENEW_LIMIT,
  RATE_LIMIT_DOCUMENT_RENEW_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_REPORT_LIMIT,
  RATE_LIMIT_DOCUMENT_REPORT_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_LIMIT,
  RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
  RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_LIST_LIMIT,
  RATE_LIMIT_DOCUMENT_LIST_WINDOW_SECONDS,
  RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
  RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
  RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
  RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  verifyTokenHash,
  type AttachmentRecord,
  type DocumentClaimResponse,
  type DocumentCommitResponse,
  type DocumentOrganizeResponse,
  type DocumentDeleteResponse,
  type DocumentFolderSummary,
  type DocumentListItem,
  type DocumentListResponse,
  type DocumentOwnershipResponse,
  type DocumentRecord,
  type DocumentRenewResponse,
  type DocumentRevisionDetailResponse,
  type DocumentRevisionListResponse,
  type DocumentRevisionSettingsResponse,
  type DocumentRevisionSource,
  type DocumentReportResponse,
  type DocumentResponse,
  type DocumentUpdateResponse,
  type DocumentVerifyPasscodeResponse,
  type DocumentVisibility,
  type OwnerProvider,
  SLUG_PATTERN,
  documentRevisionNumberParamSchema,
  documentRevisionSettingsRequestSchema,
  z,
  type FolderRecord,
} from '@patto-md/shared';

import { Hono, type Context } from 'hono';
import { extractBearerToken } from '../../lib/auth/bearer.ts';
import {
  calculateAssetCacheControl,
  calculateDocumentCacheControl,
} from '../../lib/http/cache.ts';
import {
  resolveDocumentViewAccess,
  type DocumentViewAccess,
  type DocumentViewTarget,
} from '../../lib/documents/document-view-access.ts';
import { revokeCollabSessions } from '../../collab/collab-revoke.ts';
import {
  COLLAB_ACTIVE_MESSAGE,
  COLLAB_LEASE_FREE_SQL,
  isCollabLeaseActive,
} from '../../collab/collab-lease.ts';
import { canAccessExpiredDocument } from '../../lib/documents/grace-access.ts';
import { calculateExpiresAt } from '../../lib/documents/date.ts';
import {
  NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE,
  NEVER_EXPIRATION_OWNER_REQUIRED_MESSAGE,
} from '../../lib/policy/expiration-policy.ts';
import {
  INVALID_SITE_CONFIG_RESPONSE_MESSAGE,
  resolveAllowAnonymousUpload,
} from '../../lib/policy/site-config.ts';
import { authorizeFolderPost } from '../../lib/folders/folder-access.ts';
import {
  FOLDER_TAG_LIMIT_MESSAGE,
  isFolderTagLimitError,
} from '../../lib/folders/errors.ts';
import { isForeignKeyError } from '../../lib/d1-errors.ts';
import { findFolderById } from '../../lib/folders/read.ts';
import {
  buildRevisionStatements,
  discardRevisionObjects,
  findReferencedRevisionKeys,
  prepareRevision,
  relocateRevisionR2Key,
  resolveRevisionActor,
  type PreparedRevision,
} from '../../lib/documents/document-revisions.ts';
import { hashPasscode, verifyPasscode } from '../../lib/auth/passcode.ts';
import { isPat, parseUserId } from '../../lib/auth/pat.ts';
import { createPatUserRateLimitMiddleware } from '../../middlewares/pat-auth.ts';
import {
  copyR2Object,
  createUniqueR2Key,
  getExpirationPrefix,
  getR2Text,
  getR2TextPrefix,
  headR2Object,
  isAcceptableContentObject,
  isValidR2Key,
  matchesDeclaredAttachment,
  R2ContentTooLargeError,
  readR2ObjectText,
  relocateR2Key,
  resolveDocumentExpectedPrefix,
  resolveDocumentExpiration,
  resolveR2FallbackCredentials,
} from '../../lib/storage/r2.ts';
import {
  getClientIp,
  getRateLimitIpKey,
  hasCloudflareClientIp,
} from '../../lib/http/client-ip.ts';
import { hashClientIp } from '../../lib/http/ip-hash.ts';
import {
  checkOgpImage,
  discardDetachedOgpImages,
  OGP_IMAGE_PROTECTED_MESSAGE,
} from '../../lib/documents/ogp-image.ts';
import {
  buildR2KeysUnusedCondition,
  createDocument,
  DuplicateAttachmentIdError,
  findReferencedR2Keys,
  R2KeyInUseError,
  SlugCollisionError,
} from '../../lib/documents/document-store.ts';
import {
  buildPasscodeSetCookieHeader,
  createViewToken,
  resolveJwtSecret,
  resolveViewTokenSecret,
} from '../../lib/auth/view-token.ts';
import {
  checkOwnerStorageQuota,
  type DocumentOwner,
  type StorageAddition,
} from '../../lib/storage/storage-quota.ts';
import {
  buildTagFilterCondition,
  splitTagFilterDriver,
} from '../../lib/documents/tag-filter-sql.ts';
import { buildDocumentScope } from '../../lib/documents/document-scope.ts';
import {
  resolveListFolder,
  resolveListReader,
} from '../../lib/documents/list-reader.ts';
import { createDocumentAuthMiddleware } from '../../middlewares/auth.ts';
import {
  createEditScopeMiddleware,
  respondIfEditNotAllowedInFolder,
} from '../../middlewares/edit-scope.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import { createTurnstileMiddleware } from '../../middlewares/turnstile.ts';
import type { AppEnv } from '../../types.ts';
import {
  resolvePatAuth,
  resolveSessionUser,
} from '../../lib/auth/request-user.ts';

/** ドキュメント管理関連のサブルーター。 */
export const documentsRouter = new Hono<AppEnv>();

/**
 * 編集の元にした版の後に文書が更新されていた場合の、409 の応答を返す。
 *
 * @param c - 要求のコンテキスト。
 * @returns 何も変更していない旨と、統合が要る旨を示す応答。
 */
function respondDocumentModified(c: Context<AppEnv>) {
  return c.json(
    {
      error: {
        message:
          '編集の元にした版の後に、文書が更新されています。最新の内容を取得し、他の更新を反映してから更新してください。',
        details: { reason: DOCUMENT_MODIFIED_REASON },
      },
    },
    409,
  );
}

/**
 * 所有者の保存容量と文書数の上限を確かめ、超える場合は 403、確かめられない場合は 500 の応答を返す。
 *
 * @param c - 要求のコンテキスト。
 * @param owner - 所有者。
 * @param addition - 要求で増える分。
 * @param excludeDocumentId - 集計から除く文書の ID (更新と再公開の対象)。
 * @returns 拒否の応答。上限を超えなければ `null`。
 */
async function respondIfStorageQuotaExceeded(
  c: Context<AppEnv>,
  owner: DocumentOwner,
  addition: StorageAddition,
  excludeDocumentId?: string,
): Promise<Response | null> {
  let violation: string | null;
  try {
    violation = await checkOwnerStorageQuota(
      c.env.DB,
      owner,
      addition,
      excludeDocumentId,
    );
  } catch (error) {
    console.error('D1保存容量集計エラー:', error);
    return c.json(
      { error: { message: 'データベースの参照に失敗しました。' } },
      500,
    );
  }
  return violation ? c.json({ error: { message: violation } }, 403) : null;
}

/**
 * ドキュメントコミットエンドポイント。
 *
 * R2 への直接アップロード完了後、メタデータと添付ファイル情報を D1 へアトミックに永続化し、
 * 公開用のドキュメント Slug およびパーマリンクを発行する。
 * 添付ファイル ID が重複する場合と、他の文書が参照する R2 キーを指定した場合は 409 を返す。
 * 所有者は、PAT があれば PAT の利用者、無ければセッションの利用者とし、どちらも無ければ匿名とする。
 * 無期限 (`never`) の登録は所有者を特定できる要求に限り、匿名なら R2 を確認せずに 403 を返す。
 * 環境変数 `ALLOW_ANONYMOUS_UPLOAD` が `false` の場合は、有効期限によらず、匿名の登録を R2 を確認せずに 403 で拒否する。
 * 設定の値が不正な場合は 500 を返す。
 * 環境変数 `EDIT_PROTECTED_FOLDERS` を指定したサイトでは、保護フォルダ (子孫を含む) の中への登録に限り、
 * フォルダを指定しない登録と、保護フォルダの外への登録を、R2 を確認せずに 403 で拒否する。
 * フォルダ (`folderId`) を指定する場合は、フォルダの管理者か、投稿を受け付けるフォルダ (保護なら閲覧認証も要る) に限り、
 * 存在しなければ 404、投稿できなければ 403 または 401 を、R2 の確認より前に返す。
 * 1分あたり最大3リクエストのレートリミットを、IP と PAT の利用者の単位で適用する。
 */
documentsRouter.post(
  '/',
  createRateLimitMiddleware({
    action: 'document-commit',
    limit: RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS,
  }),
  createPatUserRateLimitMiddleware({
    action: 'document-commit-pat-user',
    limit: RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS,
  }),
  async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            message: '不正なJSON形式のリクエスト。',
          },
        },
        400,
      );
    }

    // Zodスキーマによるリクエストボディの検証。
    const parseResult = documentCommitRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return c.json(
        {
          error: {
            message: 'ドキュメント情報の検証に失敗しました。',
            details: z.flattenError(parseResult.error),
          },
        },
        400,
      );
    }

    const {
      title,
      description,
      contentR2Key,
      attachments,
      expiration,
      visibility = 'public',
      passcode,
      folderId: requestedFolderId,
      tags,
      ogpImage,
    } = parseResult.data;

    // 所有者は、PAT があれば PAT の利用者、無ければセッションの利用者とする。
    let ownerUserId: string | null = null;
    let ownerProvider: OwnerProvider | null = null;

    const authHeader = c.req.header('Authorization');
    const bearer = extractBearerToken(authHeader);

    if (bearer && isPat(bearer)) {
      const patUser = await resolvePatAuth(c);

      if (!patUser) {
        return c.json(
          {
            error: {
              message: '無効または有効期限切れのPATトークンです。',
            },
          },
          401,
        );
      }

      if (!patUser.scopes.includes('documents:write')) {
        return c.json(
          {
            error: {
              message:
                '操作に必要な権限(スコープ: documents:write)がありません。',
            },
          },
          403,
        );
      }

      const parsed = parseUserId(patUser.userId);
      if (parsed) {
        ownerUserId = parsed.providerUserId;
        ownerProvider = parsed.provider;
      }
    } else {
      const sessionUser = await resolveSessionUser(c);
      if (sessionUser) {
        ownerUserId = sessionUser.providerUserId;
        ownerProvider = sessionUser.provider;
      }
    }

    // 匿名の作成を禁止する設定では、所有者を特定できない要求を R2 の確認より前に拒否する。
    if (!ownerUserId) {
      let allowAnonymousUpload: boolean;
      try {
        allowAnonymousUpload = resolveAllowAnonymousUpload(c.env);
      } catch (error) {
        console.error('サイト設定の解決に失敗:', error);
        return c.json(
          { error: { message: INVALID_SITE_CONFIG_RESPONSE_MESSAGE } },
          500,
        );
      }
      if (!allowAnonymousUpload) {
        return c.json(
          { error: { message: ANONYMOUS_UPLOAD_DISABLED_MESSAGE } },
          403,
        );
      }
    }

    // 編集を保護フォルダに限る設定では、保護フォルダの外への作成を、R2 の確認より前に拒否する。
    const scopeRejection = await respondIfEditNotAllowedInFolder(
      c,
      requestedFolderId,
    );
    if (scopeRejection) {
      return scopeRejection;
    }

    // 投稿先のフォルダは、R2 の確認より前に確かめる。投稿できない要求で R2 を読ませない。
    let folderId: string | null = null;
    /** 投稿先のフォルダの閲覧がパスコードで保護されている場合に `true`。 */
    let isFolderProtected = false;
    if (requestedFolderId) {
      try {
        const folder = await findFolderById(c.env.DB, requestedFolderId);
        if (!folder) {
          return c.json(
            { error: { message: 'フォルダが見つかりません。' } },
            404,
          );
        }
        const postCheck = await authorizeFolderPost(c, folder);
        if (!postCheck.ok) {
          return postCheck.response;
        }
        folderId = folder.id;
        isFolderProtected = folder.effective_visibility === 'protected';
      } catch (error) {
        console.error('D1フォルダ参照エラー:', error);
        return c.json(
          { error: { message: 'データベースの参照に失敗しました。' } },
          500,
        );
      }
    }

    // 保護された文書の情報は画像に出せないため、OGP 画像は公開と限定公開の文書に限る。
    if (ogpImage && (visibility === 'protected' || isFolderProtected)) {
      return c.json({ error: { message: OGP_IMAGE_PROTECTED_MESSAGE } }, 400);
    }

    // 無期限の文書は R2 のライフサイクルで消えないため、所有者を特定できる要求に限る。
    // R2 の確認より前に拒否し、匿名の要求で R2 を読ませない。
    if (expiration === 'never' && !ownerUserId) {
      return c.json(
        { error: { message: NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE } },
        403,
      );
    }

    // R2オブジェクトキーの形式およびパストラバーサル検証。
    if (!isValidR2Key(contentR2Key)) {
      return c.json(
        {
          error: {
            message: '不正な本文ストレージキーが指定されました。',
          },
        },
        400,
      );
    }

    /** 指定された有効期限プリセットに対応する期待プレフィックス。 */
    const expectedPrefix = getExpirationPrefix(expiration);
    if (
      !contentR2Key.startsWith(expectedPrefix) &&
      !contentR2Key.startsWith('temp/uploads/')
    ) {
      return c.json(
        {
          error: {
            message:
              'ドキュメントの有効期限と本文ストレージキーの失効プレフィックスが一致しません。',
          },
        },
        400,
      );
    }

    for (const attachment of attachments) {
      if (!isValidR2Key(attachment.r2Key)) {
        return c.json(
          {
            error: {
              message: `添付ファイル「${attachment.fileName}」のストレージキーが不正です。`,
            },
          },
          400,
        );
      }
      if (
        !attachment.r2Key.startsWith(expectedPrefix) &&
        !attachment.r2Key.startsWith('temp/uploads/')
      ) {
        return c.json(
          {
            error: {
              message: `添付ファイル「${attachment.fileName}」のストレージキーが有効期限プレフィックスと一致しません。`,
            },
          },
          400,
        );
      }
    }

    const r2Creds = resolveR2FallbackCredentials(c.env);
    /** 本文の大きさ (バイト)。実体の確認で得る。 */
    let contentSize = 0;

    // R2上のMarkdown本文実体の確認と照合(ローカル開発時S3フォールバック対応)。
    // 不一致でもオブジェクトは削除しない。キーの所有を確認していないため、他の文書の実体を消せてしまう。
    try {
      const contentObject = await headR2Object(
        c.env.BUCKET,
        contentR2Key,
        r2Creds,
      );
      if (!contentObject) {
        return c.json(
          {
            error: {
              message: '指定された本文ファイルがストレージ上に存在しません。',
            },
          },
          400,
        );
      }

      if (!isAcceptableContentObject(contentObject)) {
        return c.json(
          {
            error: {
              message: '本文ファイルの大きさまたは形式が不正です。',
            },
          },
          400,
        );
      }
      contentSize = contentObject.size;

      // OGP 画像のキーと実体の検査。
      if (ogpImage) {
        const rejection = await checkOgpImage({
          bucket: c.env.BUCKET,
          credentials: r2Creds,
          ogpImage,
          expectedPrefix,
          reservedKeys: [
            contentR2Key,
            ...attachments.map((attachment) => attachment.r2Key),
          ],
        });
        if (rejection) {
          return c.json({ error: { message: rejection } }, 400);
        }
      }

      // 添付ファイル群の実体確認と照合。
      if (attachments.length > 0) {
        const checkResults = await Promise.all(
          attachments.map(async (attachment) => {
            const object = await headR2Object(
              c.env.BUCKET,
              attachment.r2Key,
              r2Creds,
            );
            return { attachment, object };
          }),
        );

        const missing = checkResults.find((result) => !result.object);
        if (missing) {
          return c.json(
            {
              error: {
                message: `添付ファイル「${missing.attachment.fileName}」がストレージ上に存在しません。`,
              },
            },
            400,
          );
        }

        const mismatched = checkResults.find(
          ({ attachment, object }) =>
            object && !matchesDeclaredAttachment(object, attachment),
        );
        if (mismatched) {
          return c.json(
            {
              error: {
                message: `添付ファイル「${mismatched.attachment.fileName}」の大きさまたは形式が申告と一致しません。`,
              },
            },
            400,
          );
        }
      }
    } catch (error) {
      console.error('R2オブジェクト存在確認エラー:', error);
      return c.json(
        {
          error: {
            message: 'ストレージの検証中にエラーが発生しました。',
          },
        },
        500,
      );
    }

    // 所有者のいる文書は、保存容量と文書数の上限を確かめる。
    // 添付の大きさは、実体と照合済みの申告の値を使う。
    if (ownerUserId && ownerProvider) {
      const rejected = await respondIfStorageQuotaExceeded(
        c,
        { ownerProvider, ownerUserId },
        {
          documents: 1,
          bytes:
            contentSize +
            attachments.reduce((sum, att) => sum + att.fileSize, 0) +
            (ogpImage?.fileSize ?? 0),
        },
      );
      if (rejected) {
        return rejected;
      }
    }

    // D1 へのドキュメント永続化および Slug 採番。
    let createResult;
    try {
      createResult = await createDocument(c.env.DB, {
        title,
        description,
        contentR2Key,
        contentSize,
        expiration,
        visibility,
        passcode,
        ownerUserId,
        ownerProvider,
        attachments,
        folderId,
        tags,
        ogpImage,
      });
    } catch (error) {
      if (isForeignKeyError(error)) {
        return c.json(
          { error: { message: 'フォルダが見つかりません。' } },
          404,
        );
      }
      if (isFolderTagLimitError(error)) {
        return c.json({ error: { message: FOLDER_TAG_LIMIT_MESSAGE } }, 409);
      }
      if (
        error instanceof DuplicateAttachmentIdError ||
        error instanceof R2KeyInUseError
      ) {
        return c.json(
          {
            error: {
              message: error.message,
            },
          },
          409,
        );
      }

      if (error instanceof SlugCollisionError) {
        return c.json(
          {
            error: {
              message: 'ドキュメント識別子の採番に失敗しました。',
            },
          },
          500,
        );
      }

      console.error('D1データベース書き込みエラー:', error);
      return c.json(
        {
          error: {
            message: 'データベースの書き込みに失敗しました。',
          },
        },
        500,
      );
    }

    const responsePayload: DocumentCommitResponse = {
      id: createResult.slug,
      url: `/p/${createResult.slug}`,
      title,
      editToken: createResult.editToken,
      modifyToken: createResult.modifyToken,
      expiresAt: createResult.expiresAt,
      createdAt: createResult.createdAt,
    };

    return c.json(responsePayload, 201);
  },
);

/** 詳細の取得の問い合わせが、文書の列に加えて返す JSON 文字列の列。 */
interface DocumentDetailExtras {
  /** タグの JSON 配列 (タグ順)。 */
  tags_json: string | null;
  /** 公開のフォルダの要約の JSON。所属しない場合と、公開でないフォルダの場合は `null`。 */
  folder_json: string | null;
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

/** D1のドキュメント一覧クエリが返却するレコード型。 */
interface DocumentListRow {
  /** ドキュメントID(`slug`)。 */
  id: string;
  /** ドキュメントのタイトル。 */
  title: string;
  /** 本文の要約・抜粋(`null` の場合は未設定)。 */
  description: string | null;
  /** 有効期限日時(ISO 8601文字列、無期限時は `null`)。 */
  expires_at: string | null;
  /** ドキュメント公開範囲。 */
  visibility?: DocumentVisibility;
  /** 作成日時(ISO 8601文字列)。 */
  created_at: string;
  /** 添付ファイル数。 */
  attachment_count: number;
  /** 所属するフォルダの ID (所属しない場合は `null`)。 */
  folder_id: string | null;
  /** 所属するフォルダの正規の slug。 */
  folder_slug: string | null;
  /** 所属するフォルダの名前。 */
  folder_title: string | null;
  /** 所属するフォルダの公開範囲。 */
  folder_visibility: string | null;
}

/**
 * 一覧の取得に、IP 単位のレートリミットを適用する。
 *
 * 一覧は D1 の読み取りが多く、繰り返し呼ばれると無料枠を使い切る。
 * Web の SSR は Service Binding で呼び、クライアントの IP を渡さないため、
 * `cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
 * SSR 経由のページの閲覧は、エッジの WAF のレート制限で抑える。
 */
documentsRouter.get(
  '/',
  createRateLimitMiddleware({
    action: 'document-list',
    limit: RATE_LIMIT_DOCUMENT_LIST_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_LIST_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

/**
 * ドキュメント一覧取得エンドポイント。
 *
 * 公開中で有効期限内のドキュメント一覧を新着順でページネーション返却する。
 * 総件数は数えず、次のページがあるかを `hasNext` で返す (件数に比例する読み取りを避けるため)。
 * クエリパラメーター `ids` にカンマ区切りでドキュメントID群が指定された場合は、該当ドキュメントのみを抽出する。
 * `ids` は形式の不正な ID と重複を除き、`MAX_DOCUMENT_LIST_IDS` 件を超える場合は 400 を返す。
 * 絞り込みは `mine`、`tag`、`folder` (と、子孫を含める `descendants`)、`q`、`expiry` を AND で組み合わせられる。`documentListFilterSchema` で検証し、不正な値は 400 を返す。
 * - `mine=true` (旧来の `owner=me` も同じ): ログイン中ユーザーが所有する全ドキュメントを抽出する
 * - `tag`: タグの式で絞る。タグ 1 件のほか、空白区切りの AND、縦棒の OR、括弧、タグの直前のハイフンの除外を使える
 *   (`parseTagFilter`)。パスコード保護の文書は、除外の式でも、`mine` を除いて照合させない。
 *   全体の一覧 (`mine`、`folder`、`ids` を指定しない) で、式が 1 つのタグか、AND の直下にタグを持つ場合は、
 *   そのタグ (先頭の 1 件) の索引から新しい順に読み、残りの式は読んだ行ごとに確かめる
 * - `folder`: そのフォルダ (slug または別名) の文書に絞る。存在しないフォルダは空の一覧を返す。
 *   パスコード保護のフォルダは、フォルダ管理者かフォルダの閲覧認証が無いと 401 を返す (`mine` との併用を除く)。
 *   フォルダ管理者には、そのフォルダの文書を公開範囲によらず返す
 * - `expiry`: 有効期限の状態で絞る (`approaching`: 期限が近い、`grace`: 期限切れで猶予の期間内、`never`: 無期限)。`mine` の指定が必要で、無ければ 400 を返す。`approaching` と `grace` は、期限の近い順に並べる。
 * - `q`: 題名に含まれる文字列で絞る (部分一致、ASCII の英字の大文字と小文字は区別しない)。`folder` か `mine` と一緒に指定しなければ 400 を返す
 * 各項目には、タグと所属するフォルダを含める。限定公開とパスコード保護のフォルダは、`mine` とフォルダの指定の
 * 一覧のほかでは、フォルダの slug が手がかりになるため含めない。
 * 概要(`description`)は本文の冒頭を含むため、所有者向けの一覧を除き、パスコード保護ドキュメントの分は `null` にする。
 * 保護ドキュメントを含む応答は、共有キャッシュに保存させない。
 */
documentsRouter.get('/', async (c) => {
  const pageParam = parseInt(c.req.query('page') || '1', 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const limitParam = parseInt(c.req.query('limit') || '12', 10);
  const limit =
    Number.isFinite(limitParam) && limitParam > 0
      ? Math.min(limitParam, 50)
      : 12;

  const offset = (page - 1) * limit;

  const filterResult = documentListFilterSchema.safeParse({
    // 旧来の `owner=me` は、`mine` と同じ絞り込みとして扱う。
    mine: c.req.query('owner') === 'me' ? 'true' : c.req.query('mine'),
    tag: c.req.query('tag'),
    folder: c.req.query('folder'),
    descendants: c.req.query('descendants'),
    q: c.req.query('q'),
    expiry: c.req.query('expiry'),
  });
  if (!filterResult.success) {
    return c.json(
      {
        error: {
          message: '絞り込みの指定の検証に失敗しました。',
          details: z.flattenError(filterResult.error),
        },
      },
      400,
    );
  }
  const filter = filterResult.data;
  const isMine = filter.mine === true;
  if (filter.q && !isMine && !filter.folder) {
    // 題名の検索は、範囲を絞らないと全件の走査になるため、フォルダか自分の文書の指定を必須にする。
    return c.json(
      {
        error: {
          message: '題名の検索には、folder か mine の指定が必要です。',
        },
      },
      400,
    );
  }

  if (filter.expiry && !isMine) {
    // 期限の状態での絞り込みは、管理の用途のため、自分の文書の一覧に限る。
    return c.json(
      {
        error: {
          message: '有効期限の絞り込みには、mine の指定が必要です。',
        },
      },
      400,
    );
  }

  let currentUser = null;
  if (isMine) {
    const reader = await resolveListReader(c);
    if (!reader.ok) {
      return reader.response;
    }
    currentUser = reader.user;
  }

  const rawIds = c.req.query('ids');
  let targetIds: string[] = [];
  if (!isMine && rawIds) {
    targetIds = [
      ...new Set(
        rawIds
          .split(',')
          .map((id) => id.trim())
          .filter((id) => SLUG_PATTERN.test(id)),
      ),
    ];

    if (targetIds.length > MAX_DOCUMENT_LIST_IDS) {
      return c.json(
        {
          error: {
            message: `一度に指定できるドキュメントIDは${MAX_DOCUMENT_LIST_IDS}件までです。`,
          },
        },
        400,
      );
    }

    if (targetIds.length === 0) {
      const emptyResponse: DocumentListResponse = {
        items: [],
        page,
        limit,
        hasNext: false,
      };
      return c.json(emptyResponse, 200);
    }
  }

  const nowIso = new Date().toISOString();

  try {
    // フォルダの指定を、フォルダの記録に解決する。
    let filterFolder: FolderRecord | null = null;
    let isFolderAdmin = false;
    let descendants: { showAll: boolean; includeBoundary: boolean } | null =
      null;
    if (filter.folder) {
      const resolved = await resolveListFolder(c, filter.folder, isMine);
      if (!resolved.ok) {
        return resolved.response;
      }
      filterFolder = resolved.folder;
      isFolderAdmin = resolved.isFolderAdmin;
      if (filter.descendants) {
        // 自分の文書の一覧は、自分の文書だけを読むため、子孫のフォルダを絞らない。
        descendants = {
          showAll: isMine || resolved.isFolderOwner,
          includeBoundary: resolved.hasViewAccess,
        };
      }
      if (!filterFolder) {
        // 存在しないフォルダは、エラーにせず空の一覧を返す。
        c.header('Cache-Control', 'private, no-cache, no-store');
        const emptyResponse: DocumentListResponse = {
          items: [],
          page,
          limit,
          hasNext: false,
        };
        return c.json(emptyResponse, 200);
      }
    }

    const scope = buildDocumentScope({
      mineUser: isMine ? currentUser : null,
      targetIds,
      folder: filterFolder,
      isFolderAdmin,
      descendants,
      titleQuery: filter.q,
      nowIso,
    });
    let whereClause = scope.where;
    const queryParams: unknown[] = [...scope.params];

    // 有効期限の状態の条件。猶予の期間も過ぎた文書 (実体が消える) は、猶予中に含めない。
    const nowDate = new Date(nowIso);
    if (filter.expiry === 'approaching') {
      whereClause += ' AND d.expires_at > ? AND d.expires_at <= ?';
      queryParams.push(nowIso, calculateApproachingCutoff(nowDate));
    } else if (filter.expiry === 'grace') {
      whereClause += ' AND d.expires_at <= ? AND d.expires_at > ?';
      queryParams.push(nowIso, calculateGraceCutoff(nowDate));
    } else if (filter.expiry === 'never') {
      whereClause += ' AND d.expires_at IS NULL';
    }

    // タグの条件を除いた条件と束縛値。ページの問い合わせは、駆動タグを使う場合にこれへ別の条件を足す。
    const baseWhere = whereClause;
    const baseParams = [...queryParams];
    if (filter.tag) {
      const tagCondition = buildTagFilterCondition(filter.tag, 'd.id');
      whereClause += ` AND ${tagCondition.sql}`;
      queryParams.push(...tagCondition.params);
      if (!isMine) {
        // パスコード保護の文書は一覧でタグを伏せるため、タグの絞り込みでも照合させない。
        whereClause += " AND d.visibility != 'protected'";
      }
    }

    // 全体の公開一覧にタグの式がある場合は、タグの索引から新しい順に読み始める。
    // 自分の一覧、フォルダの一覧、ID の指定は、それぞれの索引で絞れるため対象にしない。
    const driverSplit =
      filter.tag && !isMine && !filterFolder && targetIds.length === 0
        ? splitTagFilterDriver(filter.tag)
        : null;
    let pageFrom = 'documents d';
    let pageWhere = whereClause;
    let pageParams = queryParams;
    // 期限の近い順に並べると、期限接近と猶予中の整理の優先度が分かる。無期限は並べ替えの意味がない。
    let pageOrder =
      filter.expiry === 'approaching' || filter.expiry === 'grace'
        ? 'd.expires_at ASC, d.created_at DESC, d.id'
        : 'd.created_at DESC, d.id';
    if (driverSplit) {
      pageFrom =
        'document_tags dt CROSS JOIN documents d ON d.id = dt.document_id';
      pageWhere = `dt.tag = ? AND ${baseWhere}`;
      pageParams = [driverSplit.driver, ...baseParams];
      if (driverSplit.rest) {
        const restCondition = buildTagFilterCondition(driverSplit.rest, 'd.id');
        pageWhere += ` AND ${restCondition.sql}`;
        pageParams.push(...restCondition.params);
      }
      // 基本の条件が公開のみに絞るため、保護の除外は重ねた確認である。タグの照合の漏れを防ぐ。
      pageWhere += " AND d.visibility != 'protected'";
      pageOrder = 'dt.doc_created_at DESC, dt.document_id';
    }

    const listQuery = `
      SELECT
        d.id,
        d.title,
        d.description,
        d.expires_at,
        d.visibility,
        d.created_at,
        d.folder_id,
        fo.slug AS folder_slug,
        fo.title AS folder_title,
        fo.effective_visibility AS folder_visibility,
        (SELECT COUNT(*) FROM attachments a WHERE a.document_id = d.id) AS attachment_count
      FROM ${pageFrom}
      LEFT JOIN folders fo ON fo.id = d.folder_id
      WHERE ${pageWhere}
      ORDER BY ${pageOrder}
      LIMIT ? OFFSET ?
    `;

    const listStatement = c.env.DB.prepare(listQuery).bind(
      ...pageParams,
      limit + 1,
      offset,
    );
    const listResult = await listStatement.all<DocumentListRow>();
    // 次のページの有無は、1 件多く読んで判定する。総件数は数えない。
    const fetchedRows = listResult.results ?? [];
    const hasNext = fetchedRows.length > limit;
    const rows = hasNext ? fetchedRows.slice(0, limit) : fetchedRows;

    // このページの文書のタグを、1 回の問い合わせでまとめて引く。
    const tagsByDocument = new Map<string, string[]>();
    if (rows.length > 0) {
      const tagResult = await c.env.DB.prepare(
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

    // 所有者向けの一覧とフォルダを指定した一覧は、フォルダの URL をすでに知る要求に限られる。
    // それ以外の一覧は、公開のフォルダだけを含める。
    const revealsFolders = isMine || filterFolder !== null;
    const items: DocumentListItem[] = rows.map((row) => {
      const isMaskedProtected = !isMine && row.visibility === 'protected';
      const item: DocumentListItem = {
        id: row.id,
        title: row.title,
        description: isMaskedProtected ? null : (row.description ?? null),
        expiresAt: row.expires_at,
        visibility: row.visibility ?? 'public',
        createdAt: row.created_at,
        attachmentCount: Number(row.attachment_count || 0),
      };
      if (!isMaskedProtected) {
        item.tags = tagsByDocument.get(row.id) ?? [];
      }
      if (!row.folder_id) {
        item.folder = null;
      } else if (
        row.folder_slug &&
        row.folder_title &&
        (revealsFolders || row.folder_visibility === 'public')
      ) {
        item.folder = {
          id: row.folder_id,
          slug: row.folder_slug,
          title: row.folder_title,
        };
      }
      return item;
    });

    if (
      isMine ||
      filterFolder !== null ||
      items.some((item) => item.visibility === 'protected')
    ) {
      c.header('Cache-Control', 'private, no-cache, no-store');
    } else {
      c.header('Cache-Control', 'public, max-age=10, s-maxage=30');
    }

    const responsePayload: DocumentListResponse = {
      items,
      page,
      limit,
      hasNext,
    };

    return c.json(responsePayload, 200);
  } catch (error) {
    console.error('D1ドキュメント一覧取得エラー:', error);
    return c.json(
      {
        error: {
          message: 'ドキュメント一覧の取得に失敗しました。',
        },
      },
      500,
    );
  }
});

/**
 * 所有者の照会に、IP 単位のレートリミットを適用する。
 *
 * 閲覧と同じく、`cf-connecting-ip` を持つ要求 (ブラウザからの呼び出し) だけを数える。
 * 数える枠は閲覧とは分け、閲覧の回数を所有者の照会で使い切らないようにする。
 */
documentsRouter.get(
  '/:id/ownership',
  createRateLimitMiddleware({
    action: 'document-ownership',
    limit: RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

/**
 * 文書の所有者の照会エンドポイント (`GET /api/documents/:id/ownership`)。
 *
 * 要求のセッション (Cookie) のユーザーが、文書の所有者であるかを返す。
 * トークンを持たない端末で、ログイン中の所有者に編集の権限を与えるかを、Web が決めるために使う。
 * 未ログイン、所有者の無い文書、所有者以外は `isOwner: false` を返す。
 * 所有者はプロバイダとプロバイダ側のユーザー ID の両方が一致する場合に限る。
 * セッションごとに結果が変わるため、共有キャッシュには保存させない。
 * 存在しない文書と削除済みの文書は 404 を返す。
 */
documentsRouter.get('/:id/ownership', async (c) => {
  c.header('Cache-Control', 'private, no-cache, no-store');
  const id = c.req.param('id');
  if (!id || !SLUG_PATTERN.test(id)) {
    return c.json(
      { error: { message: 'ドキュメントが見つかりません。' } },
      404,
    );
  }

  const sessionUser = await resolveSessionUser(c);
  if (!sessionUser) {
    const body: DocumentOwnershipResponse = { isOwner: false };
    return c.json(body, 200);
  }

  let doc: {
    status: string;
    owner_user_id: string | null;
    owner_provider: string | null;
  } | null = null;
  try {
    doc = await c.env.DB.prepare(
      'SELECT status, owner_user_id, owner_provider FROM documents WHERE id = ? LIMIT 1',
    )
      .bind(id)
      .first();
  } catch (error) {
    console.error('D1所有者照会クエリエラー:', error);
    return c.json(
      { error: { message: 'データベースの参照に失敗しました。' } },
      500,
    );
  }

  if (!doc || doc.status === 'deleted') {
    return c.json(
      { error: { message: 'ドキュメントが見つかりません。' } },
      404,
    );
  }

  const body: DocumentOwnershipResponse = {
    isOwner:
      doc.owner_user_id !== null &&
      doc.owner_provider !== null &&
      sessionUser.providerUserId === doc.owner_user_id &&
      sessionUser.provider === doc.owner_provider,
  };
  return c.json(body, 200);
});

/**
 * 閲覧の取得に、IP 単位のレートリミットを適用する。
 *
 * 閲覧は D1 と R2 を読むため、繰り返し呼ばれると無料枠を消費する。
 * Web の SSR は Service Binding で呼び、クライアントの IP を渡さないため、
 * `cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
 * SSR 経由のページの閲覧は、エッジの WAF のレート制限で抑える。
 */
documentsRouter.get(
  '/:id',
  createRateLimitMiddleware({
    action: 'document-view',
    limit: RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

/**
 * ドキュメント詳細取得およびコンテンツ配信エンドポイント。
 *
 * 指定された `Slug` に基づき、D1 からメタデータを取得してオンデマンドで有効期限を判定する。
 * 有効期限を過ぎた文書は、猶予の期間内に限り、所有者 (セッション、`documents:read` の PAT) と
 * フォルダ管理者にだけ返し、`graceEndsAt` を含める。それ以外には、存在しない文書と同じ 404 を返す。
 * 猶予の期間内でも、文書自身がパスコード保護の場合は、有効期限内と同じく、文書の認可 (特権トークン、
 * 閲覧認証、所有者) を要し、フォルダ管理者でも文書のパスコードが要る。
 * パスコード保護のフォルダに所属する文書は、フォルダの保護を継承し、フォルダの閲覧認証、フォルダ管理者、
 * 文書の所有者、文書の特権トークンのいずれかを要求する。
 * パスコード保護ドキュメントの場合は特権トークンまたは閲覧認証トークンを検証し、未認可時は
 * 本文実体の取得を遮断して 401 を返却する。認可済みまたは全体公開ドキュメントであれば、
 * R2 から Markdown 本文実体を取得し、残存有効期限に応じた `Cache-Control` ヘッダーを付与して返却する。
 */
documentsRouter.get('/:id', async (c) => {
  const id = c.req.param('id');

  // Slug形式の事前検証(不正リクエストによるD1クォータ消費を防止)。
  if (!id || !SLUG_PATTERN.test(id)) {
    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        error: {
          message: 'ドキュメントが見つかりません。',
        },
      },
      404,
    );
  }

  const now = new Date();

  // D1からのメタデータ取得およびオンデマンド有効期限判定(遅延評価)。
  let doc: (DocumentRecord & DocumentDetailExtras) | null = null;
  try {
    // タグと公開のフォルダの要約は、部分問い合わせで同じ 1 回の問い合わせに含める。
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
          WHERE f.id = documents.folder_id AND f.effective_visibility = 'public') AS folder_json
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
    return c.json(
      {
        error: {
          message: 'データベースの参照に失敗しました。',
        },
      },
      500,
    );
  }

  // レコードが存在しない、または期限切れの場合は404を返却する。
  if (!doc) {
    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        error: {
          message: 'ドキュメントが見つかりません。',
        },
      },
      404,
    );
  }

  // 有効期限、フォルダの保護の継承、文書自身の保護の順に、閲覧できる要求かを確かめる。
  const access = await resolveDocumentViewAccess(c, doc, now);
  if (access.status === 'lookup-error') {
    return c.json(
      { error: { message: 'データベースの参照に失敗しました。' } },
      500,
    );
  }
  if (access.status === 'not-found') {
    c.header('Cache-Control', 'no-store');
    return c.json(
      { error: { message: 'ドキュメントが見つかりません。' } },
      404,
    );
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

  // メタデータだけを求められた場合 (閲覧ページの殻) は、本文の全体と添付を読まない。
  // 説明文が保存されていない文書と、OGP 画像が無い文書だけ、OGP の説明と先頭画像のために、本文の先頭と添付を読む。
  const metaOnly = c.req.query('view') === 'meta';
  const needsExcerpt =
    metaOnly && (!doc.description || !(doc.ogp_image_key && ogpImageAllowed));

  // 紐づく添付ファイル一覧の取得。
  let attachments: AttachmentRecord[] = [];
  if (!metaOnly || needsExcerpt) {
    try {
      const attachmentResults = await c.env.DB.prepare(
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
        .bind(id)
        .all<AttachmentRecord>();

      attachments = attachmentResults.results ?? [];
    } catch (error) {
      console.error('D1添付ファイル情報取得エラー:', error);
      return c.json(
        {
          error: {
            message: '添付ファイルの参照に失敗しました。',
          },
        },
        500,
      );
    }
  }

  // R2からのMarkdown本文実体取得(ローカル開発時S3フォールバック対応)。
  const r2Creds = resolveR2FallbackCredentials(c.env);

  let content = '';
  let excerpt: string | undefined;
  if (!metaOnly) {
    try {
      const text = await getR2Text(c.env.BUCKET, doc.content_r2_key, r2Creds);
      if (text === null) {
        console.error(`R2オブジェクト欠落エラー: ${doc.content_r2_key}`);
        return c.json(
          {
            error: {
              message: 'ドキュメント本文が見つかりません。',
            },
          },
          500,
        );
      }
      content = text;
    } catch (error) {
      console.error('R2ドキュメント本文読み込みエラー:', error);
      return c.json(
        {
          error: {
            message: 'ドキュメント本文の読み込みに失敗しました。',
          },
        },
        500,
      );
    }
  } else if (needsExcerpt) {
    // 先頭が読めなくても、OGP が既定の説明と画像になるだけのため、失敗は無視して続ける。
    try {
      excerpt =
        (await getR2TextPrefix(
          c.env.BUCKET,
          doc.content_r2_key,
          DOCUMENT_META_EXCERPT_BYTES,
        )) ?? undefined;
    } catch (error) {
      console.warn('R2ドキュメント本文の先頭の読み込みエラー:', error);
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

/** リビジョン一覧の問い合わせが返す行。 */
interface RevisionListRow {
  revision_number: number;
  title: string;
  created_at: string;
  created_by_user_id: string | null;
  created_via: DocumentRevisionSource;
}

/** 指定のリビジョンの問い合わせが返す行。 */
interface RevisionDetailRow extends RevisionListRow {
  content_r2_key: string;
}

/**
 * リビジョンの取得に、IP 単位のレートリミットを適用する。
 * 文書の閲覧と同じく、`cf-connecting-ip` を持つ要求 (API の直接の呼び出し) だけを数える。
 */
documentsRouter.get(
  '/:id/revisions/:rev?',
  createRateLimitMiddleware({
    action: 'document-revision-view',
    limit: RATE_LIMIT_DOCUMENT_VIEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_VIEW_WINDOW_SECONDS,
    skip: (c) => !hasCloudflareClientIp(c),
  }),
);

/**
 * リビジョンを閲覧できる文書かを確かめる。
 *
 * 文書の本文を閲覧できる要求に限り、リビジョンも閲覧できる。判定は文書の詳細の取得と同じ規則で行う。
 * 閲覧できない場合は、応答を返す。文書の詳細と違い、パスコード保護の応答に文書の情報は含めない。
 *
 * @param c - 要求のコンテキスト。
 * @returns 閲覧できる場合は、文書と、閲覧の判定の結果。閲覧できない場合は、返す応答。
 */
async function authorizeRevisionView(c: Context<AppEnv>): Promise<
  | {
      doc: DocumentViewTarget & { revisions_enabled: number };
      access: Extract<DocumentViewAccess, { status: 'granted' }>;
      now: Date;
    }
  | { response: Response }
> {
  const id = c.req.param('id') ?? '';
  const notFound = () => {
    c.header('Cache-Control', 'no-store');
    return {
      response: c.json(
        { error: { message: 'ドキュメントが見つかりません。' } },
        404,
      ),
    };
  };

  // Slug形式の事前検証(不正リクエストによるD1クォータ消費を防止)。
  if (!SLUG_PATTERN.test(id)) {
    return notFound();
  }

  const now = new Date();
  let doc: (DocumentViewTarget & { revisions_enabled: number }) | null = null;
  try {
    doc = await c.env.DB.prepare(
      `SELECT
        id,
        visibility,
        passcode_hash,
        edit_token_hash,
        modify_token_hash,
        owner_user_id,
        owner_provider,
        folder_id,
        expires_at,
        revisions_enabled
      FROM documents
      WHERE id = ?
        AND status = 'published'
        AND (expires_at IS NULL OR expires_at > ?)
      LIMIT 1`,
    )
      .bind(id, calculateGraceCutoff(now))
      .first<DocumentViewTarget & { revisions_enabled: number }>();
  } catch (error) {
    console.error('D1ドキュメントメタデータ取得エラー:', error);
    return {
      response: c.json(
        { error: { message: 'データベースの参照に失敗しました。' } },
        500,
      ),
    };
  }
  if (!doc) {
    return notFound();
  }

  const access = await resolveDocumentViewAccess(c, doc, now);
  switch (access.status) {
    case 'granted':
      return { doc, access, now };
    case 'not-found':
      return notFound();
    case 'lookup-error':
      return {
        response: c.json(
          { error: { message: 'データベースの参照に失敗しました。' } },
          500,
        ),
      };
    case 'folder-protected':
      c.header('Cache-Control', 'private, no-cache, no-store');
      return {
        response: c.json(
          {
            error: {
              message:
                'このドキュメントはパスコードで保護されたフォルダにあります。',
            },
          },
          401,
        ),
      };
    case 'document-protected':
      c.header('Cache-Control', 'private, no-cache, no-store');
      return {
        response: c.json(
          {
            error: {
              message: 'このドキュメントはパスコードで保護されています。',
            },
          },
          401,
        ),
      };
  }
}

/**
 * リビジョンの応答に付ける `Cache-Control` を設定する。
 *
 * パスコード保護の文書とフォルダ、認証ヘッダー付きの要求、有効期限を過ぎた文書は、
 * エッジキャッシュの混入を防ぐため、共有キャッシュに載せない。
 * それ以外は、文書の有効期限を超えて配信されないように、有効期限で切り詰めた値にする。
 *
 * @param c - 要求のコンテキスト。
 * @param doc - 文書。
 * @param access - 閲覧の判定の結果。
 * @param now - 現在日時。
 * @param kind - 一覧 (更新で変わる) か、本文 (番号ごとに不変) か。
 */
function setRevisionCacheControl(
  c: Context<AppEnv>,
  doc: DocumentViewTarget,
  access: Extract<DocumentViewAccess, { status: 'granted' }>,
  now: Date,
  kind: 'list' | 'detail',
) {
  if (
    doc.visibility === 'protected' ||
    access.protectedFolder ||
    access.bearerToken ||
    access.isExpired
  ) {
    c.header('Cache-Control', 'private, no-cache, no-store');
    c.header('Vary', 'Accept-Encoding, Authorization');
    return;
  }
  // 過去の版の本文は変わらないが、削除や凍結を反映するため、長く保持させない。
  c.header(
    'Cache-Control',
    kind === 'list'
      ? calculateDocumentCacheControl(doc.expires_at, now)
      : calculateAssetCacheControl(doc.expires_at, now),
  );
}

/**
 * リビジョン一覧の取得エンドポイント(`GET /api/documents/:id/revisions`)。
 *
 * 文書を更新するたびに残る、置き換えられた版の一覧を、新しい版から順に返す。本文は含めない。
 * 文書の本文を閲覧できる要求に限り、取得できる。判定は文書の詳細の取得と同じ規則で行い、
 * パスコード保護の文書やフォルダには、閲覧の認証 (特権トークン、閲覧トークン、所有者) を要する。
 * 利用者の識別子は返さず、更新者が利用者かトークンのみかと、更新の経路 (`api` または `mcp`) を返す。
 */
documentsRouter.get('/:id/revisions', async (c) => {
  const authorized = await authorizeRevisionView(c);
  if ('response' in authorized) {
    return authorized.response;
  }
  const { doc, access, now } = authorized;

  let rows: RevisionListRow[] = [];
  try {
    const result = await c.env.DB.prepare(
      `SELECT revision_number, title, created_at, created_by_user_id, created_via
      FROM document_revisions
      WHERE document_id = ?
      ORDER BY revision_number DESC`,
    )
      .bind(doc.id)
      .all<RevisionListRow>();
    // 無効にした文書は、履歴の削除が途中で止まって行が残っていても返さない。
    rows = doc.revisions_enabled === 1 ? (result.results ?? []) : [];
  } catch (error) {
    console.error('D1リビジョン一覧取得エラー:', error);
    return c.json(
      { error: { message: 'リビジョンの参照に失敗しました。' } },
      500,
    );
  }

  setRevisionCacheControl(c, doc, access, now, 'list');
  const responsePayload: DocumentRevisionListResponse = {
    enabled: doc.revisions_enabled === 1,
    items: rows.map((row) => ({
      revisionNumber: row.revision_number,
      title: row.title,
      createdAt: row.created_at,
      createdByKind: row.created_by_user_id ? 'user' : 'token',
      createdVia: row.created_via,
    })),
  };
  return c.json(responsePayload, 200);
});

/**
 * 指定したリビジョンの本文の取得エンドポイント(`GET /api/documents/:id/revisions/:rev`)。
 *
 * 置き換えられた版のタイトルと Markdown 本文を返す。閲覧の規則は、一覧と同じ。
 * 番号の形式が不正な場合は 400、該当のリビジョンが無い場合、または本文の実体が失われている場合は 404 を返す。
 * 本文中の画像の URL は、更新の時点のまま返す。
 */
documentsRouter.get('/:id/revisions/:rev', async (c) => {
  const authorized = await authorizeRevisionView(c);
  if ('response' in authorized) {
    return authorized.response;
  }
  const { doc, access, now } = authorized;

  const revisionNumber = documentRevisionNumberParamSchema.safeParse(
    c.req.param('rev'),
  );
  if (!revisionNumber.success) {
    c.header('Cache-Control', 'no-store');
    return c.json(
      { error: { message: 'リビジョン番号の形式が不正です。' } },
      400,
    );
  }

  const notFound = () => {
    c.header('Cache-Control', 'no-store');
    return c.json({ error: { message: 'リビジョンが見つかりません。' } }, 404);
  };
  if (doc.revisions_enabled !== 1) {
    return notFound();
  }

  let row: RevisionDetailRow | null = null;
  try {
    row = await c.env.DB.prepare(
      `SELECT revision_number, title, content_r2_key, created_at,
        created_by_user_id, created_via
      FROM document_revisions
      WHERE document_id = ? AND revision_number = ?`,
    )
      .bind(doc.id, revisionNumber.data)
      .first<RevisionDetailRow>();
  } catch (error) {
    console.error('D1リビジョン取得エラー:', error);
    return c.json(
      { error: { message: 'リビジョンの参照に失敗しました。' } },
      500,
    );
  }
  if (!row) {
    return notFound();
  }

  let content: string | null = null;
  try {
    // 読み取りの失敗を欠落と扱わないように、バインディングの例外はそのまま送出させる。
    const object = await c.env.BUCKET.get(row.content_r2_key);
    content = object
      ? await readR2ObjectText(row.content_r2_key, object)
      : await getR2Text(
          c.env.BUCKET,
          row.content_r2_key,
          resolveR2FallbackCredentials(c.env),
        );
  } catch (error) {
    console.error('R2リビジョン本文読み込みエラー:', error);
    return c.json(
      { error: { message: 'リビジョンの本文の読み込みに失敗しました。' } },
      500,
    );
  }
  if (content === null) {
    console.error(`R2オブジェクト欠落エラー: ${row.content_r2_key}`);
    return notFound();
  }

  setRevisionCacheControl(c, doc, access, now, 'detail');
  const responsePayload: DocumentRevisionDetailResponse = {
    revisionNumber: row.revision_number,
    title: row.title,
    createdAt: row.created_at,
    createdByKind: row.created_by_user_id ? 'user' : 'token',
    createdVia: row.created_via,
    content,
  };
  return c.json(responsePayload, 200);
});

/**
 * 履歴の保存の設定変更エンドポイント(`PATCH /api/documents/:id/revisions`)。
 *
 * 文書の更新で置き換えられる版を、リビジョンとして残すかどうかを切り替える。既定は無効。
 * 特権 `edit` 権限 (特権トークン、所有者のセッションと PAT) の持ち主だけが実行できる。
 * 有効から無効へ変えると、その文書の履歴の行と R2 の本文をすべて削除し、元には戻せない。
 * 無効の指定は、すでに無効の文書でも、残っている履歴を削除する (途中で止まった削除をやり直せるため)。
 * 削除した件数は `deletedCount` で返す。文書が削除された場合は 404 を返す。
 * 回数は、IP と PAT の利用者の単位で制限する。
 */
documentsRouter.patch(
  '/:id/revisions',
  createRateLimitMiddleware({
    action: 'document-revision-settings',
    limit: RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_WINDOW_SECONDS,
  }),
  createPatUserRateLimitMiddleware({
    action: 'document-revision-settings-pat-user',
    limit: RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_REVISION_SETTINGS_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('edit'),
  createEditScopeMiddleware(),
  async (c) => {
    c.header('Cache-Control', 'no-store');
    const id = c.get('authDoc')!.id;

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { error: { message: '不正なJSON形式のリクエスト。' } },
        400,
      );
    }
    const parseResult =
      documentRevisionSettingsRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return c.json(
        {
          error: {
            message: '履歴の保存の指定の検証に失敗しました。',
            details: z.flattenError(parseResult.error),
          },
        },
        400,
      );
    }
    const { enabled } = parseResult.data;

    let deletedCount = 0;
    let deletedKeys: string[] = [];
    try {
      // 先に設定を切り替えてから、履歴を削除する。
      // 無効の設定を確定した後は、リビジョンが追加されないため、削除の対象にならない行が残らない。
      const switched = await c.env.DB.prepare(
        `UPDATE documents SET revisions_enabled = ?
        WHERE id = ? AND status != 'deleted'`,
      )
        .bind(enabled ? 1 : 0, id)
        .run();
      if (switched.meta.changes === 0) {
        return c.json(
          { error: { message: 'ドキュメントが見つかりません。' } },
          404,
        );
      }

      if (!enabled) {
        const { results } = await c.env.DB.prepare(
          'SELECT content_r2_key FROM document_revisions WHERE document_id = ?',
        )
          .bind(id)
          .all<{ content_r2_key: string }>();
        deletedKeys = results.map((row) => row.content_r2_key);
        if (deletedKeys.length > 0) {
          const deleted = await c.env.DB.prepare(
            'DELETE FROM document_revisions WHERE document_id = ?',
          )
            .bind(id)
            .run();
          deletedCount = deleted.meta.changes;
        }
      }
    } catch (error) {
      console.error('D1履歴の保存の設定変更エラー:', error);
      return c.json(
        { error: { message: 'データベースの更新に失敗しました。' } },
        500,
      );
    }

    // 行を削除した後に、どのリビジョンも参照しない本文だけを削除する。失敗は応答に影響しない。
    await discardRevisionObjects(c.env.DB, c.env.BUCKET, deletedKeys);

    const payload: DocumentRevisionSettingsResponse = { enabled, deletedCount };
    return c.json(payload, 200);
  },
);

/**
 * ドキュメント本文およびメタデータの更新エンドポイント(`PUT /api/documents/:id`)。
 *
 * `modify` または `edit` の権限を持つ要求のみ実行可能。
 * 公開範囲(`visibility`)とパスコード(`passcode`)の指定には `edit` 権限が要り、
 * `modify` で指定した場合は、値が現在と同じでも何も変更せず 403 を返す。
 * 本文用 R2 キーおよび添付アセットの実体存在を確認した上で、公開範囲(`visibility`)や
 * パスコード(`passcode`)の設定更新、D1 の `documents` レコード更新、および `attachments` レコード群の入れ替えをアトミックに実行する。
 * 他の文書が参照する R2 キーを指定した場合は、何も変更せず 409 を返す。
 * 認可の後に文書が変更された場合 (有効期限の延長など) も、何も変更せず 409 を返す。
 * `expectedUpdatedAt` を指定し、保存済みの更新日時と一致しない場合も、何も変更せず 409 を返す。
 * このときの応答は、`error.details.reason` が `document_modified` である。
 * 未指定の更新は、他の更新を検知せず上書きする。
 * 認可の後に削除された場合は 404、凍結された場合は 403 を返す。
 * 回数は、IP と PAT の利用者の単位で制限する。
 * 更新完了後は `Cache-Control: no-store` を返却する。
 */
documentsRouter.put(
  '/:id',
  createRateLimitMiddleware({
    action: 'document-update',
    limit: RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
  }),
  createPatUserRateLimitMiddleware({
    action: 'document-update-pat-user',
    limit: RATE_LIMIT_DOCUMENT_UPDATE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_UPDATE_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('modify'),
  createEditScopeMiddleware(),
  async (c) => {
    const authDoc = c.get('authDoc')!;
    const id = authDoc.id;

    // 同時編集中は、本文のキーを変える更新を断る。部屋が基準にした本文を、部屋の外から書き換えさせない。
    if (isCollabLeaseActive(authDoc.collab_until)) {
      return c.json({ error: { message: COLLAB_ACTIVE_MESSAGE } }, 409);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            message: '不正なJSON形式のリクエスト。',
          },
        },
        400,
      );
    }

    const parsed = documentUpdateRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: 'リクエストパラメータの検証に失敗しました。',
            details: z.flattenError(parsed.error),
          },
        },
        400,
      );
    }

    const {
      title,
      description,
      contentR2Key,
      attachments,
      visibility,
      passcode,
      ogpImage,
      expectedUpdatedAt,
    } = parsed.data;

    // 指定を黙って無視すると、変更に成功したように見えるため、拒否する。
    if (
      c.get('tokenRole') !== 'edit' &&
      (visibility !== undefined || passcode !== undefined)
    ) {
      return c.json(
        {
          error: {
            message: '公開範囲とパスコードを変更する権限がありません。',
          },
        },
        403,
      );
    }

    // 編集の元にした版の後に更新されている場合は、他の検証や書き込みより前に断る。
    if (
      expectedUpdatedAt !== undefined &&
      expectedUpdatedAt !== authDoc.updated_at
    ) {
      return respondDocumentModified(c);
    }

    if (!isValidR2Key(contentR2Key)) {
      return c.json(
        {
          error: {
            message: '無効な本文R2オブジェクトキーです。',
          },
        },
        400,
      );
    }

    /** 既存ドキュメントの失効設定から期待されるR2プレフィックス。 */
    const expectedPrefix = resolveDocumentExpectedPrefix(authDoc);

    if (
      !contentR2Key.startsWith(expectedPrefix) &&
      !contentR2Key.startsWith('temp/uploads/')
    ) {
      return c.json(
        {
          error: {
            message:
              '既存ドキュメントの有効期限プレフィックスと本文ストレージキーが一致しません。',
          },
        },
        400,
      );
    }

    for (const attachment of attachments) {
      if (!isValidR2Key(attachment.r2Key)) {
        return c.json(
          {
            error: {
              message: `無効な添付ファイルR2オブジェクトキーです: ${attachment.fileName}`,
            },
          },
          400,
        );
      }
      if (
        !attachment.r2Key.startsWith(expectedPrefix) &&
        !attachment.r2Key.startsWith('temp/uploads/')
      ) {
        return c.json(
          {
            error: {
              message: `添付ファイル「${attachment.fileName}」のストレージキーが有効期限プレフィックスと一致しません。`,
            },
          },
          400,
        );
      }
    }

    // 保護された文書の情報は画像に出せないため、OGP 画像は公開と限定公開の文書に限る。
    if (ogpImage) {
      let isFolderProtected = false;
      if (authDoc.folder_id) {
        try {
          const folder = await findFolderById(c.env.DB, authDoc.folder_id);
          isFolderProtected = folder?.effective_visibility === 'protected';
        } catch (error) {
          console.error('D1フォルダ参照エラー:', error);
          return c.json(
            { error: { message: 'データベースの参照に失敗しました。' } },
            500,
          );
        }
      }
      if (
        (visibility ?? authDoc.visibility) === 'protected' ||
        isFolderProtected
      ) {
        return c.json({ error: { message: OGP_IMAGE_PROTECTED_MESSAGE } }, 400);
      }
    }

    const r2Creds = resolveR2FallbackCredentials(c.env);

    const contentObject = await headR2Object(
      c.env.BUCKET,
      contentR2Key,
      r2Creds,
    );
    if (!contentObject) {
      return c.json(
        {
          error: {
            message: '指定された本文ファイルがストレージに存在しません。',
          },
        },
        400,
      );
    }

    if (!isAcceptableContentObject(contentObject)) {
      return c.json(
        {
          error: {
            message: '本文ファイルの大きさまたは形式が不正です。',
          },
        },
        400,
      );
    }

    if (attachments.length > 0) {
      const checkResults = await Promise.all(
        attachments.map(async (attachment) => {
          const object = await headR2Object(
            c.env.BUCKET,
            attachment.r2Key,
            r2Creds,
          );
          return { attachment, object };
        }),
      );

      const missing = checkResults.find((result) => !result.object);
      if (missing) {
        return c.json(
          {
            error: {
              message: `指定された添付ファイルがストレージに存在しません: ${missing.attachment.fileName}`,
            },
          },
          400,
        );
      }

      const mismatched = checkResults.find(
        ({ attachment, object }) =>
          object && !matchesDeclaredAttachment(object, attachment),
      );
      if (mismatched) {
        return c.json(
          {
            error: {
              message: `添付ファイルの大きさまたは形式が申告と一致しません: ${mismatched.attachment.fileName}`,
            },
          },
          400,
        );
      }
    }

    if (ogpImage) {
      const rejection = await checkOgpImage({
        bucket: c.env.BUCKET,
        credentials: r2Creds,
        ogpImage,
        expectedPrefix,
        reservedKeys: [
          contentR2Key,
          ...attachments.map((attachment) => attachment.r2Key),
        ],
      });
      if (rejection) {
        return c.json({ error: { message: rejection } }, 400);
      }
    }

    // 所有者のいる文書は、この文書の以前の分を除いた使用量に、新しい本文と添付と OGP 画像を足して確かめる。
    if (authDoc.owner_user_id && authDoc.owner_provider) {
      const rejected = await respondIfStorageQuotaExceeded(
        c,
        {
          ownerProvider: authDoc.owner_provider,
          ownerUserId: authDoc.owner_user_id,
        },
        {
          documents: 0,
          bytes:
            contentObject.size +
            attachments.reduce((sum, att) => sum + att.fileSize, 0) +
            (ogpImage?.fileSize ?? 0) +
            // 履歴を保存する文書は、置き換える版がリビジョンとして増える。
            (authDoc.revisions_enabled === 1 ? (authDoc.content_size ?? 0) : 0),
        },
        id,
      );
      if (rejected) {
        return rejected;
      }
    }

    const finalVisibility = visibility ?? authDoc.visibility;
    let finalPasscodeHash = authDoc.passcode_hash;

    if (visibility !== undefined) {
      if (finalVisibility === 'protected') {
        if (passcode) {
          finalPasscodeHash = await hashPasscode(passcode);
        } else if (!finalPasscodeHash) {
          return c.json(
            {
              error: {
                message: `パスコード保護設定時は${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字のパスコードが必須です。`,
              },
            },
            400,
          );
        }
      } else {
        finalPasscodeHash = null;
      }
    } else if (passcode) {
      if (finalVisibility === 'protected') {
        finalPasscodeHash = await hashPasscode(passcode);
      }
    }

    const updatedAt = new Date().toISOString();

    // 保護の設定を変えない更新では、対象の列を書かない。
    // 認可の時点で読んだ値を書き戻すと、処理中に行われた変更が失われる。
    const changesProtection =
      visibility !== undefined ||
      (Boolean(passcode) && finalVisibility === 'protected');

    // 他の文書が参照するキーを含む場合は、どの文も行を変更しない。
    const keysUnused = buildR2KeysUnusedCondition(id, [
      contentR2Key,
      ...attachments.map((attachment) => attachment.r2Key),
      ...(ogpImage ? [ogpImage.r2Key] : []),
    ]);

    // 認可した後に文書が変更された場合や、公開中でなくなった場合は、どの文も行を変更しない。
    // 有効期限の延長などが付け替えたキーや、別の操作が変えた保護の設定を、古い読み取りで上書きしないためである。
    // 文書の更新は `updated_at` を変えるため、batch の最後に置く。
    const unchanged = {
      sql: `EXISTS (
        SELECT 1 FROM documents
        WHERE id = ? AND updated_at = ? AND status = 'published'
          AND ${COLLAB_LEASE_FREE_SQL}
      )`,
      params: [id, authDoc.updated_at, new Date().toISOString()],
    };

    const documentStatement = c.env.DB.prepare(
      `UPDATE documents
      SET title = ?,
          description = ?,
          content_r2_key = ?,
          ${changesProtection ? 'visibility = ?, passcode_hash = ?,' : ''}
          updated_at = ?,
          content_size = ?,
          ogp_image_key = ?,
          ogp_image_size = ?
      WHERE id = ? AND ${keysUnused.sql} AND ${unchanged.sql}`,
    ).bind(
      title,
      description ?? null,
      contentR2Key,
      ...(changesProtection ? [finalVisibility, finalPasscodeHash] : []),
      updatedAt,
      contentObject.size,
      // 省略された更新は、題名や説明と食い違う古い画像を外す。
      ogpImage?.r2Key ?? null,
      ogpImage?.fileSize ?? 0,
      id,
      ...keysUnused.params,
      ...unchanged.params,
    );

    const deleteAttachmentsStatement = c.env.DB.prepare(
      `DELETE FROM attachments
      WHERE document_id = ? AND ${keysUnused.sql} AND ${unchanged.sql}`,
    ).bind(id, ...keysUnused.params, ...unchanged.params);

    const insertAttachmentStatements = attachments.map((att) => {
      return c.env.DB.prepare(
        `INSERT INTO attachments (
          id,
          document_id,
          file_name,
          file_size,
          mime_type,
          r2_key,
          created_at
        ) SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE ${keysUnused.sql} AND ${unchanged.sql}`,
      ).bind(
        att.id,
        id,
        att.fileName,
        att.fileSize,
        att.mimeType,
        att.r2Key,
        updatedAt,
        ...keysUnused.params,
        ...unchanged.params,
      );
    });

    // 置き換える現行の版を、リビジョンとして退避する。
    // 文の書き込みの条件は文書の更新と同じで、文書が更新されない場合は、リビジョンも追加しない。
    let revision: PreparedRevision | null = null;
    let revisionStatements: D1PreparedStatement[] = [];
    try {
      // 履歴の保存が無効な文書は、置き換える版を残さない。
      revision =
        authDoc.revisions_enabled === 1
          ? await prepareRevision(
              c.env.DB,
              c.env.BUCKET,
              authDoc,
              expectedPrefix,
            )
          : null;
      if (revision) {
        revisionStatements = buildRevisionStatements(c.env.DB, revision, {
          documentId: id,
          createdAt: updatedAt,
          actor: await resolveRevisionActor(c, {
            provider: authDoc.owner_provider,
            userId: authDoc.owner_user_id,
          }),
          via: 'api',
          guard: {
            sql: `${keysUnused.sql} AND ${unchanged.sql}`,
            params: [...keysUnused.params, ...unchanged.params],
          },
        });
      }
    } catch (error) {
      console.error('更新前の版の退避エラー:', error);
      if (revision) {
        await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
          revision.contentR2Key,
        ]);
      }
      return c.json(
        { error: { message: '更新前の版の退避に失敗しました。' } },
        500,
      );
    }

    try {
      const batchResults = await c.env.DB.batch([
        ...revisionStatements,
        deleteAttachmentsStatement,
        ...insertAttachmentStatements,
        documentStatement,
      ]);
      if (batchResults.at(-1)?.meta.changes === 0) {
        // 退避した本文は、どのリビジョンも参照しないため削除する。
        if (revision) {
          await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
            revision.contentR2Key,
          ]);
        }
        // どの文も書き込まれていない。原因を読み直して、応答を分ける。
        const current = await c.env.DB.prepare(
          'SELECT status, updated_at, collab_until FROM documents WHERE id = ?',
        )
          .bind(id)
          .first<{
            status: DocumentRecord['status'];
            updated_at: string;
            collab_until: string | null;
          }>();

        if (!current || current.status === 'deleted') {
          return c.json(
            { error: { message: 'ドキュメントが見つかりません。' } },
            404,
          );
        }
        if (current.status === 'suspended') {
          return c.json(
            {
              error: {
                message: '規約違反の通報により凍結されています。',
              },
            },
            403,
          );
        }
        // 認可の後に、同時編集が始まった。
        if (isCollabLeaseActive(current.collab_until)) {
          return c.json({ error: { message: COLLAB_ACTIVE_MESSAGE } }, 409);
        }
        if (
          current.status !== 'published' ||
          current.updated_at !== authDoc.updated_at
        ) {
          // 編集の元にした版を示した更新は、後の更新との統合が要るため、他の競合と区別して返す。
          if (expectedUpdatedAt !== undefined) {
            return respondDocumentModified(c);
          }
          return c.json(
            {
              error: {
                message:
                  '他の操作と競合したため、更新を中止しました。再度お試しください。',
              },
            },
            409,
          );
        }
        return c.json(
          {
            error: {
              message: new R2KeyInUseError().message,
            },
          },
          409,
        );
      }
    } catch (error) {
      console.error('D1ドキュメント更新エラー:', error);
      // 確定した後に届いた失敗の可能性があるため、参照の無い本文だけを削除する。
      if (revision) {
        await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
          revision.contentR2Key,
        ]);
      }
      return c.json(
        {
          error: {
            message: 'データベースの更新に失敗しました。',
          },
        },
        500,
      );
    }

    // 上限を超えて D1 から外れた古い版の本文と、確定の直前に履歴が無効になって参照されなくなった退避の本文を削除する。
    // どのリビジョンも参照しないキーだけが削除される。失敗は応答に影響しない。
    if (revision) {
      await discardRevisionObjects(c.env.DB, c.env.BUCKET, [
        revision.contentR2Key,
        ...revision.purgedR2Keys,
      ]);
    }

    // 文書から外れた古い OGP 画像を削除する。同じキーの指定し直しは、削除しない。
    if (authDoc.ogp_image_key && authDoc.ogp_image_key !== ogpImage?.r2Key) {
      await discardDetachedOgpImages(c.env.DB, c.env.BUCKET, [
        authDoc.ogp_image_key,
      ]);
    }

    // 貸出の期限が切れたまま接続が残る部屋は、基準の本文を失うため、部屋を捨てて接続を切る。
    await revokeCollabSessions(c.env, authDoc, 'changed');

    c.header('Cache-Control', 'no-store');

    const responsePayload: DocumentUpdateResponse = {
      id,
      url: `/p/${id}`,
      title,
      visibility: finalVisibility,
      description: description ?? null,
      expiresAt: authDoc.expires_at,
      createdAt: authDoc.created_at,
      updatedAt,
    };

    return c.json(responsePayload, 200);
  },
);

/**
 * 文書の整理エンドポイント(`PATCH /api/documents/:id/organize`)。
 *
 * フォルダへの移動 (`folderId`。`null` でフォルダから外す) と、タグの付け替え (`tags`。指定した内容で置き換える)
 * を、本文を送らずに行う。文書の `edit` 権限 (特権トークン、所有者のセッションと PAT) の持ち主に加え、
 * 文書が所属するフォルダの管理者 (オーナーのセッション、フォルダの `edit` トークン、オーナーの PAT) も実行できる。
 * 移動先のフォルダには、登録と同じく、投稿できる権限 (管理者、または投稿を受け付けるフォルダの閲覧認証) が要る。
 * 現在と同じフォルダを指定した場合は、投稿の権限を確かめない。
 * 認可の後に文書の所属が変わった場合は、何も書き込まずに 409 を返す。移動先のフォルダの祖先のタグの種類の上限
 * (`tag_limit`) を超える移動や、新しい種類のタグの付与も、何も書き込まずに 409 を返す。
 * 文書が削除された場合や、移動先のフォルダが無い場合は 404 を返す。
 * 回数は、IP と PAT の利用者の単位で制限する。
 */
documentsRouter.patch(
  '/:id/organize',
  createRateLimitMiddleware({
    action: 'document-organize',
    limit: RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_ORGANIZE_WINDOW_SECONDS,
  }),
  createPatUserRateLimitMiddleware({
    action: 'document-organize-pat-user',
    limit: RATE_LIMIT_DOCUMENT_ORGANIZE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_ORGANIZE_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('edit', { allowFolderAdmin: true }),
  createEditScopeMiddleware(),
  async (c) => {
    c.header('Cache-Control', 'no-store');
    const authDoc = c.get('authDoc')!;
    const id = authDoc.id;

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        { error: { message: '不正なJSON形式のリクエスト。' } },
        400,
      );
    }
    const parseResult = documentOrganizeRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return c.json(
        {
          error: {
            message: '整理の指定の検証に失敗しました。',
            details: z.flattenError(parseResult.error),
          },
        },
        400,
      );
    }
    const { folderId: requestedFolderId, tags } = parseResult.data;

    const currentFolderId = authDoc.folder_id ?? null;
    let nextFolderId = currentFolderId;
    if (requestedFolderId !== undefined) {
      nextFolderId = requestedFolderId;
      // 編集を保護フォルダに限る設定では、保護フォルダの外へ文書を移さない。
      if (requestedFolderId !== currentFolderId) {
        const scopeRejection = await respondIfEditNotAllowedInFolder(
          c,
          requestedFolderId,
        );
        if (scopeRejection) {
          return scopeRejection;
        }
      }
      if (requestedFolderId !== null && requestedFolderId !== currentFolderId) {
        try {
          const target = await findFolderById(c.env.DB, requestedFolderId);
          if (!target) {
            return c.json(
              { error: { message: 'フォルダが見つかりません。' } },
              404,
            );
          }
          const postCheck = await authorizeFolderPost(c, target);
          if (!postCheck.ok) {
            return postCheck.response;
          }
        } catch (error) {
          console.error('D1フォルダ参照エラー:', error);
          return c.json(
            { error: { message: 'データベースの参照に失敗しました。' } },
            500,
          );
        }
      }
    }

    const updatedAt = new Date().toISOString();
    // 認可の根拠にした所属が、書き込みの時点でも変わっていないことを条件にする。
    // 認可の後に別の要求が文書を移した場合に、その移動を古い値で巻き戻したり、
    // 権限を失ったフォルダの管理者がタグを変えたりしないためである。
    const moving = requestedFolderId !== undefined;
    const guardSql = ' AND folder_id IS ?';
    const guardBinds = [currentFolderId];
    const existsGuard = `EXISTS (SELECT 1 FROM documents WHERE id = ? AND status != 'deleted'${guardSql})`;

    // 順序は、タグの削除、文書の更新、タグの追加とする。
    // 上限の検査は DB のトリガーが行い、文書の所属が変わった後の状態で新しい種類を数える。
    // 先に外すタグを消しておくことで、移動と同時に付け替える場合に、外すタグが移動先の種類に数えられない。
    // 指定に残るタグは消さず、すでに付いているタグは追加しない。上限を下げた後も、今のタグを保てるようにするためである。
    // 追加の条件は、文書が削除されておらず、更新後の所属と、この要求の更新日時になっていることとする。
    // 文書の更新が認可後の変更で失敗した場合は、この条件も満たさず、タグだけが書き換わらない。
    // 別の要求が同じミリ秒に同じ移動先へ移した場合は、更新日時で見分けられない。
    // その場合に備え、1 文書のタグの上限も条件に含める。
    const statements = [];
    if (tags !== undefined) {
      const keepSql =
        tags.length > 0
          ? ` AND tag NOT IN (${tags.map(() => '?').join(', ')})`
          : '';
      statements.push(
        c.env.DB.prepare(
          `DELETE FROM document_tags WHERE document_id = ?${keepSql} AND ${existsGuard}`,
        ).bind(id, ...tags, id, ...guardBinds),
      );
    }
    statements.push(
      moving
        ? c.env.DB.prepare(
            `UPDATE documents SET folder_id = ?, updated_at = ?
            WHERE id = ? AND status != 'deleted'${guardSql}`,
          ).bind(nextFolderId, updatedAt, id, ...guardBinds)
        : c.env.DB.prepare(
            `UPDATE documents SET updated_at = ?
            WHERE id = ? AND status != 'deleted'${guardSql}`,
          ).bind(updatedAt, id, ...guardBinds),
    );
    const updateIndex = statements.length - 1;
    if (tags !== undefined) {
      statements.push(
        ...tags.map((tag) =>
          c.env.DB.prepare(
            `INSERT INTO document_tags (document_id, tag, doc_created_at, created_at)
            SELECT ?, ?, (SELECT created_at FROM documents WHERE id = ?), ?
            WHERE EXISTS (
              SELECT 1 FROM documents
              WHERE id = ? AND status != 'deleted' AND folder_id IS ? AND updated_at = ?
            ) AND NOT EXISTS (
              SELECT 1 FROM document_tags WHERE document_id = ? AND tag = ?
            ) AND (
              SELECT COUNT(*) FROM document_tags WHERE document_id = ?
            ) < ?`,
          ).bind(
            id,
            tag,
            id,
            updatedAt,
            id,
            nextFolderId,
            updatedAt,
            id,
            tag,
            id,
            MAX_TAGS_PER_DOCUMENT,
          ),
        ),
      );
    }

    try {
      const results = await c.env.DB.batch(statements);
      if (results[updateIndex]?.meta.changes === 0) {
        // 削除済みか、認可の後に所属が変わったかを見分ける。
        const current = await c.env.DB.prepare(
          `SELECT 1 AS found FROM documents WHERE id = ? AND status != 'deleted'`,
        )
          .bind(id)
          .first<{ found: number }>();
        if (current) {
          return c.json(
            {
              error: {
                message:
                  '文書が同時に更新されました。内容を確認して、もう一度お試しください。',
              },
            },
            409,
          );
        }
        return c.json(
          { error: { message: 'ドキュメントが見つかりません。' } },
          404,
        );
      }
    } catch (error) {
      if (isForeignKeyError(error)) {
        return c.json(
          { error: { message: 'フォルダが見つかりません。' } },
          404,
        );
      }
      if (isFolderTagLimitError(error)) {
        return c.json({ error: { message: FOLDER_TAG_LIMIT_MESSAGE } }, 409);
      }
      console.error('D1ドキュメント整理エラー:', error);
      return c.json(
        { error: { message: 'データベースの更新に失敗しました。' } },
        500,
      );
    }

    let currentTags: string[];
    try {
      const { results } = await c.env.DB.prepare(
        'SELECT tag FROM document_tags WHERE document_id = ? ORDER BY tag',
      )
        .bind(id)
        .all<{ tag: string }>();
      currentTags = (results ?? []).map((row) => row.tag);
    } catch (error) {
      console.error('D1タグ取得エラー:', error);
      return c.json(
        { error: { message: 'データベースの参照に失敗しました。' } },
        500,
      );
    }

    // フォルダを移すと、保護の継承が変わり、接続中の参加者の閲覧の条件が変わる。
    if (moving && nextFolderId !== (authDoc.folder_id ?? null)) {
      await revokeCollabSessions(c.env, authDoc, 'access');
    }

    const payload: DocumentOrganizeResponse = {
      id,
      folderId: nextFolderId,
      tags: currentTags,
      updatedAt,
    };
    return c.json(payload, 200);
  },
);

/**
 * ドキュメント削除エンドポイント(`DELETE /api/documents/:id`)。
 *
 * 特権 `edit` 権限の持ち主に加え、文書が所属するフォルダの管理者も、投稿された文書を削除できる。
 * 対象レコードを `status = 'deleted'` に更新する論理削除を行い、以降の閲覧・更新を遮断する。
 * 認可の後に文書の所属が変わった場合は、削除せずに 409 を返す。
 */
documentsRouter.delete(
  '/:id',
  createRateLimitMiddleware({
    action: 'document-delete',
    limit: RATE_LIMIT_DOCUMENT_DELETE_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_DELETE_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('edit', { allowFolderAdmin: true }),
  createEditScopeMiddleware(),
  async (c) => {
    const authDoc = c.get('authDoc')!;
    const id = authDoc.id;
    const updatedAt = new Date().toISOString();

    try {
      // 認可の根拠にした所属が変わっていないことを条件にする。
      // 認可の後に別の要求が文書を移した場合に、元のフォルダの管理者が削除できないようにするためである。
      const result = await c.env.DB.prepare(
        `UPDATE documents
        SET status = 'deleted',
            updated_at = ?
        WHERE id = ? AND folder_id IS ?`,
      )
        .bind(updatedAt, id, authDoc.folder_id ?? null)
        .run();
      if (result.meta.changes === 0) {
        const current = await c.env.DB.prepare(
          `SELECT 1 AS found FROM documents WHERE id = ? AND status != 'deleted'`,
        )
          .bind(id)
          .first<{ found: number }>();
        if (current) {
          return c.json(
            {
              error: {
                message:
                  '文書が同時に更新されました。内容を確認して、もう一度お試しください。',
              },
            },
            409,
          );
        }
        return c.json(
          { error: { message: 'ドキュメントが見つかりません。' } },
          404,
        );
      }
    } catch (error) {
      console.error('D1ドキュメント削除エラー:', error);
      return c.json(
        {
          error: {
            message: 'データベースの更新に失敗しました。',
          },
        },
        500,
      );
    }

    // 接続中の参加者を切る。削除された文書へは、確定できない。
    await revokeCollabSessions(c.env, authDoc, 'gone');

    c.header('Cache-Control', 'no-store');

    const responsePayload: DocumentDeleteResponse = {
      success: true,
      id,
    };

    return c.json(responsePayload, 200);
  },
);

/**
 * ドキュメント再公開および有効期限延長エンドポイント(`POST /api/documents/:id/renew`)。
 *
 * 特権 `edit` トークン保持者のみ実行可能。
 * 現在時刻を起点に指定プリセットから有効期限を再計算し、`status = 'published'` に復帰させる。
 * R2 上の Markdown 本文および添付アセットをコピーして起算日(Creation Time)を更新する。
 * 有効期限のプレフィックスが変わるオブジェクトは新しいキーへコピーし(添付が移る場合は本文も移す)、
 * 本文中の画像参照 URL (`/api/assets/...`) を新キーへ一括置換した上で、D1 のドキュメント情報および添付キーをアトミックに更新する。
 * 旧キーの実体は D1 の更新後に削除し、いずれかの文書が参照するキーは残す。削除の失敗は応答に影響しない。
 *
 * 本文か添付の実体が無い場合は 410、処理中に文書が変更された場合は 409 を返す。
 * OGP 画像は本文から再生成できる派生物のため、実体が無い場合は再公開を止めず、画像だけを外す。
 * 本文が上限を超える場合 (画像の URL の置換で超える場合を含む) は、何も書き込まずに 413 を返す。
 * 所有者のいない文書を無期限 (`never`) へ再公開する要求は、何も書き込まずに 403 を返す。
 * いずれの場合も D1 は変更せず、旧キーを削除しない。中止した場合は、この要求が作ったコピー先を削除する。
 * `permanent/` に置かれたままの添付は書き直さず、キーが変わらない添付の D1 の行も更新しない。
 * リビジョンの本文も、添付と同じ規則で新しいプレフィックスへ移す。実体の無いリビジョンは、再公開を止めずに、そのまま残す。
 * 過去のリビジョンの本文中の画像の URL は、書き換えない。
 */
documentsRouter.post(
  '/:id/renew',
  createRateLimitMiddleware({
    action: 'document-renew',
    limit: RATE_LIMIT_DOCUMENT_RENEW_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_RENEW_WINDOW_SECONDS,
  }),
  createDocumentAuthMiddleware('edit'),
  createEditScopeMiddleware(),
  async (c) => {
    const authDoc = c.get('authDoc')!;
    const id = authDoc.id;

    // 再公開は、有効期限の変更で本文のキーを付け替えるため、同時編集中は断る。
    if (isCollabLeaseActive(authDoc.collab_until)) {
      return c.json({ error: { message: COLLAB_ACTIVE_MESSAGE } }, 409);
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            message: '不正なJSON形式のリクエスト。',
          },
        },
        400,
      );
    }

    const parsed = documentRenewRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: 'リクエストパラメータの検証に失敗しました。',
            details: z.flattenError(parsed.error),
          },
        },
        400,
      );
    }

    const { expiration } = parsed.data;

    // 匿名の文書を無期限にすると、R2 のライフサイクルで消えなくなる。
    // 編集用トークンを持っていても、文書をアカウントに保存してからに限る。
    if (expiration === 'never' && !authDoc.owner_user_id) {
      return c.json(
        { error: { message: NEVER_EXPIRATION_OWNER_REQUIRED_MESSAGE } },
        403,
      );
    }

    const now = new Date();
    const newExpiresAt = calculateExpiresAt(expiration, now);
    const updatedAt = now.toISOString();

    /** 延長後の有効期限プリセットに対応する新プレフィックス。 */
    const newPrefix = getExpirationPrefix(expiration);
    /** ライフサイクルで消えない、無期限のプレフィックス。 */
    const permanentPrefix = getExpirationPrefix('never');
    const oldContentKey = authDoc.content_r2_key;
    const r2Creds = resolveR2FallbackCredentials(c.env);
    const conflictBody = {
      error: {
        message:
          '他の操作と競合したため、再公開を中止しました。再度お試しください。',
      },
    };

    /**
     * コピー元が無い場合の応答を返す。
     * 別の操作が文書を更新して旧キーを削除した場合は、欠落ではなく競合とする。
     */
    const respondMissingSource = async () => {
      const current = await c.env.DB.prepare(
        'SELECT updated_at FROM documents WHERE id = ?',
      )
        .bind(id)
        .first<{ updated_at: string }>();
      if (current && current.updated_at !== authDoc.updated_at) {
        return c.json(conflictBody, 409);
      }
      return c.json(
        {
          error: {
            message: '再公開に必要なファイルがストレージに存在しません。',
          },
        },
        410,
      );
    };

    /** 本文が上限を超える場合の応答。 */
    const respondContentTooLarge = () =>
      c.json(
        {
          error: {
            message: `本文が上限 (${MAX_SINGLE_FILE_SIZE / (1024 * 1024)}MB) を超えるため、再公開できません。`,
          },
        },
        413,
      );

    /** 参照を付け替えた後に削除する旧キー。 */
    let replacedKeys: string[] = [];

    /** この要求が新しく作るコピー先のキー。中止した場合に、どの文書も参照していなければ削除する。 */
    const createdKeys: string[] = [];

    /** D1 の更新が確定した後は `true`。 */
    let isCommitted = false;

    /**
     * 中止した場合に、この要求が作ったコピー先を削除する。
     *
     * D1 の更新が確定していた場合は削除しない。確定したかどうかが分からない失敗では、
     * 文書がコピー先を参照しているかを読み直して確かめる。
     * 参照を確かめられない場合も削除せず、残すことを選ぶ。削除の失敗は記録に留める。
     */
    const discardCreatedKeys = async () => {
      if (isCommitted || createdKeys.length === 0) {
        return;
      }
      try {
        const referenced = new Set([
          ...(await findReferencedR2Keys(c.env.DB, createdKeys)),
          ...(await findReferencedRevisionKeys(c.env.DB, createdKeys)),
        ]);
        const deletions = await Promise.allSettled(
          createdKeys
            .filter((key) => !referenced.has(key))
            .map((key) => c.env.BUCKET.delete(key)),
        );
        const failure = deletions.find(
          (result) => result.status === 'rejected',
        );
        if (failure) {
          throw failure.reason;
        }
      } catch (error) {
        console.warn('中止した再公開のコピー先の削除に失敗しました。', error);
      }
    };

    try {
      // 読み取りの失敗を欠落と扱わないように、バインディングの例外はそのまま送出させる。
      const contentObject = await c.env.BUCKET.get(oldContentKey);
      /** 置換対象となる Markdown 本文テキスト。 */
      let updatedContentText = contentObject
        ? await readR2ObjectText(oldContentKey, contentObject)
        : await getR2Text(c.env.BUCKET, oldContentKey, r2Creds);
      if (updatedContentText === null) {
        return await respondMissingSource();
      }

      const { results: attachments } = await c.env.DB.prepare(
        'SELECT id, r2_key, file_size FROM attachments WHERE document_id = ?',
      )
        .bind(id)
        .all<{ id: string; r2_key: string; file_size: number }>();

      const { results: revisions } = await c.env.DB.prepare(
        `SELECT id, revision_number, content_r2_key
        FROM document_revisions WHERE document_id = ?`,
      )
        .bind(id)
        .all<{
          id: string;
          revision_number: number;
          content_r2_key: string;
        }>();

      /** 旧キーから新キーへの対応。同じキーを複数回持つ文書があるため、重複を除く。 */
      const keyMigrations = new Map(
        attachments.map((att) => [
          att.r2_key,
          relocateR2Key(att.r2_key, newPrefix),
        ]),
      );
      // 添付が移る場合は本文の画像 URL が変わる。公開中の本文を D1 の確定前に
      // 書き換えないように、本文のプレフィックスが同じでも新しいキーへ保存する。
      const attachmentsMove = [...keyMigrations].some(
        ([oldKey, newKey]) => oldKey !== newKey,
      );
      /** 本文の保存先の R2 オブジェクトキー。 */
      const newContentKey = attachmentsMove
        ? createUniqueR2Key(oldContentKey, newPrefix)
        : relocateR2Key(oldContentKey, newPrefix);
      keyMigrations.set(oldContentKey, newContentKey);
      /** 添付ファイルの新キー移行情報一覧。 */
      const attachmentMigrations = attachments.map((att) => ({
        id: att.id,
        oldR2Key: att.r2_key,
        newR2Key: keyMigrations.get(att.r2_key)!,
      }));

      for (const { oldR2Key, newR2Key } of attachmentMigrations) {
        if (oldR2Key !== newR2Key) {
          updatedContentText = updatedContentText
            .replaceAll(`/api/assets/${oldR2Key}`, `/api/assets/${newR2Key}`)
            .replaceAll(
              `/api/assets/${encodeURI(oldR2Key)}`,
              `/api/assets/${encodeURI(newR2Key)}`,
            );
        }
      }

      // 画像の URL のプレフィックスが長くなると、本文が大きくなる。上限を超える本文は読み込めなくなるため、
      // コピーの前に断り、何も書き込まない。
      /** 置換した後の本文の大きさ (バイト)。 */
      const newContentSize = Buffer.byteLength(updatedContentText, 'utf8');
      if (newContentSize > MAX_SINGLE_FILE_SIZE) {
        return respondContentTooLarge();
      }

      // 再公開する文書は、集計から除いて、新しい本文と添付の分を足す。猶予の期間も過ぎた文書を戻す場合は、文書数も増える。
      // コピーの前に確かめ、何も書き込まない。
      if (authDoc.owner_user_id && authDoc.owner_provider) {
        const rejected = await respondIfStorageQuotaExceeded(
          c,
          {
            ownerProvider: authDoc.owner_provider,
            ownerUserId: authDoc.owner_user_id,
          },
          {
            documents: 1,
            bytes:
              newContentSize +
              attachments.reduce((sum, att) => sum + att.file_size, 0) +
              (authDoc.ogp_image_size ?? 0),
          },
          id,
        );
        if (rejected) {
          return rejected;
        }
      }

      /** OGP 画像の移動先のキー。画像が無い文書では `null`。 */
      const oldOgpKey = authDoc.ogp_image_key ?? null;
      let newOgpKey = oldOgpKey ? relocateR2Key(oldOgpKey, newPrefix) : null;

      /** 本文以外の添付。本文は画像 URL を置換して保存するため、別に扱う。 */
      const attachmentEntries = [...keyMigrations].filter(
        ([oldKey]) => oldKey !== oldContentKey,
      );
      /**
       * `permanent/` に置かれたままの添付。ライフサイクルの起点を更新する必要が無いため書き直さず、実体の存在だけを確かめる。
       */
      const permanentEntries = attachmentEntries.filter(
        ([oldKey, newKey]) =>
          oldKey === newKey && newKey.startsWith(permanentPrefix),
      );
      const attachmentCopies = attachmentEntries.filter(
        (entry) => !permanentEntries.includes(entry),
      );
      createdKeys.push(
        ...attachmentCopies
          .filter(([oldKey, newKey]) => oldKey !== newKey)
          .map(([, newKey]) => newKey),
      );
      if (newContentKey !== oldContentKey) {
        createdKeys.push(newContentKey);
      }
      if (oldOgpKey && newOgpKey && oldOgpKey !== newOgpKey) {
        createdKeys.push(newOgpKey);
      }

      // 1 件の失敗で先に抜けると、実行中のコピーが中止の後始末より後に書き込まれ、参照の無い実体が残る。
      // 全件の完了を待ってから、失敗を送出する。
      const copyResults = await Promise.allSettled([
        ...attachmentCopies.map(([oldKey, newKey]) =>
          copyR2Object(c.env.BUCKET, oldKey, newKey),
        ),
        // 読み取りの失敗を欠落と扱わないように、バインディングの例外はそのまま送出させる。
        ...permanentEntries.map(
          async ([key]) => (await c.env.BUCKET.head(key)) !== null,
        ),
      ]);
      // OGP 画像は本文から再生成できる派生物のため、実体が無くても再公開は止めず、画像だけを外す。
      // 期限切れの文書は、ライフサイクルで画像が先に消えていることがある。
      const ogpResult =
        oldOgpKey && newOgpKey
          ? await Promise.allSettled([
              oldOgpKey === newOgpKey && newOgpKey.startsWith(permanentPrefix)
                ? c.env.BUCKET.head(oldOgpKey).then((object) => object !== null)
                : copyR2Object(c.env.BUCKET, oldOgpKey, newOgpKey),
            ])
          : [];
      const copyFailure = [...copyResults, ...ogpResult].find(
        (result) => result.status === 'rejected',
      );
      if (copyFailure) {
        throw copyFailure.reason;
      }
      const copied = copyResults.map(
        (result) => result.status === 'fulfilled' && result.value,
      );
      if (copied.includes(false)) {
        await discardCreatedKeys();
        return await respondMissingSource();
      }

      // リビジョンの本文も、文書と同じプレフィックスへ移し、ライフサイクルの起点を更新する。
      // 履歴の欠落で再公開を止めないように、実体の無い版は移さず、行も書き換えない。
      const revisionEntries = revisions.map((revision) => ({
        id: revision.id,
        oldKey: revision.content_r2_key,
        newKey: relocateRevisionR2Key(
          revision.content_r2_key,
          newPrefix,
          id,
          revision.revision_number,
        ),
      }));
      createdKeys.push(
        ...revisionEntries
          .filter(({ oldKey, newKey }) => oldKey !== newKey)
          .map(({ newKey }) => newKey),
      );
      // 1 件の失敗で先に抜けると、実行中のコピーが中止の後始末より後に書き込まれ、参照の無い実体が残る。
      // 全件の完了を待ってから、失敗を送出する。
      const revisionResults = await Promise.allSettled(
        revisionEntries.map(({ oldKey, newKey }) =>
          oldKey === newKey && newKey.startsWith(permanentPrefix)
            ? c.env.BUCKET.head(oldKey).then((object) => object !== null)
            : copyR2Object(c.env.BUCKET, oldKey, newKey),
        ),
      );
      const revisionFailure = revisionResults.find(
        (result) => result.status === 'rejected',
      );
      if (revisionFailure) {
        throw revisionFailure.reason;
      }
      const revisionCopied = revisionResults.map(
        (result) => result.status === 'fulfilled' && result.value,
      );
      /** 実体を移せたリビジョンのうち、キーが変わるもの。 */
      const revisionMigrations = revisionEntries.filter(
        ({ oldKey, newKey }, index) =>
          revisionCopied[index] && oldKey !== newKey,
      );

      await c.env.BUCKET.put(newContentKey, updatedContentText, {
        httpMetadata: {
          contentType: 'text/markdown; charset=utf-8',
        },
      });

      // OGP 画像の実体が無かった場合は、画像を外す。コピー先は作られていない。
      const hasOgpImage =
        oldOgpKey !== null &&
        newOgpKey !== null &&
        ogpResult[0]?.status === 'fulfilled' &&
        ogpResult[0].value;
      if (!hasOgpImage) {
        newOgpKey = null;
      }

      // 読み取った後に文書が変更された場合は、どの文も行を変更しない。
      // 文書の更新は `updated_at` を変えるため、最後に実行する。
      const unchanged = {
        sql: `EXISTS (
          SELECT 1 FROM documents
          WHERE id = ? AND updated_at = ? AND status = ?
            AND ${COLLAB_LEASE_FREE_SQL}
        )`,
        params: [
          id,
          authDoc.updated_at,
          authDoc.status,
          new Date().toISOString(),
        ],
      };

      // キーが変わらない添付の行は、書き直さない。
      const attachmentStatements = attachmentMigrations
        .filter((migration) => migration.oldR2Key !== migration.newR2Key)
        .map((migration) =>
          c.env.DB.prepare(
            `UPDATE attachments SET r2_key = ? WHERE id = ? AND ${unchanged.sql}`,
          ).bind(migration.newR2Key, migration.id, ...unchanged.params),
        );
      const revisionStatements = revisionMigrations.map(
        ({ id: revisionId, newKey }) =>
          c.env.DB.prepare(
            `UPDATE document_revisions SET content_r2_key = ? WHERE id = ? AND ${unchanged.sql}`,
          ).bind(newKey, revisionId, ...unchanged.params),
      );
      const documentStatement = c.env.DB.prepare(
        `UPDATE documents
        SET expires_at = ?,
            status = 'published',
            updated_at = ?,
            content_r2_key = ?,
            content_size = ?,
            ogp_image_key = ?,
            ogp_image_size = ?
        WHERE id = ? AND ${unchanged.sql}`,
      ).bind(
        newExpiresAt,
        updatedAt,
        newContentKey,
        newContentSize,
        newOgpKey,
        newOgpKey ? (authDoc.ogp_image_size ?? 0) : 0,
        id,
        ...unchanged.params,
      );

      const batchResults = await c.env.DB.batch([
        ...attachmentStatements,
        ...revisionStatements,
        documentStatement,
      ]);
      if (batchResults.at(-1)?.meta.changes === 0) {
        await discardCreatedKeys();
        return c.json(conflictBody, 409);
      }
      isCommitted = true;

      replacedKeys = [
        ...[...keyMigrations]
          .filter(([oldKey, newKey]) => oldKey !== newKey)
          .map(([oldKey]) => oldKey),
        ...revisionMigrations.map(({ oldKey }) => oldKey),
        ...(oldOgpKey && oldOgpKey !== newOgpKey ? [oldOgpKey] : []),
      ];
    } catch (error) {
      await discardCreatedKeys();
      if (error instanceof R2ContentTooLargeError) {
        return respondContentTooLarge();
      }
      console.error('ドキュメント有効期限延長・ストレージ移行エラー:', error);
      return c.json(
        {
          error: {
            message: 'データベースまたはストレージの更新に失敗しました。',
          },
        },
        500,
      );
    }

    // 再公開は D1 の更新で確定しているため、削除の失敗は記録に留める。
    if (replacedKeys.length > 0) {
      try {
        const referenced = await findReferencedR2Keys(c.env.DB, replacedKeys);
        // 1 件の失敗で応答を先に返すと、残りの削除が打ち切られうるため、全件の完了を待つ。
        const deletions = await Promise.allSettled(
          replacedKeys
            .filter((key) => !referenced.has(key))
            .map((key) => c.env.BUCKET.delete(key)),
        );
        const failure = deletions.find(
          (result) => result.status === 'rejected',
        );
        if (failure) {
          throw failure.reason;
        }
      } catch (error) {
        console.warn('旧ストレージキーの削除に失敗しました。', error);
      }
    }

    // 貸出の期限が切れたまま接続が残る部屋は、基準の本文を失うため、部屋を捨てて接続を切る。
    await revokeCollabSessions(c.env, authDoc, 'changed');

    c.header('Cache-Control', 'no-store');

    const responsePayload: DocumentRenewResponse = {
      id,
      url: `/p/${id}`,
      expiresAt: newExpiresAt,
      updatedAt,
    };

    return c.json(responsePayload, 200);
  },
);

/**
 * パスコード照合エンドポイント(`POST /api/documents/:id/verify-passcode`)。
 *
 * 入力されたパスコードを保存済み `PBKDF2` ハッシュと定数時間比較で照合し、
 * 成功時に短期署名付き閲覧 `Cookie`(`JWT`) およびトークンを返却する。
 * 総当たりを抑えるため、IP(IPv6 は /64)とドキュメント ID の組ごとにレートリミットを適用する。
 * カウンタは `CacheRateLimitStore` の制約を持ち、試行回数の上限は保証しない。
 */
documentsRouter.post(
  '/:id/verify-passcode',
  createRateLimitMiddleware({
    action: 'verify-passcode',
    limit: RATE_LIMIT_VERIFY_PASSCODE_LIMIT,
    windowSeconds: RATE_LIMIT_VERIFY_PASSCODE_WINDOW_SECONDS,
    keyGenerator: (c) => {
      const ip = getRateLimitIpKey(c);
      const id = c.req.param('id') || 'unknown';
      return `verify-passcode:${ip}:${id}`;
    },
  }),
  async (c) => {
    const id = c.req.param('id');
    if (!id || !SLUG_PATTERN.test(id)) {
      return c.json(
        {
          error: {
            message: '無効なドキュメント識別子です。',
          },
        },
        400,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            message: '不正なJSON形式のリクエスト。',
          },
        },
        400,
      );
    }

    const parseResult = documentVerifyPasscodeRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return c.json(
        {
          error: {
            message: 'パスコードが入力されていません。',
            details: z.flattenError(parseResult.error),
          },
        },
        400,
      );
    }

    const { passcode } = parseResult.data;
    const nowIso = new Date().toISOString();

    type VerifyTarget = Pick<
      DocumentRecord,
      | 'id'
      | 'status'
      | 'expires_at'
      | 'visibility'
      | 'passcode_hash'
      | 'owner_user_id'
      | 'owner_provider'
      | 'folder_id'
    >;
    let doc: VerifyTarget | null = null;
    try {
      doc = await c.env.DB.prepare(
        `SELECT id, status, expires_at, visibility, passcode_hash,
                owner_user_id, owner_provider, folder_id
         FROM documents
         WHERE id = ?
         LIMIT 1`,
      )
        .bind(id)
        .first<VerifyTarget>();
    } catch (error) {
      console.error('D1パスコード照合クエリエラー:', error);
      return c.json(
        {
          error: {
            message: 'データベースの参照に失敗しました。',
          },
        },
        500,
      );
    }

    if (!doc || doc.status === 'deleted') {
      return c.json(
        {
          error: {
            message: 'ドキュメントが見つかりません。',
          },
        },
        404,
      );
    }

    if (doc.status === 'suspended') {
      return c.json(
        {
          error: {
            message: '規約違反の通報により凍結されています。',
          },
        },
        403,
      );
    }

    // 有効期限を過ぎた文書は、猶予の期間内に限り、所有者とフォルダ管理者にだけ照合を許す。
    // 取得 (`GET /:id`) と同じく、ほかの要求には、存在しない文書と同じ 404 を返す。
    if (doc.expires_at && doc.expires_at <= nowIso) {
      let isPermitted = false;
      if (doc.expires_at > calculateGraceCutoff(new Date(nowIso))) {
        try {
          isPermitted = await canAccessExpiredDocument(c, {
            ownerUserId: doc.owner_user_id,
            ownerProvider: doc.owner_provider,
            folderId: doc.folder_id ?? null,
          });
        } catch (error) {
          console.error('D1ドキュメント権限確認エラー:', error);
          return c.json(
            { error: { message: 'データベースの参照に失敗しました。' } },
            500,
          );
        }
      }
      if (!isPermitted) {
        return c.json(
          {
            error: {
              message: 'ドキュメントが見つかりません。',
            },
          },
          404,
        );
      }
    }

    if (doc.visibility !== 'protected' || !doc.passcode_hash) {
      return c.json(
        {
          error: {
            message: 'このドキュメントはパスコードで保護されていません。',
          },
        },
        400,
      );
    }

    const isMatched = await verifyPasscode(passcode, doc.passcode_hash);
    if (!isMatched) {
      return c.json(
        {
          error: {
            message: 'パスコードが一致しません。',
          },
        },
        401,
      );
    }

    const secret = resolveViewTokenSecret(c.env, doc.passcode_hash);
    const { token, expiresAt } = await createViewToken(doc.id, secret);

    c.header('Set-Cookie', buildPasscodeSetCookieHeader(doc.id, token));
    c.header('Cache-Control', 'no-store');

    const responsePayload: DocumentVerifyPasscodeResponse = {
      success: true,
      token,
      expiresAt,
    };

    return c.json(responsePayload, 200);
  },
);

/**
 * 匿名ドキュメント所有権移譲(`POST /api/documents/:id/claim`)エンドポイント。
 *
 * ログイン中ユーザーが特権管理トークン(`editToken`)を提示し、ドキュメントの所有権を自アカウントへ紐付ける。
 *
 * 処理手順:
 * 1. セッション検証: 未ログイン時は 401 を返却する。
 * 2. 識別子検証: `id` の形式が不正な場合は 400 を返却する。
 * 3. 管理トークン抽出: リクエスト本文または `Authorization` ヘッダーから `editToken` を抽出する。
 * 4. ドキュメント参照: 対象が存在しない・論理削除済みの場合は 404、凍結中は 403 を返却する。
 * 5. トークン照合: `edit_token_hash` に対する定数時間照合を行い、権限のないトークン(`modifyToken` 等)を遮断する。
 * 6. 所有者競合検証: 既に他者が所有している場合は 409 Conflict、同一ユーザーが再実行した場合は冪等に 200 OK を返却する。
 * 7. 条件付きアトミック更新: D1 データベース内のレコードを更新し、所有権を確定する。
 *
 * 1分あたり最大5リクエストのレートリミットを適用する。
 */
documentsRouter.post(
  '/:id/claim',
  createRateLimitMiddleware({
    action: 'document-claim',
    limit: RATE_LIMIT_DOCUMENT_CLAIM_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_CLAIM_WINDOW_SECONDS,
  }),
  async (c) => {
    const currentUser = await resolveSessionUser(c);

    if (!currentUser) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'ドキュメントの所有権を移譲するにはログインが必要です。',
          },
        },
        401,
      );
    }

    const id = c.req.param('id');
    if (!id || !SLUG_PATTERN.test(id)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '無効なドキュメント識別子です。',
          },
        },
        400,
      );
    }

    let editToken: string | null = null;
    try {
      const rawBody = await c.req.json();
      const parseResult = documentClaimRequestSchema.safeParse(rawBody);
      if (parseResult.success) {
        editToken = parseResult.data.editToken;
      }
    } catch {
      // JSON形式不正時はフォールバックとして Authorization ヘッダーを照合。
    }

    if (!editToken) {
      const authHeader = c.req.header('Authorization');
      const bearer = extractBearerToken(authHeader);
      if (bearer) {
        const parseResult = documentClaimRequestSchema.safeParse({
          editToken: bearer,
        });
        if (parseResult.success) {
          editToken = parseResult.data.editToken;
        }
      }
    }

    if (!editToken) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '有効な特権管理トークン(editToken)が指定されていません。',
          },
        },
        400,
      );
    }

    let doc: Pick<
      DocumentRecord,
      | 'id'
      | 'status'
      | 'expires_at'
      | 'edit_token_hash'
      | 'owner_user_id'
      | 'owner_provider'
    > | null = null;

    try {
      doc = await c.env.DB.prepare(
        `SELECT
          id,
          status,
          expires_at,
          edit_token_hash,
          owner_user_id,
          owner_provider
        FROM documents
        WHERE id = ?
        LIMIT 1`,
      )
        .bind(id)
        .first();
    } catch (error) {
      console.error('D1ドキュメントClaim参照エラー:', error);
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'データベースの参照に失敗しました。',
          },
        },
        500,
      );
    }

    if (!doc || doc.status === 'deleted') {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'ドキュメントが見つかりません。',
          },
        },
        404,
      );
    }

    if (doc.status === 'suspended') {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '規約違反の通報により凍結されています。',
          },
        },
        403,
      );
    }

    const isEditMatched = await verifyTokenHash(editToken, doc.edit_token_hash);
    if (!isEditMatched) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '操作を行う権限がありません。',
          },
        },
        403,
      );
    }

    if (
      doc.owner_user_id &&
      (doc.owner_user_id !== currentUser.providerUserId ||
        doc.owner_provider !== currentUser.provider)
    ) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'このドキュメントは既に別のアカウントに所有されています。',
          },
        },
        409,
      );
    }

    const nowIso = new Date().toISOString();

    if (
      doc.owner_user_id === currentUser.providerUserId &&
      doc.owner_provider === currentUser.provider
    ) {
      c.header('Cache-Control', 'no-store');
      const responsePayload: DocumentClaimResponse = {
        success: true,
        id: doc.id,
        ownerUserId: currentUser.providerUserId,
        ownerProvider: currentUser.provider,
        updatedAt: nowIso,
      };
      return c.json(responsePayload, 200);
    }

    try {
      const updateResult = await c.env.DB.prepare(
        `UPDATE documents
        SET owner_user_id = ?,
            owner_provider = ?,
            updated_at = ?
        WHERE id = ?
          AND status != 'deleted'
          AND status != 'suspended'
          AND (owner_user_id IS NULL OR (owner_user_id = ? AND owner_provider = ?))`,
      )
        .bind(
          currentUser.providerUserId,
          currentUser.provider,
          nowIso,
          doc.id,
          currentUser.providerUserId,
          currentUser.provider,
        )
        .run();

      const changes = updateResult.meta?.changes ?? 0;
      if (changes === 0) {
        c.header('Cache-Control', 'no-store');
        return c.json(
          {
            error: {
              message:
                'このドキュメントは既に別のアカウントに所有されています。',
            },
          },
          409,
        );
      }
    } catch (error) {
      console.error('D1ドキュメントClaim更新エラー:', error);
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '所有権の移譲処理に失敗しました。',
          },
        },
        500,
      );
    }

    c.header('Cache-Control', 'no-store');
    const responsePayload: DocumentClaimResponse = {
      success: true,
      id: doc.id,
      ownerUserId: currentUser.providerUserId,
      ownerProvider: currentUser.provider,
      updatedAt: nowIso,
    };
    return c.json(responsePayload, 200);
  },
);

/**
 * ドキュメント通報受付エンドポイント。
 *
 * 閲覧者からのスパム・規約違反等の通報を受け付け、D1 `abuse_reports` テーブルに記録する。
 * ボットによるスクリプト通報を防ぐため Turnstile 検証を必須とし、
 * エッジレートリミット(1分間3回)で連続した送信を抑える。
 * カウンタは `CacheRateLimitStore` の制約を持ち、上限は保証しない。
 * 通報元の IP アドレスは、プライバシー保護のためソルト付きの不可逆ハッシュにして保存する。
 * 同一IPからの多重通報は水増しを防ぐため再登録せず冪等に受付完了を返却する。
 *
 * 通報は記録するだけで、件数による自動の凍結は行わない。
 * 凍結と解除は、運用者が通報を確かめてから、
 * `scripts/suspend-document.ts` (`db:suspend:*`) と `scripts/unsuspend-document.ts` (`db:unsuspend:*`) で手動で行う。
 * マイグレーション `0003_security_and_auth.sql` の `idx_abuse_doc` のコメントは自動の凍結に触れるが、
 * その処理は実装していない。
 */
documentsRouter.post(
  '/:id/report',
  createRateLimitMiddleware({
    limit: RATE_LIMIT_DOCUMENT_REPORT_LIMIT,
    windowSeconds: RATE_LIMIT_DOCUMENT_REPORT_WINDOW_SECONDS,
    action: 'document-report',
  }),
  createTurnstileMiddleware({ required: true }),
  async (c) => {
    const id = c.req.param('id');

    // Slug形式の事前検証。
    if (!id || !SLUG_PATTERN.test(id)) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'ドキュメントが見つかりません。',
          },
        },
        404,
      );
    }

    // リクエストボディのパース。
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'リクエストボディが不正なJSON形式です。',
          },
        },
        400,
      );
    }

    // Zodスキーマによる入力検証。
    const parseResult = documentReportRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '入力内容に誤りがあります。',
            details: parseResult.error.flatten(),
          },
        },
        400,
      );
    }

    const { reason, details } = parseResult.data;

    // 対象ドキュメントの存在確認。
    let doc: { id: string; status: string } | null = null;
    try {
      doc = await c.env.DB.prepare(
        `SELECT id, status FROM documents WHERE id = ? LIMIT 1`,
      )
        .bind(id)
        .first<{ id: string; status: string }>();
    } catch (error) {
      console.error('D1ドキュメント存在確認クエリエラー:', error);
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'データベースの参照に失敗しました。',
          },
        },
        500,
      );
    }

    if (!doc || doc.status === 'deleted') {
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: 'ドキュメントが見つかりません。',
          },
        },
        404,
      );
    }

    // 既に凍結済みの場合は不要な書き込みを避け、200 OKを返却する。
    if (doc.status === 'suspended') {
      c.header('Cache-Control', 'no-store');
      const responsePayload: DocumentReportResponse = {
        success: true,
        message: '通報を受け付けました。',
      };
      return c.json(responsePayload, 200);
    }

    // クライアントIPのペッパー付きSHA-256ハッシュ化。
    const clientIp = getClientIp(c);
    const jwtSecret = resolveJwtSecret(c.env);
    const reporterIpHash = await hashClientIp(clientIp, jwtSecret);

    // 通報レコードの登録(複合ユニーク制約により同一IPの重複通報は INSERT OR IGNORE で自動スキップ)。
    try {
      const reasonText =
        details && details.trim().length > 0
          ? `${reason}: ${details.trim()}`
          : reason;
      const nowIso = new Date().toISOString();

      await c.env.DB.prepare(
        `INSERT OR IGNORE INTO abuse_reports (
          document_id,
          reporter_ip_hash,
          reason,
          created_at
        ) VALUES (?, ?, ?, ?)`,
      )
        .bind(id, reporterIpHash, reasonText, nowIso)
        .run();
    } catch (error) {
      console.error('D1通報登録エラー:', error);
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          error: {
            message: '通報の処理に失敗しました。',
          },
        },
        500,
      );
    }

    c.header('Cache-Control', 'no-store');
    const responsePayload: DocumentReportResponse = {
      success: true,
      message: '通報を受け付けました。',
    };
    return c.json(responsePayload, 200);
  },
);
