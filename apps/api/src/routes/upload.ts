import {
  CAPABILITY_TOKEN_PATTERN,
  RATE_LIMIT_UPLOAD_SIGN_LIMIT,
  RATE_LIMIT_UPLOAD_SIGN_WINDOW_SECONDS,
  uploadSignRequestSchema,
  type UploadSignFileResponseItem,
  type UploadSignResponse,
  z,
} from '@patto-md/shared';
import { Hono } from 'hono';
import { extractBearerToken } from '../lib/auth.ts';
import {
  canSignNeverWithDocumentToken,
  NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE,
} from '../lib/expiration-policy.ts';
import { parseUserId } from '../lib/pat.ts';
import { createPresignedPutUrl, generateR2Key } from '../lib/r2.ts';
import {
  createOptionalPatOrTurnstileMiddleware,
  createPatUserRateLimitMiddleware,
} from '../middlewares/pat-auth.ts';
import { createRateLimitMiddleware } from '../middlewares/rate-limit.ts';
import { resolveSessionUser } from '../middlewares/session.ts';
import type { AppEnv } from '../types.ts';

/** ファイルアップロード関連のサブルーター。 */
export const uploadRouter = new Hono<AppEnv>();

/**
 * R2 直接アップロード用 Presigned PUT URL 発行エンドポイント。
 *
 * クライアントから受け取ったファイルメタデータを検証し、
 * ブラウザから R2 へ直接 PUT するための短命な署名付き URL を発行する。
 * 署名は申告された型と大きさを含み、異なる型や大きさの PUT は R2 が拒否する。
 * 本文は、画像の URL を置換した後の大きさを申告する必要がある。
 * 1分あたり最大10リクエストのレートリミットを IP と PAT の利用者の単位で適用し、Turnstile ボット検証を行う。
 * 無期限 (`never`) の署名は、PAT かセッションで利用者を特定できる要求に限り、匿名なら 403 を返す。
 * ただし、公開中の無期限の文書の ID (`documentId`) と、その文書の編集用・更新用のトークン
 * (`Authorization`) を指定した要求は、既存の文書の更新として匿名でも許す。
 * セッションや能力トークンがあっても、PAT が無ければ Turnstile の検証は省かない。
 */
uploadRouter.post(
  '/sign',
  createRateLimitMiddleware({
    action: 'upload-sign',
    limit: RATE_LIMIT_UPLOAD_SIGN_LIMIT,
    windowSeconds: RATE_LIMIT_UPLOAD_SIGN_WINDOW_SECONDS,
  }),
  createPatUserRateLimitMiddleware({
    action: 'upload-sign-pat-user',
    limit: RATE_LIMIT_UPLOAD_SIGN_LIMIT,
    windowSeconds: RATE_LIMIT_UPLOAD_SIGN_WINDOW_SECONDS,
  }),
  createOptionalPatOrTurnstileMiddleware('documents:write'),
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

    // Zodスキーマによるバリデーション(サイズ制限・MIMEタイプ・合計サイズ判定)。
    const parseResult = uploadSignRequestSchema.safeParse(rawBody);
    if (!parseResult.success) {
      return c.json(
        {
          error: {
            message: 'ファイルメタデータの検証に失敗しました。',
            details: z.flattenError(parseResult.error),
          },
        },
        400,
      );
    }

    const {
      files,
      ogpImage,
      expiration = '7days',
      documentId,
    } = parseResult.data;

    // 無期限のキーは R2 のライフサイクルで消えないため、利用者を特定できる要求に限る。
    // 登録と同じく、PAT (ミドルウェアで検証済み) があれば PAT の利用者 ID を、無ければセッションを見る。
    if (expiration === 'never') {
      const patUser = c.get('patUser');
      const isUserIdentified = patUser
        ? parseUserId(patUser.userId) !== null
        : (await resolveSessionUser(c)) !== null;
      let isDocumentUpdate = false;
      if (!isUserIdentified) {
        try {
          isDocumentUpdate = await isNeverDocumentUpdate(
            c.env.DB,
            documentId,
            c.req.header('Authorization'),
          );
        } catch (error) {
          console.error('D1ドキュメント認証クエリエラー:', error);
          return c.json(
            { error: { message: 'データベースの参照に失敗しました。' } },
            500,
          );
        }
      }
      if (!isUserIdentified && !isDocumentUpdate) {
        return c.json(
          { error: { message: NEVER_EXPIRATION_LOGIN_REQUIRED_MESSAGE } },
          403,
        );
      }
    }

    // 署名生成に必要な環境変数の存在確認。
    const accountId = c.env.CLOUDFLARE_ACCOUNT_ID;
    const accessKeyId = c.env.R2_ACCESS_KEY_ID;
    const secretAccessKey = c.env.R2_SECRET_ACCESS_KEY;
    const bucketName = c.env.R2_BUCKET_NAME;

    if (!accountId || !accessKeyId || !secretAccessKey) {
      console.error(
        'R2クレデンシャルの取得に失敗しました。CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY を設定してください。',
      );
      return c.json(
        {
          error: {
            message: 'ストレージ連携用環境変数が設定されていません。',
          },
        },
        500,
      );
    }

    try {
      // 各ファイルに対してUUID採番およびPresigned URLを生成する。
      const signFile = async (file: {
        name: string;
        size: number;
        type: string;
      }): Promise<UploadSignFileResponseItem> => {
        const fileId = crypto.randomUUID();
        const r2Key = generateR2Key(fileId, file.name, expiration);

        const uploadUrl = await createPresignedPutUrl({
          accountId,
          accessKeyId,
          secretAccessKey,
          bucketName,
          r2Key,
          contentType: file.type,
          // 本文は、画像の URL を置換した後の大きさをクライアントが申告する。
          contentLength: file.size,
        });

        return {
          fileId,
          fileName: file.name,
          r2Key,
          uploadUrl,
        };
      };
      const [signedFiles, signedOgpImage] = await Promise.all([
        Promise.all(files.map(signFile)),
        ogpImage ? signFile(ogpImage) : undefined,
      ]);

      const responsePayload: UploadSignResponse = {
        files: signedFiles,
        ...(signedOgpImage ? { ogpImage: signedOgpImage } : {}),
      };

      return c.json(responsePayload, 200);
    } catch (error) {
      console.error('Presigned URLの生成に失敗しました:', error);
      return c.json(
        {
          error: {
            message: '署名付きURLの発行に失敗しました。',
          },
        },
        500,
      );
    }
  },
);

/**
 * 要求が、文書の能力トークンによる既存の無期限の文書の更新かを判定する。
 *
 * @param db - D1 データベース。
 * @param documentId - 要求で指定された文書の ID。
 * @param authHeader - 要求の `Authorization` ヘッダーの値。
 * @returns 無期限の文書の ID と、その文書の能力トークンがそろう場合は `true`。
 * @throws {Error} D1 の参照に失敗した場合。
 */
async function isNeverDocumentUpdate(
  db: D1Database,
  documentId: string | undefined,
  authHeader: string | undefined,
): Promise<boolean> {
  const token = extractBearerToken(authHeader);
  if (!documentId || !token || !CAPABILITY_TOKEN_PATTERN.test(token)) {
    return false;
  }
  return canSignNeverWithDocumentToken(db, documentId, token);
}
