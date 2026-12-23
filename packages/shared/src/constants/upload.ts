/**
 * アップロード、添付ファイル、OGP 画像に関する制約値。
 *
 * @module
 */

/** 1 MiB のバイト数。サイズの上限の定義と、MB への換算に使う。 */
export const BYTES_PER_MIB = 1024 * 1024;

/** 単一ファイルの最大サイズ(バイト単位、10MB)。 */
export const MAX_SINGLE_FILE_SIZE = 10 * BYTES_PER_MIB;

/** ドキュメント全体の合計最大ファイルサイズ(バイト単位、30MB)。 */
export const MAX_TOTAL_FILE_SIZE = 30 * BYTES_PER_MIB;

/** OGP 画像 (ブラウザが生成する PNG) の最大サイズ (バイト単位、300KB)。 */
export const MAX_OGP_IMAGE_SIZE = 300 * 1024;

/**
 * 文書のメタデータだけを求めたときに、本文から読む先頭のバイト数。
 * 説明文の抽出と先頭画像の検出に使い、大きい文書でも読む量を一定に抑える。
 */
export const DOCUMENT_META_EXCERPT_BYTES = 8 * 1024;

/** OGP 画像の MIME タイプ。 */
export const OGP_IMAGE_MIME_TYPE = 'image/png';

/**
 * パスコード保護の文書とフォルダに OGP 画像を指定したときの、API のエラーの文言。
 * 画像には題名と説明が描かれるため、保護の文書には付けられない。クライアントは、この文言を見て画像なしでやり直す。
 */
export const OGP_IMAGE_PROTECTED_MESSAGE =
  'パスコード保護の文書には、OGP 画像を設定できません。';

/** 1 つの文書に紐づけられる添付ファイルの最大件数。 */
export const MAX_ATTACHMENTS_PER_DOCUMENT = 50;

/** 添付ファイル名の最大文字数。 */
export const MAX_FILE_NAME_LENGTH = 255;

/** R2 Presigned PUT URL の有効期限(秒単位、5分)。 */
export const PRESIGNED_URL_EXPIRATION_SECONDS = 300;

/**
 * Presigned PUT の署名に含める、条件付き書き込みのヘッダー名。
 *
 * クライアントは、署名 URL への PUT に、このヘッダーを `PRESIGNED_PUT_CONDITION_VALUE` の値で付ける。
 * 付けない PUT は署名が一致せず、R2 が拒否する。
 */
export const PRESIGNED_PUT_CONDITION_HEADER = 'If-None-Match';

/** Presigned PUT の条件付き書き込みのヘッダーの値。同じキーにオブジェクトが無い場合に限って書き込ませる。 */
export const PRESIGNED_PUT_CONDITION_VALUE = '*';
