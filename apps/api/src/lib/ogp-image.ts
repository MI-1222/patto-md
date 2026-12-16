/**
 * 登録と更新の要求に含まれる OGP 画像 (ブラウザが生成した PNG) の検査。
 */

import { type DocumentOgpImage, OGP_IMAGE_MIME_TYPE } from '@patto-md/shared';
import { findReferencedR2Keys } from './document-store.ts';
import {
  headR2Object,
  isValidR2Key,
  matchesDeclaredAttachment,
  type R2ClientCredentials,
} from './r2.ts';

/** パスコード保護の文書に OGP 画像を指定したときの文言。 */
export const OGP_IMAGE_PROTECTED_MESSAGE =
  'パスコード保護の文書には、OGP 画像を設定できません。';

/** 検査の入力。 */
export interface CheckOgpImageParams {
  /** R2 バケットのバインディング。 */
  bucket: R2Bucket;
  /** 実体の確認のフォールバックに使う資格情報。 */
  credentials: R2ClientCredentials | undefined;
  /** 要求に含まれる OGP 画像。 */
  ogpImage: DocumentOgpImage;
  /** 文書の有効期限から期待される R2 のプレフィックス。 */
  expectedPrefix: string;
  /** OGP 画像のキーに使えない、本文と添付のキー。 */
  reservedKeys: string[];
}

/**
 * OGP 画像のキーと実体を検査する。
 *
 * キーの形式、有効期限のプレフィックス、本文や添付とのキーの重複、実体の存在、型 (PNG)、
 * 大きさ (申告と一致する。申告の上限は、要求のスキーマが検査する) を確かめる。
 * 型は保存時の `Content-Type` だけで判定し、中身は読まない。署名付き PUT が型を固定し、配信は `nosniff` を付ける。他の文書が使うキーの検査は、書き込みの文が行う。
 *
 * @param params - 検査の入力。
 * @returns 拒否する理由の文言。問題が無ければ `null`。
 */
export async function checkOgpImage(
  params: CheckOgpImageParams,
): Promise<string | null> {
  const { bucket, credentials, ogpImage, expectedPrefix, reservedKeys } =
    params;
  if (!isValidR2Key(ogpImage.r2Key)) {
    return 'OGP 画像のストレージキーが不正です。';
  }
  if (
    !ogpImage.r2Key.startsWith(expectedPrefix) &&
    !ogpImage.r2Key.startsWith('temp/uploads/')
  ) {
    return 'OGP 画像のストレージキーが有効期限プレフィックスと一致しません。';
  }
  if (reservedKeys.includes(ogpImage.r2Key)) {
    return 'OGP 画像のストレージキーを、本文と添付に使うことはできません。';
  }
  const object = await headR2Object(bucket, ogpImage.r2Key, credentials);
  if (!object) {
    return 'OGP 画像がストレージ上に存在しません。';
  }
  if (
    !matchesDeclaredAttachment(object, {
      fileSize: ogpImage.fileSize,
      mimeType: OGP_IMAGE_MIME_TYPE,
    })
  ) {
    return 'OGP 画像の大きさまたは形式が申告と一致しません。';
  }
  return null;
}

/**
 * 文書から外れた OGP 画像の実体を、どの文書も参照していない場合に限って削除する。
 *
 * 更新や保護への切り替えなどで文書から外れた画像が、R2 に残り続けるのを防ぐ。
 * D1 の確定後に呼ぶ。失敗は記録に留め、呼び出し元の応答には影響させない。
 *
 * @param db - D1 データベース。
 * @param bucket - R2 バケットのバインディング。
 * @param r2Keys - 文書から外れた OGP 画像のキー。
 */
export async function discardDetachedOgpImages(
  db: D1Database,
  bucket: R2Bucket,
  r2Keys: string[],
): Promise<void> {
  if (r2Keys.length === 0) {
    return;
  }
  try {
    const referenced = await findReferencedR2Keys(db, r2Keys);
    const deletions = await Promise.allSettled(
      r2Keys
        .filter((key) => !referenced.has(key))
        .map((key) => bucket.delete(key)),
    );
    const failure = deletions.find((result) => result.status === 'rejected');
    if (failure) {
      throw failure.reason;
    }
  } catch (error) {
    console.warn('不要になった OGP 画像の削除に失敗しました。', error);
  }
}
