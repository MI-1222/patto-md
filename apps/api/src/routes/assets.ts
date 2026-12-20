import { Hono } from 'hono';
import { findServableAsset } from '../lib/documents/asset-access.ts';
import {
  authorizeFolderAdmin,
  hasFolderViewAccess,
} from '../lib/folders/folder-access.ts';
import { findFolderById } from '../lib/folders/read.ts';
import { calculateAssetCacheControl } from '../lib/http/cache.ts';
import { errorBody } from '../lib/http/responses.ts';
import {
  getR2AssetResponse,
  isValidR2Key,
  resolveR2FallbackCredentials,
} from '../lib/storage/r2.ts';
import {
  canAccessExpiredDocument,
  isDocumentOwnerPat,
} from '../lib/documents/grace-access.ts';
import type { AppEnv } from '../types.ts';
import { resolveSessionUser } from '../lib/auth/request-user.ts';

/** 保護のフォルダの添付をブラウザに保存させる最大の秒数。 */
const PROTECTED_ASSET_MAX_AGE_SECONDS = 60;

/**
 * 保護のフォルダの添付の `Cache-Control` を算出する。
 *
 * 共有キャッシュには保存させず (`private`)、保存時間は短くする。
 * 文書の有効期限が近い場合は、通常の添付と同じく残りの秒数に切り詰め、しきい値以下ならキャッシュを使わせない。
 *
 * @param expiresAt - 添付を参照する文書の有効期限 (ISO 8601形式)。無期限の場合は `null`。
 * @param now - 算出の起点とする現在日時。
 * @returns `Cache-Control` ヘッダーの値。
 */
function calculatePrivateAssetCacheControl(
  expiresAt: string | null,
  now: Date,
): string {
  const shared = calculateAssetCacheControl(expiresAt, now);
  const maxAge = /max-age=(\d+)/.exec(shared);
  return maxAge
    ? `private, max-age=${Math.min(PROTECTED_ASSET_MAX_AGE_SECONDS, Number(maxAge[1]))}`
    : 'private, no-cache';
}

/** アセット配信用のサブルーター。 */
export const assetsRouter = new Hono<AppEnv>();

/**
 * R2オブジェクトアセット配信エンドポイント。
 *
 * Markdown本文に埋め込まれた画像などのアセットをストリーミング配信する。
 *
 * 配信できるのは、公開中で期限内の文書に添付として登録されたキーと、その文書の OGP 画像のキーである。
 * OGP 画像は、パスコード保護の文書では配信しない (画像の URL を知るだけで中身が見えるため)。
 * パスコード保護のフォルダに所属する文書の OGP 画像は、添付と同じく認証を要する。
 * 有効期限を過ぎた文書の添付は、猶予の期間内に限り、文書の所有者とフォルダ管理者にだけ配信する。
 * 未登録のオブジェクト、削除・凍結の文書の添付、猶予も過ぎた文書の添付、文書の本文のキーは 404 を返す。
 * 可否は配信のたびに D1 で確かめる (`findServableAsset`)。
 * 削除や凍結が配信に反映されるまでの時間を数分に抑えるため、`Cache-Control` は短くする。
 *
 * セキュリティ設計上の境界とトレードオフ:
 * パスコード保護ドキュメントであっても、公開中であれば、画像などのアセット自体は推測不能な UUID を含む
 * ケイパビリティ URL モデルとして配信する。パスコードは照会せず、閲覧者ごとの認可を挟まないため、
 * ブラウザと CDN のキャッシュが使える。Markdown 本文は厳格に認可保護するが、
 * 画像 URL を直接知るクライアントには配信されるトレードオフを前提とする。
 *
 * ただし、パスコード保護のフォルダに所属する文書の添付は、この例外とする。
 * フォルダの閲覧トークン (Cookie または Bearer)、フォルダの管理者の認証、文書の所有者 (セッションまたは PAT) のいずれかを要求し、
 * 無い場合は 401 を返す。応答は共有キャッシュに保存させない (`private`)。
 */
assetsRouter.get('/:key{.+}', async (c) => {
  /** リクエストパスから抽出したR2オブジェクトキー。 */
  const key = c.req.param('key');

  if (!isValidR2Key(key)) {
    return c.json(
      {
        error: {
          message: '無効なオブジェクトキー形式。',
        },
      },
      400,
    );
  }

  /** 配信の可否と、キャッシュ指定の算出の起点にする現在日時。 */
  const now = new Date();

  /** 配信できるアセットの情報。配信できない場合は `null`。 */
  let asset: Awaited<ReturnType<typeof findServableAsset>>;
  try {
    asset = await findServableAsset(c.env.DB, key, now);
  } catch (error) {
    console.error('D1アセット参照エラー:', error);
    return c.json(
      {
        error: {
          message: 'データベースの参照に失敗しました。',
        },
      },
      500,
    );
  }

  if (!asset) {
    return c.json(
      {
        error: {
          message: 'アセットが見つかりません。',
        },
      },
      404,
    );
  }

  // セッションの利用者は、PAT の解決より前に 1 回だけ引く (PAT の解決が同じ場所に結果を保存するため)。
  let sessionUserPromise: ReturnType<typeof resolveSessionUser> | undefined;
  const getSessionUser = () => (sessionUserPromise ??= resolveSessionUser(c));

  // 有効期限を過ぎた文書の添付は、猶予の期間内に限り、所有者とフォルダ管理者にだけ配信する。
  const isExpired =
    asset.expiresAt !== null &&
    new Date(asset.expiresAt).getTime() <= now.getTime();
  if (isExpired) {
    try {
      if (!(await canAccessExpiredDocument(c, asset, getSessionUser))) {
        return c.json(errorBody('アセットが見つかりません。'), 404);
      }
    } catch (error) {
      console.error('D1アセット参照エラー:', error);
      return c.json(errorBody('データベースの参照に失敗しました。'), 500);
    }
  }

  /** 保護のフォルダの添付の場合に `true`。キャッシュ指定を `private` にする。 */
  let isFolderProtected = false;
  if (asset.folderId) {
    try {
      const folder = await findFolderById(c.env.DB, asset.folderId);
      if (!folder) {
        return c.json(errorBody('アセットが見つかりません。'), 404);
      }
      if (folder.effective_visibility === 'protected') {
        const sessionUser = await getSessionUser();
        const isDocumentOwner =
          (sessionUser !== null &&
            asset.ownerUserId === sessionUser.providerUserId &&
            asset.ownerProvider === sessionUser.provider) ||
          (await isDocumentOwnerPat(c, asset));
        const permitted =
          isDocumentOwner ||
          (await hasFolderViewAccess(c, folder)) ||
          (await authorizeFolderAdmin(c, folder, 'documents:read')).ok;
        if (!permitted) {
          c.header('Cache-Control', 'private, no-store');
          return c.json(
            errorBody('このアセットはパスコードで保護されています。'),
            401,
          );
        }
        isFolderProtected = true;
      }
    } catch (error) {
      console.error('D1フォルダ参照エラー:', error);
      return c.json(errorBody('データベースの参照に失敗しました。'), 500);
    }
  }

  const r2Creds = resolveR2FallbackCredentials(c.env);

  try {
    const response = await getR2AssetResponse(
      c.env.BUCKET,
      key,
      r2Creds,
      isExpired
        ? 'private, no-store'
        : isFolderProtected
          ? calculatePrivateAssetCacheControl(asset.expiresAt, now)
          : calculateAssetCacheControl(asset.expiresAt, now),
    );

    if (!response) {
      return c.json(
        {
          error: {
            message: 'アセットが見つかりません。',
          },
        },
        404,
      );
    }

    return response;
  } catch (error) {
    console.error('R2アセット取得エラー:', error);
    return c.json(
      {
        error: {
          message: 'アセットの読み込みに失敗しました。',
        },
      },
      500,
    );
  }
});
