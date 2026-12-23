/**
 * 公開と更新のパイプラインが共有する、OGP 画像の準備と、保護の文書での拒否の判定。
 *
 * OGP 画像は付加的な情報のため、準備や送信に失敗しても公開と更新は止めない。
 *
 * @module
 */
import {
  OGP_IMAGE_MIME_TYPE,
  OGP_IMAGE_PROTECTED_MESSAGE,
  type DocumentOgpImage,
  type UploadSignFileResponseItem,
  type UploadSignOgpImage,
} from '@patto-md/shared';
import { generateOgpImage, type OgpImageSource } from '../../ogp/image';
import { ApiError, uploadToR2 } from '../client';

/** 署名の要求に付ける、OGP 画像のファイル名。 */
const OGP_IMAGE_FILE_NAME = 'og.png';

/** 生成した OGP 画像と、署名の要求。 */
export interface PreparedOgpImage {
  /** 生成した PNG。 */
  blob: Blob;
  /** 署名の要求に含める内容。 */
  signRequest: UploadSignOgpImage;
}

/**
 * OGP 画像を生成し、署名の要求を組み立てる。
 *
 * @param source - 描く内容。
 * @returns 生成した画像と署名の要求。生成できない場合は `null`。
 */
export async function prepareOgpImage(
  source: OgpImageSource,
): Promise<PreparedOgpImage | null> {
  const blob = await generateOgpImage(source);
  if (!blob) {
    return null;
  }
  return {
    blob,
    signRequest: {
      name: OGP_IMAGE_FILE_NAME,
      size: blob.size,
      type: OGP_IMAGE_MIME_TYPE,
    },
  };
}

/**
 * 署名済みの URL へ OGP 画像を送信し、登録に使う内容を返す。
 *
 * 送信に失敗しても例外にせず `null` を返す。署名の応答に画像の分が含まれない場合も `null` である。
 *
 * @param prepared - 準備した画像。
 * @param sign - 署名の応答に含まれる、画像の署名の情報。
 * @returns 登録の要求に含める内容。送信できなかった場合は `null`。
 */
export async function uploadOgpImage(
  prepared: PreparedOgpImage,
  sign: UploadSignFileResponseItem | undefined,
): Promise<DocumentOgpImage | null> {
  if (!sign) {
    return null;
  }
  try {
    await uploadToR2(sign.uploadUrl, prepared.blob, OGP_IMAGE_MIME_TYPE);
  } catch {
    return null;
  }
  return { r2Key: sign.r2Key, fileSize: prepared.blob.size };
}

/**
 * 保護の文書やフォルダへ画像を付けたために、API が断ったかを判定する。
 *
 * 画面は、フォルダの保護を継承した文書など、保護かどうかを事前に知れない場合がある。
 * この場合は画像を付けて送り、断られたら画像なしでやり直す。
 *
 * @param error - 捕捉した例外。
 * @returns OGP 画像が原因の拒否なら `true`。
 */
export function isOgpImageRejectedError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 400 &&
    error.message === OGP_IMAGE_PROTECTED_MESSAGE
  );
}
