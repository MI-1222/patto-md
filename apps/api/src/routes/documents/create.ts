/**
 * 文書の登録 (`POST /`) のルーター。
 */

import {
  ANONYMOUS_UPLOAD_DISABLED_MESSAGE,
  documentCommitRequestSchema,
  RATE_LIMIT_DOCUMENT_COMMIT_LIMIT,
  RATE_LIMIT_DOCUMENT_COMMIT_WINDOW_SECONDS,
  type DocumentCommitResponse,
  type OwnerProvider,
  z,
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
  headR2Object,
  isAcceptableContentObject,
  isValidR2Key,
  matchesDeclaredAttachment,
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

export const createRouter = new Hono<AppEnv>();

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
