import { Hono } from 'hono';
import { findServableAsset } from '../lib/asset-access.ts';
import { calculateAssetCacheControl } from '../lib/cache.ts';
import {
  getR2AssetResponse,
  isValidR2Key,
  resolveR2FallbackCredentials,
} from '../lib/r2.ts';
import type { AppEnv } from '../types.ts';

/** アセット配信用のサブルーター。 */
export const assetsRouter = new Hono<AppEnv>();

/**
 * R2オブジェクトアセット配信エンドポイント。
 *
 * Markdown本文に埋め込まれた画像などのアセットをストリーミング配信する。
 *
 * 配信できるのは、公開中で期限内の文書に添付として登録されたキーだけである。
 * 未登録のオブジェクト、削除・凍結・期限切れの文書の添付、文書の本文のキーは 404 を返す。
 * 可否は配信のたびに D1 で確かめる (`findServableAsset`)。
 * 削除や凍結が配信に反映されるまでの時間を数分に抑えるため、`Cache-Control` は短くする。
 *
 * セキュリティ設計上の境界とトレードオフ:
 * パスコード保護ドキュメントであっても、公開中であれば、画像などのアセット自体は推測不能な UUID を含む
 * ケイパビリティ URL モデルとして配信する。パスコードは照会せず、閲覧者ごとの認可を挟まないため、
 * ブラウザと CDN のキャッシュが使える。Markdown 本文は厳格に認可保護するが、
 * 画像 URL を直接知るクライアントには配信されるトレードオフを前提とする。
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

  const r2Creds = resolveR2FallbackCredentials(c.env);

  try {
    const response = await getR2AssetResponse(
      c.env.BUCKET,
      key,
      r2Creds,
      calculateAssetCacheControl(asset.expiresAt, now),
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
