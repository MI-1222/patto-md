/**
 * 文書の登録 (`POST /`) のルーター。
 *
 * @module
 */

import {
  ANONYMOUS_UPLOAD_DISABLED_MESSAGE,
  documentCommitRequestSchema,
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
  RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS,
  type DocumentCommitResponse,
  type OwnerProvider,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { extractBearerToken } from '../../lib/auth/bearer.ts';
import { NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE } from '../../lib/policy/expiration-policy.ts';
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
import { isPat, parseUserId } from '../../lib/auth/pat.ts';
import { createPatUserRateLimitMiddleware } from '../../middlewares/pat-auth.ts';
import {
  getExpirationPrefix,
  resolveR2FallbackCredentials,
} from '../../lib/storage/r2.ts';
import {
  checkOgpImage,
  OGP_IMAGE_PROTECTED_MESSAGE,
} from '../../lib/documents/ogp-image.ts';
import {
  createDocument,
  DuplicateAttachmentIdError,
  R2KeyInUseError,
  SlugCollisionError,
} from '../../lib/documents/document-store.ts';
import { respondIfEditNotAllowedInFolder } from '../../middlewares/edit-scope.ts';
import { createRateLimitMiddleware } from '../../middlewares/rate-limit.ts';
import type { AppEnv } from '../../types.ts';
import {
  resolvePatAuth,
  resolveSessionUser,
} from '../../lib/auth/request-user.ts';
import { respondIfStorageQuotaExceeded } from './shared.ts';
import {
  parseJsonBody,
  respondDatabaseError,
  errorBody,
} from '../../lib/http/responses.ts';
import { sumAttachmentBytes } from '../../lib/storage/storage-quota.ts';
import {
  findAttachmentObjectError,
  findUploadKeyError,
  verifyContentObject,
} from '../../lib/documents/upload-verification.ts';

/**
 * 文書の登録 (`POST /api/documents`) のルーター。
 *
 * 文書を公開する流れの全体は次のとおり。署名の発行は `uploadRouter` が担う。
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Client as クライアント
 *   participant Api as API（Worker）
 *   participant R2
 *   participant D1
 *   Client->>Api: POST /api/upload/sign（名前、型、大きさ）
 *   Note over Api: 回数の制限、PAT か Turnstile、<br>匿名の可否
 *   Api-->>Client: R2 のキーと署名付き URL
 *   Client->>R2: PUT（本文、添付、OGP 画像）
 *   Client->>Api: POST /api/documents（キー、題名、公開の設定）
 *   Note over Api: 所有者の特定（PAT、セッション、匿名）
 *   alt 匿名の禁止、投稿の権限、匿名の無期限、キーの形式
 *     Api-->>Client: 400、401、403、404（R2 は読まない）
 *   else 受け付ける
 *     Api->>R2: 実体の大きさと型を確認
 *     alt 実体が無い、または申告と違う
 *       Api-->>Client: 400
 *     else 一致する
 *       Api->>D1: 所有者の容量を確認し、slug を採番して登録
 *       Api-->>Client: 201（URL、editToken、modifyToken）
 *     end
 *   end
 * ```
 *
 * 所有者の容量の超過は 403、R2 のキーや添付の ID の重複は 409 を返し、何も登録しない。
 *
 * R2 への直接アップロード完了後、メタデータと添付ファイル情報を D1 へアトミックに永続化し、
 * 公開用のドキュメント Slug およびパーマリンクを発行する。
 * 添付ファイル ID が重複する場合と、他の文書が参照する R2 キーを指定した場合は 409 を返す。
 * 所有者は、PAT があれば PAT の利用者、無ければセッションの利用者とし、どちらも無ければ匿名とする。
 * MCP の OAuth のアクセストークンは受け付けず、401 で拒否する。
 * 無期限 (`never`) の登録は所有者を特定できる要求に限り、匿名なら R2 を確認せずに 403 を返す。
 * 環境変数 `ALLOW_ANONYMOUS_UPLOAD` が `false` の場合は、有効期限によらず、匿名の登録を R2 を確認せずに 403 で拒否する。
 * 設定の値が不正な場合は 500 を返す。
 * 環境変数 `EDIT_PROTECTED_FOLDERS` を指定したサイトでは、保護フォルダ (子孫を含む) の中への登録に限り、
 * フォルダを指定しない登録と、保護フォルダの外への登録を、R2 を確認せずに 403 で拒否する。
 * フォルダ (`folderId`) を指定する場合は、フォルダの管理者か、投稿を受け付けるフォルダ (保護なら閲覧認証も要る) に限り、
 * 存在しなければ 404、投稿できなければ 403 または 401 を、R2 の確認より前に返す。
 * 1分あたり最大3リクエストのレートリミットを、IP と PAT の利用者の単位で適用する。
 */
export const createRouter = new Hono<AppEnv>();

createRouter.post(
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
    const parseResult = await parseJsonBody(
      c,
      documentCommitRequestSchema,
      '文書情報の検証に失敗しました。',
    );
    if (!parseResult.ok) {
      return parseResult.response;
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
          errorBody('無効または有効期限切れのPATトークンです。'),
          401,
        );
      }

      if (!patUser.scopes.includes('documents:write')) {
        return c.json(
          errorBody('操作に必要な権限(documents:write)がありません。'),
          403,
        );
      }

      const parsed = parseUserId(patUser.userId);
      if (parsed) {
        ownerUserId = parsed.providerUserId;
        ownerProvider = parsed.provider;
      }
    } else if (bearer?.startsWith(MCP_OAUTH_ACCESS_TOKEN_PREFIX)) {
      // MCP でだけ使うトークン。匿名の登録として通すと、利用者の文書にならないまま公開される。
      return c.json(errorBody('無効な認証トークン形式です。'), 401);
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
        return c.json(errorBody(INVALID_SITE_CONFIG_RESPONSE_MESSAGE), 500);
      }
      if (!allowAnonymousUpload) {
        return c.json(errorBody(ANONYMOUS_UPLOAD_DISABLED_MESSAGE), 403);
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
          return c.json(errorBody('フォルダが見つかりません。'), 404);
        }
        const postCheck = await authorizeFolderPost(c, folder);
        if (!postCheck.ok) {
          return postCheck.response;
        }
        folderId = folder.id;
        isFolderProtected = folder.effective_visibility === 'protected';
      } catch (error) {
        console.error('D1フォルダ参照エラー:', error);
        return respondDatabaseError(c);
      }
    }

    // 保護された文書の情報は画像に出せないため、OGP 画像は公開と限定公開の文書に限る。
    if (ogpImage && (visibility === 'protected' || isFolderProtected)) {
      return c.json(errorBody(OGP_IMAGE_PROTECTED_MESSAGE), 400);
    }

    // 無期限の文書は R2 のライフサイクルで消えないため、所有者を特定できる要求に限る。
    // R2 の確認より前に拒否し、匿名の要求で R2 を読ませない。
    if (expiration === 'never' && !ownerUserId) {
      return c.json(errorBody(NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE), 403);
    }

    // R2オブジェクトキーの形式およびパストラバーサル検証。
    /** 指定された有効期限プリセットに対応する期待プレフィックス。 */
    const expectedPrefix = getExpirationPrefix(expiration);
    const keyError = findUploadKeyError({
      contentR2Key,
      attachments,
      expectedPrefix,
    });
    if (keyError) {
      return c.json(errorBody(keyError), 400);
    }

    const r2Creds = resolveR2FallbackCredentials(c.env);
    /** 本文の大きさ (バイト)。実体の確認で得る。 */
    let contentSize = 0;

    // R2上のMarkdown本文実体の確認と照合(ローカル開発時S3フォールバック対応)。
    // 不一致でもオブジェクトは削除しない。キーの所有を確認していないため、他の文書の実体を消せてしまう。
    try {
      const storage = { bucket: c.env.BUCKET, credentials: r2Creds };
      const contentResult = await verifyContentObject(storage, contentR2Key);
      if (!contentResult.ok) {
        return c.json(errorBody(contentResult.message), 400);
      }
      contentSize = contentResult.size;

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
          return c.json(errorBody(rejection), 400);
        }
      }

      // 添付ファイル群の実体確認と照合。
      const attachmentError = await findAttachmentObjectError(
        storage,
        attachments,
      );
      if (attachmentError) {
        return c.json(errorBody(attachmentError), 400);
      }
    } catch (error) {
      console.error('R2オブジェクト存在確認エラー:', error);
      return c.json(
        errorBody('ストレージの検証中にエラーが発生しました。'),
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
            sumAttachmentBytes(attachments) +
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
        return c.json(errorBody('フォルダが見つかりません。'), 404);
      }
      if (isFolderTagLimitError(error)) {
        return c.json(errorBody(FOLDER_TAG_LIMIT_MESSAGE), 409);
      }
      if (
        error instanceof DuplicateAttachmentIdError ||
        error instanceof R2KeyInUseError
      ) {
        return c.json(errorBody(error.message), 409);
      }

      if (error instanceof SlugCollisionError) {
        return c.json(errorBody('文書識別子の採番に失敗しました。'), 500);
      }

      console.error('D1データベース書き込みエラー:', error);
      return c.json(errorBody('データベースの書き込みに失敗しました。'), 500);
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
