/**
 * 登録と更新の要求が指す、アップロード済みの実体の検証。
 *
 * R2 のキーの形式と有効期限のプレフィックス、本文と添付の実体の存在、大きさ、型を確かめる。
 * 登録と更新は、検査の内容が同じで、拒否の文言と OGP 画像を確かめる順序が異なる。
 * 文言は呼び出し側から受け取り、順序は呼び出し側が各関数を呼ぶ順で決める。
 * 実体が一致しない場合も、オブジェクトは削除しない。キーの所有を確認していないため、他の文書の実体を消せてしまう。
 */

import {
  headR2Object,
  isAcceptableContentObject,
  isValidR2Key,
  matchesDeclaredAttachment,
  type R2ClientCredentials,
} from '../storage/r2.ts';

/** 未アップロードの実体を置く一時領域のプレフィックス。有効期限のプレフィックスと並んで許可する。 */
const TEMP_UPLOAD_PREFIX = 'temp/uploads/';

/** 検証する添付。 */
export interface UploadedAttachment {
  /** 添付の R2 キー。 */
  r2Key: string;
  /** 添付のファイル名。拒否の文言に使う。 */
  fileName: string;
  /** 申告された大きさ (バイト)。 */
  fileSize: number;
  /** 申告された MIME タイプ。 */
  mimeType: string;
}

/** キーの検査の拒否の文言。 */
export interface UploadKeyMessages {
  /** 本文のキーの形式が不正な場合。 */
  invalidContentKey: string;
  /** 本文のキーが有効期限のプレフィックスと一致しない場合。 */
  contentPrefixMismatch: string;
  /** 添付のキーの形式が不正な場合。 */
  invalidAttachmentKey: (fileName: string) => string;
  /** 添付のキーが有効期限のプレフィックスと一致しない場合。 */
  attachmentPrefixMismatch: (fileName: string) => string;
}

/** 実体の検査の拒否の文言。 */
export interface UploadObjectMessages {
  /** 本文の実体が無い場合。 */
  contentMissing: string;
  /** 本文の大きさまたは型が不正な場合。 */
  contentInvalid: string;
  /** 添付の実体が無い場合。 */
  attachmentMissing: (fileName: string) => string;
  /** 添付の大きさまたは型が申告と一致しない場合。 */
  attachmentMismatch: (fileName: string) => string;
}

/** 実体の検査で使う R2 の入力。 */
export interface UploadStorage {
  /** R2 バケットのバインディング。 */
  bucket: R2Bucket;
  /** 実体の確認のフォールバックに使う資格情報。 */
  credentials: R2ClientCredentials | undefined;
}

/** キーの検査の入力。 */
export interface FindUploadKeyErrorParams {
  /** 本文の R2 キー。 */
  contentR2Key: string;
  /** 添付。 */
  attachments: readonly Pick<UploadedAttachment, 'r2Key' | 'fileName'>[];
  /** 文書の有効期限から期待される R2 のプレフィックス。 */
  expectedPrefix: string;
  /** 拒否の文言。 */
  messages: UploadKeyMessages;
}

/**
 * 本文と添付の R2 キーの形式と、有効期限のプレフィックスを検査する。
 *
 * 本文、添付の順に確かめ、添付は先頭から順に、形式、プレフィックスの順で確かめる。
 * キーは `temp/uploads/` 以下でも許可する。
 *
 * @param params - 検査の入力。
 * @returns 拒否する理由の文言。問題が無ければ `null`。
 */
export function findUploadKeyError(
  params: FindUploadKeyErrorParams,
): string | null {
  const { contentR2Key, attachments, expectedPrefix, messages } = params;
  const matchesPrefix = (key: string) =>
    key.startsWith(expectedPrefix) || key.startsWith(TEMP_UPLOAD_PREFIX);

  if (!isValidR2Key(contentR2Key)) {
    return messages.invalidContentKey;
  }
  if (!matchesPrefix(contentR2Key)) {
    return messages.contentPrefixMismatch;
  }
  for (const attachment of attachments) {
    if (!isValidR2Key(attachment.r2Key)) {
      return messages.invalidAttachmentKey(attachment.fileName);
    }
    if (!matchesPrefix(attachment.r2Key)) {
      return messages.attachmentPrefixMismatch(attachment.fileName);
    }
  }
  return null;
}

/** 本文の実体の検査の結果。 */
export type ContentObjectResult =
  { ok: true; size: number } | { ok: false; message: string };

/**
 * 本文の実体が存在し、本文として登録できるかを検査する。
 *
 * @param storage - R2 のバケットと資格情報。
 * @param contentR2Key - 本文の R2 キー。
 * @param messages - 拒否の文言。
 * @returns 本文の大きさ (バイト)。拒否する場合は、その理由の文言。
 */
export async function verifyContentObject(
  storage: UploadStorage,
  contentR2Key: string,
  messages: Pick<UploadObjectMessages, 'contentMissing' | 'contentInvalid'>,
): Promise<ContentObjectResult> {
  const contentObject = await headR2Object(
    storage.bucket,
    contentR2Key,
    storage.credentials,
  );
  if (!contentObject) {
    return { ok: false, message: messages.contentMissing };
  }
  if (!isAcceptableContentObject(contentObject)) {
    return { ok: false, message: messages.contentInvalid };
  }
  return { ok: true, size: contentObject.size };
}

/**
 * 添付の実体が存在し、申告の大きさと型に一致するかを検査する。
 *
 * 実体の確認は並行に行う。拒否の理由は、存在しない添付を先に、次に申告と一致しない添付を選び、
 * どちらも添付の並びの先頭に近いものを選ぶ。
 *
 * @param storage - R2 のバケットと資格情報。
 * @param attachments - 添付。空の場合は問い合わせない。
 * @param messages - 拒否の文言。
 * @returns 拒否する理由の文言。問題が無ければ `null`。
 */
export async function findAttachmentObjectError(
  storage: UploadStorage,
  attachments: readonly UploadedAttachment[],
  messages: Pick<
    UploadObjectMessages,
    'attachmentMissing' | 'attachmentMismatch'
  >,
): Promise<string | null> {
  if (attachments.length === 0) {
    return null;
  }
  const checkResults = await Promise.all(
    attachments.map(async (attachment) => {
      const object = await headR2Object(
        storage.bucket,
        attachment.r2Key,
        storage.credentials,
      );
      return { attachment, object };
    }),
  );

  const missing = checkResults.find((result) => !result.object);
  if (missing) {
    return messages.attachmentMissing(missing.attachment.fileName);
  }
  const mismatched = checkResults.find(
    ({ attachment, object }) =>
      object && !matchesDeclaredAttachment(object, attachment),
  );
  if (mismatched) {
    return messages.attachmentMismatch(mismatched.attachment.fileName);
  }
  return null;
}
