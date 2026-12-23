import { z } from 'zod';
import { EXPIRATION_PRESETS } from '../constants/expiration.ts';
import {
  ALLOWED_MIME_TYPES,
  ALLOWED_TEXT_MIME_TYPES,
} from '../constants/mime.ts';
import {
  BYTES_PER_MIB,
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_FILE_NAME_LENGTH,
  MAX_OGP_IMAGE_SIZE,
  MAX_SINGLE_FILE_SIZE,
  MAX_TOTAL_FILE_SIZE,
  OGP_IMAGE_MIME_TYPE,
} from '../constants/upload.ts';
import { documentSlugSchema } from './document-fields.ts';

/** アップロード署名要求における単一ファイルのバリデーションスキーマ。 */
export const uploadSignFileItemSchema = z.object({
  /** ファイル名(拡張子を含む)。 */
  name: z
    .string()
    .min(1, 'ファイル名は必須である。')
    .max(
      MAX_FILE_NAME_LENGTH,
      `ファイル名は${MAX_FILE_NAME_LENGTH}文字以下である必要がある。`,
    ),

  /** ファイルサイズ(バイト単位)。 */
  size: z
    .number()
    .int('ファイルサイズは整数である必要がある。')
    .positive('ファイルサイズは正数である必要がある。')
    .max(
      MAX_SINGLE_FILE_SIZE,
      `単一ファイルのサイズは最大${MAX_SINGLE_FILE_SIZE / BYTES_PER_MIB}MBまでである。`,
    ),

  /** ファイルのMIMEタイプ。 */
  type: z.enum(ALLOWED_MIME_TYPES, {
    error: '許可されていないファイル形式である。',
  }),
});

/**
 * アップロード署名要求における単一ファイルの型。
 *
 * @interface
 */
export type UploadSignFileItem = z.infer<typeof uploadSignFileItemSchema>;

/**
 * アップロード署名要求における OGP 画像のスキーマ。
 * ブラウザが生成する PNG に限り、大きさは `MAX_OGP_IMAGE_SIZE` 以下とする。添付の件数と別に数える。
 */
export const uploadSignOgpImageSchema = z.object({
  /** ファイル名(拡張子を含む)。 */
  name: uploadSignFileItemSchema.shape.name,

  /** ファイルサイズ(バイト単位)。 */
  size: z
    .number()
    .int('ファイルサイズは整数である必要がある。')
    .positive('ファイルサイズは正数である必要がある。')
    .max(
      MAX_OGP_IMAGE_SIZE,
      `OGP 画像のサイズは最大${MAX_OGP_IMAGE_SIZE / 1024}KBまでである。`,
    ),

  /** ファイルのMIMEタイプ。 */
  type: z.literal(OGP_IMAGE_MIME_TYPE, {
    error: 'OGP 画像は PNG に限る。',
  }),
});

/**
 * アップロード署名要求における OGP 画像の型。
 *
 * @interface
 */
export type UploadSignOgpImage = z.infer<typeof uploadSignOgpImageSchema>;

/** ファイルがテキスト (本文の型) かを返す。 */
function isTextFile(file: UploadSignFileItem): boolean {
  return (ALLOWED_TEXT_MIME_TYPES as readonly string[]).includes(file.type);
}

/**
 * R2 Presigned PUT 署名発行要求(POST /api/upload/sign)のバリデーションスキーマ。
 *
 * 1 回の要求は文書 1 件分 (本文 1 件と添付の上限の件数) に限る。
 * テキストは本文の 1 件まで、画像は添付の上限の件数までとし、
 * 1 回のボット検証で複数の文書の本文を得られないようにする。
 */
export const uploadSignRequestSchema = z.object({
  /** 署名を要求するファイル一覧。 */
  files: z
    .array(uploadSignFileItemSchema)
    .min(1, '少なくとも1つのファイルを指定する必要がある。')
    .refine((files) => files.filter(isTextFile).length <= 1, {
      message: '本文のファイルは1件までです。',
    })
    .refine(
      (files) =>
        files.filter((file) => !isTextFile(file)).length <=
        MAX_ATTACHMENTS_PER_DOCUMENT,
      {
        message: `画像は${MAX_ATTACHMENTS_PER_DOCUMENT}件までです。`,
      },
    )
    .refine(
      (files) => {
        const totalSize = files.reduce((sum, file) => sum + file.size, 0);
        return totalSize <= MAX_TOTAL_FILE_SIZE;
      },
      {
        message: `合計ファイルサイズは最大${MAX_TOTAL_FILE_SIZE / BYTES_PER_MIB}MBまでである。`,
      },
    ),

  /**
   * OGP 画像 (任意)。Web からの公開と更新で、ブラウザが生成した PNG を添付とは別に署名する。
   * 添付の件数と合計サイズの上限には数えない (大きさは `MAX_OGP_IMAGE_SIZE` 以下に限る)。
   */
  ogpImage: uploadSignOgpImageSchema.optional(),

  /** 有効期限プリセット指定(任意)。未指定時は既定の有効期限が適用される。 */
  expiration: z
    .enum(EXPIRATION_PRESETS, {
      error: '無効な有効期限の指定。',
    })
    .optional(),

  /**
   * 更新する文書の ID (任意)。
   * 無期限の文書を、ログインせずに編集用・更新用のトークンで更新するときに、
   * `Authorization: Bearer` の能力トークン (`pt_edt_` か `pt_mod_`) とともに指定する。
   * それ以外の要求では使われない。値が無いときは、キーごと省く。
   */
  documentId: documentSlugSchema('無効なドキュメント識別子です。').optional(),
});

/**
 * R2 Presigned PUT 署名発行要求の型。
 *
 * @interface
 */
export type UploadSignRequest = z.infer<typeof uploadSignRequestSchema>;

/** 署名発行レスポンスにおける単一ファイルのスキーマ。 */
export const uploadSignFileResponseItemSchema = z.object({
  /** 発行されたファイルID(UUID)。 */
  fileId: z.string(),

  /** 元のファイル名。 */
  fileName: z.string(),

  /** R2上に配置されるオブジェクトキー。 */
  r2Key: z.string(),

  /** 直接アップロード用のPresigned PUT URL。 */
  uploadUrl: z.string().url(),
});

/**
 * 署名発行レスポンスにおける単一ファイルの型。
 *
 * @interface
 */
export type UploadSignFileResponseItem = z.infer<
  typeof uploadSignFileResponseItemSchema
>;

/** R2 Presigned PUT 署名発行レスポンス(POST /api/upload/sign)のスキーマ。 */
export const uploadSignResponseSchema = z.object({
  /** 署名済みURL情報の一覧。 */
  files: z.array(uploadSignFileResponseItemSchema),

  /** OGP 画像の署名済みURL情報。要求に OGP 画像を含めた場合だけ返す。 */
  ogpImage: uploadSignFileResponseItemSchema.optional(),
});

/**
 * R2 Presigned PUT 署名発行レスポンスの型。
 *
 * @interface
 */
export type UploadSignResponse = z.infer<typeof uploadSignResponseSchema>;
