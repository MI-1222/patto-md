import { z } from 'zod';
import {
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  OAUTH_PROVIDERS,
} from '../constants/auth.ts';
import {
  DOCUMENT_STATUSES,
  DOCUMENT_VISIBILITIES,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
} from '../constants/document.ts';
import { EXPIRATION_PRESETS } from '../constants/expiration.ts';
import { ALLOWED_IMAGE_MIME_TYPES } from '../constants/mime.ts';
import {
  MAX_ATTACHMENTS_PER_DOCUMENT,
  MAX_FILE_NAME_LENGTH,
  MAX_OGP_IMAGE_SIZE,
  MAX_SINGLE_FILE_SIZE,
  MAX_TOTAL_FILE_SIZE,
} from '../constants/upload.ts';
import {
  EDIT_TOKEN_PATTERN,
  MODIFY_TOKEN_PATTERN,
} from '../constants/tokens.ts';
import { isAllowedImageMimeType } from '../utils/mime.ts';
import { isValidPasscodeLength } from '../utils/passcode.ts';
import { documentSlugSchema, documentTitleSchema } from './document-fields.ts';
import { documentTagsSchema } from './tag.ts';

/** タイトルの検証で拒否された理由ごとの文言。 */
const DOCUMENT_TITLE_MESSAGES = {
  required: 'タイトルは必須である。',
  tooLong: `タイトルは${MAX_TITLE_LENGTH}文字以下である必要がある。`,
};

/**
 * パスコードの入力。前後の空白を除いた値を、設定と照合に使う。
 * 長さの検査は、除いた後の値に適用するために後ろへ連ねる。
 */
export const passcodeInputSchema = z.string().trim();

/**
 * 添付ファイルのメタデータの形。
 * 応答にも使うため、保存済みの値を受け付けられるように ID と型の形式は縛らない。
 */
const documentAttachmentSchema = z.object({
  /** 添付ファイルID(UUID)。 */
  id: z.string().min(1, 'ファイルIDは必須である。'),

  /** アップロード元ファイル名。 */
  fileName: z
    .string()
    .min(1, 'ファイル名は必須である。')
    .max(
      MAX_FILE_NAME_LENGTH,
      `ファイル名は${MAX_FILE_NAME_LENGTH}文字以下である必要がある。`,
    ),

  /** ファイルサイズ(バイト単位)。 */
  fileSize: z
    .number()
    .int('ファイルサイズは整数である必要がある。')
    .positive('ファイルサイズは正数である必要がある。')
    .max(MAX_SINGLE_FILE_SIZE, 'ファイルサイズが上限を超過している。'),

  /** ファイルのMIMEタイプ。 */
  mimeType: z.string().min(1, 'MIMEタイプは必須である。'),

  /** R2上のオブジェクトキー。 */
  r2Key: z.string().min(1, 'R2オブジェクトキーは必須である。'),
});

/**
 * 登録と更新の要求に含まれる添付ファイルのメタデータスキーマ。
 * ID は署名の発行時に採番した UUID、型は画像に限る。
 */
export const documentAttachmentCommitSchema = documentAttachmentSchema.extend({
  /** 添付ファイルID(UUID)。 */
  id: z.uuid('ファイルIDの形式が不正です。'),

  /** 画像のMIMEタイプ。 */
  mimeType: z.string().refine(
    // 型述語にすると推論される型が狭まり、応答の型と合わなくなる。
    (value): boolean => isAllowedImageMimeType(value),
    `添付できる形式は ${ALLOWED_IMAGE_MIME_TYPES.join(', ')} のみです。`,
  ),
});

/**
 * 登録と更新の要求に含まれる添付ファイルのメタデータ型。
 *
 * @interface
 */
export type DocumentAttachmentCommit = z.infer<
  typeof documentAttachmentCommitSchema
>;

/**
 * 同時編集中の添付の登録の要求。
 * 同時編集中は本文を更新できないため、添付だけを 1 件ずつ登録する。内容の検証は、登録と更新の添付と同じ。
 */
export const collabAttachmentRequestSchema = z.object({
  /** 登録する添付のメタデータ。 */
  attachment: documentAttachmentCommitSchema,
});

/**
 * 同時編集中の添付の登録の要求の型。
 *
 * @interface
 */
export type CollabAttachmentRequest = z.infer<
  typeof collabAttachmentRequestSchema
>;

/** 同時編集中の添付の登録の応答。登録した添付のメタデータを返す。 */
export const collabAttachmentResponseSchema = z.object({
  /** 登録した添付のメタデータ。 */
  attachment: documentAttachmentSchema,
});

/**
 * 同時編集中の添付の登録の応答の型。
 *
 * @interface
 */
export type CollabAttachmentResponse = z.infer<
  typeof collabAttachmentResponseSchema
>;

/**
 * 登録と更新の要求に含まれる添付一覧のスキーマ。件数と合計サイズを制限する。
 * 合計は添付だけで数え、本文を含めない。本文は、登録と更新の API が実体を単一ファイルの上限で確かめる。
 */
const documentAttachmentListSchema = z
  .array(documentAttachmentCommitSchema)
  .max(
    MAX_ATTACHMENTS_PER_DOCUMENT,
    `添付ファイルは${MAX_ATTACHMENTS_PER_DOCUMENT}件までです。`,
  )
  .refine(
    (attachments) =>
      attachments.reduce((sum, item) => sum + item.fileSize, 0) <=
      MAX_TOTAL_FILE_SIZE,
    '添付ファイルの合計サイズが上限を超過しています。',
  )
  .default([]);

/**
 * 登録と更新の要求に含まれる OGP 画像のスキーマ。
 * 署名で得た R2 キーと、申告する大きさ。型は PNG に固定で、API が実体と照合する。
 */
export const documentOgpImageSchema = z.object({
  /** 署名で得た R2 オブジェクトキー。 */
  r2Key: z.string().min(1, 'OGP 画像の R2 キーは必須である。'),

  /** 申告する大きさ (バイト)。 */
  fileSize: z
    .number()
    .int('OGP 画像のサイズは整数である必要がある。')
    .positive('OGP 画像のサイズは正数である必要がある。')
    .max(
      MAX_OGP_IMAGE_SIZE,
      `OGP 画像のサイズは最大${MAX_OGP_IMAGE_SIZE / 1024}KBまでである。`,
    ),
});

/**
 * 登録と更新の要求に含まれる OGP 画像の型。
 *
 * @interface
 */
export type DocumentOgpImage = z.infer<typeof documentOgpImageSchema>;

/** 文書の所属先のフォルダの ID のスキーマ。 */
export const documentFolderIdSchema = z
  .string()
  .min(1, 'フォルダの ID は必須である。')
  .max(64, 'フォルダの ID が長すぎる。');

/** ドキュメント確定コミット要求(`POST /api/documents`)のバリデーションスキーマ。 */
export const documentCommitRequestSchema = z
  .object({
    /** ドキュメントのタイトル。 */
    title: documentTitleSchema(DOCUMENT_TITLE_MESSAGES, { trim: true }),

    /** 本文の要約・抜粋テキスト(任意)。 */
    description: z
      .string()
      .max(
        MAX_DESCRIPTION_LENGTH,
        `抜粋は${MAX_DESCRIPTION_LENGTH}文字以下である必要がある。`,
      )
      .optional(),

    /** R2にアップロード済みのMarkdown本文のオブジェクトキー。 */
    contentR2Key: z.string().min(1, '本文のR2キーは必須である。'),

    /** ドキュメントに紐づく添付ファイル情報の一覧。 */
    attachments: documentAttachmentListSchema,

    /** ブラウザが生成した OGP 画像 (任意)。パスコード保護の文書には指定できない。 */
    ogpImage: documentOgpImageSchema.optional(),

    /** 有効期限プリセット指定。 */
    expiration: z.enum(EXPIRATION_PRESETS, {
      error: '無効な有効期限指定である。',
    }),

    /** ドキュメント公開範囲。 */
    visibility: z.enum(DOCUMENT_VISIBILITIES).default('public'),

    /** パスコード保護時の平文パスコード(任意)。 */
    passcode: passcodeInputSchema
      .max(
        MAX_PASSCODE_LENGTH,
        `パスコードは${MAX_PASSCODE_LENGTH}文字以下である必要がある。`,
      )
      .optional(),

    /** 公開先のフォルダの ID(任意)。省くとフォルダに所属しない。 */
    folderId: documentFolderIdSchema.optional(),

    /** 文書に付けるタグ(任意)。 */
    tags: documentTagsSchema.optional(),
  })
  .refine(
    (data) => {
      if (data.visibility === 'protected') {
        return (
          typeof data.passcode === 'string' &&
          isValidPasscodeLength(data.passcode)
        );
      }
      return !data.passcode;
    },
    {
      message: `パスコード保護設定時は${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字のパスコードが必須である。`,
      path: ['passcode'],
    },
  );

/**
 * ドキュメント確定コミット要求の型。
 *
 * @interface
 */
export type DocumentCommitRequest = z.input<typeof documentCommitRequestSchema>;

/** ドキュメント確定コミットレスポンス(`POST /api/documents`)のスキーマ。 */
export const documentCommitResponseSchema = z.object({
  /** 発行されたドキュメントID(Slug)。 */
  id: documentSlugSchema('無効なSlug形式である。'),

  /** 公開パーマリンクURLまたはパス。 */
  url: z.string(),

  /** ドキュメントのタイトル。 */
  title: z.string(),

  /** 特権操作(削除・設定変更・所有権移譲)用トークン。 */
  editToken: z
    .string()
    .regex(EDIT_TOKEN_PATTERN, '無効なEdit Token形式である。'),

  /** 本文更新専用トークン。 */
  modifyToken: z
    .string()
    .regex(MODIFY_TOKEN_PATTERN, '無効なModify Token形式である。'),

  /** 有効期限日時(ISO 8601文字列、無期限時は `null`)。 */
  expiresAt: z.iso.datetime().nullable(),

  /** 作成日時(ISO 8601文字列)。 */
  createdAt: z.iso.datetime(),
});

/**
 * ドキュメント確定コミットレスポンスの型。
 *
 * @interface
 */
export type DocumentCommitResponse = z.infer<
  typeof documentCommitResponseSchema
>;

/** 文書の所属先として応答に含める、フォルダの要約のスキーマ。 */
export const documentFolderSummarySchema = z.object({
  /** フォルダの ID。 */
  id: z.string(),

  /** フォルダの正規の slug。 */
  slug: z.string(),

  /** フォルダの名前。 */
  title: z.string(),

  /**
   * パスコードを照合する境界のフォルダの ID。
   * 保護を継承するフォルダでは、親の ID になる。閲覧トークンは、この ID で保存され、検証される。
   * パスコード保護のフォルダが原因の 401 の応答だけに含める。
   * 未認証の要求にも示すが、この ID を知っても認可は得られない (閲覧トークンの署名には、パスコードのハッシュが要る)。
   */
  accessRootId: z.string().optional(),
});

/**
 * 文書の所属先として応答に含める、フォルダの要約の型。
 *
 * @interface
 */
export type DocumentFolderSummary = z.infer<typeof documentFolderSummarySchema>;

/** ドキュメント詳細閲覧レスポンス(`GET /api/documents/:id`)のスキーマ。 */
export const documentResponseSchema = z.object({
  /** ドキュメントID(Slug)。 */
  id: z.string(),

  /** ドキュメントのタイトル。 */
  title: z.string(),

  /** Markdown本文の文字列。 */
  content: z.string(),

  /** ドキュメント公開範囲。 */
  visibility: z.enum(DOCUMENT_VISIBILITIES).default('public'),

  /** パスコード保護状態フラグ(未解除時は `true`)。 */
  isProtected: z.boolean().optional(),

  /** 公開ステータス。 */
  status: z.enum(DOCUMENT_STATUSES),

  /** 所有者ユーザー識別子(`null` の場合は匿名ドキュメント)。 */
  ownerUserId: z.string().nullable().optional(),

  /** 所有者プロバイダ種別(`null` の場合は匿名ドキュメント)。 */
  ownerProvider: z.enum(OAUTH_PROVIDERS).nullable().optional(),

  /** 有効期限日時(ISO 8601文字列、無期限時は `null`)。 */
  expiresAt: z.iso.datetime().nullable(),

  /**
   * 文書の有効期限の種類。
   *
   * 更新の検証が本文のキーのプレフィックスで期待する種類と同じ値である。
   * 有効期限を延長した文書は作成日時が変わらないため、日時の差からは求められない。
   * 保護文書の伏せた応答には含まれない。
   */
  expiration: z.enum(EXPIRATION_PRESETS).optional(),

  /**
   * 猶予の期間が終わる日時(ISO 8601文字列)。
   * 有効期限を過ぎ、猶予の期間内にある文書を、所有者かフォルダ管理者が取得した場合だけ含める。
   */
  graceEndsAt: z.iso.datetime().optional(),

  /** 作成日時(ISO 8601文字列)。 */
  createdAt: z.iso.datetime(),

  /** 最終更新日時(ISO 8601文字列)。 */
  updatedAt: z.iso.datetime(),

  /** 添付ファイル一覧。 */
  attachments: z.array(documentAttachmentSchema),

  /**
   * 所属するフォルダ(所属しない場合は `null`)。
   * 限定公開とパスコード保護のフォルダは、フォルダの URL を知らせないため、成功の応答には含めない (キーを省く)。
   */
  folder: documentFolderSummarySchema.nullable().optional(),

  /** 文書に付けられたタグ。 */
  tags: z.array(z.string()).optional(),

  /** 履歴 (更新で置き換えられた版) を保存する設定かどうか。保護文書の伏せた応答には含まれない。 */
  revisionsEnabled: z.boolean().optional(),

  /**
   * OGP 画像の R2 キー。`/api/assets/` に続けて配信する。
   * 画像が無い文書と、パスコード保護の文書と、保護のフォルダの文書には含めない。
   */
  ogpImageKey: z.string().optional(),

  /**
   * 公開時に保存した説明文 (本文の要約)。
   * 閲覧ページの殻が、本文を読まずに OGP の説明を決めるために使う。メタデータだけを求めた場合に限り、保存されていれば含める。
   * 閲覧を拒む応答 (パスコード保護の 401 など) には含めない。
   */
  description: z.string().optional(),

  /**
   * 本文の先頭の一部 (メタデータだけを求めた場合のみ)。
   * 説明文が保存されていない文書や、OGP 画像が無い文書で、説明の抽出と先頭画像の検出に使う。本文の全体は返さない。
   */
  excerpt: z.string().optional(),

  /**
   * この文書に OGP 画像を設定できるか。
   * パスコード保護の文書と、保護のフォルダの文書では `false`。更新の画面が、画像を生成するかの判断に使う。
   */
  ogpImageAllowed: z.boolean().optional(),
});

/**
 * ドキュメント詳細閲覧レスポンスの型。
 *
 * @interface
 */
export type DocumentResponse = z.infer<typeof documentResponseSchema>;

/** ドキュメント一覧の単一項目スキーマ。 */
export const documentListItemSchema = z.object({
  /** ドキュメントID(`slug`)。 */
  id: z.string(),

  /** ドキュメントのタイトル。 */
  title: z.string(),

  /** 本文の要約・抜粋テキスト(未設定時と、所有者向けではない一覧の保護ドキュメントは `null`)。 */
  description: z.string().nullable(),

  /** 有効期限日時(ISO 8601文字列、無期限時は `null`)。 */
  expiresAt: z.iso.datetime().nullable(),

  /** 作成日時(ISO 8601文字列)。 */
  createdAt: z.iso.datetime(),

  /** ドキュメント公開範囲(未指定時は `public`)。 */
  visibility: z.enum(DOCUMENT_VISIBILITIES).default('public').optional(),

  /** 添付ファイル数。 */
  attachmentCount: z.number().int().nonnegative(),

  /**
   * 所属するフォルダ(所属しない場合は `null`)。
   * 所有者向けの一覧 (`mine`) と、フォルダを指定した一覧のほかでは、公開のフォルダだけを含める。
   * 限定公開とパスコード保護のフォルダに属する文書では、キーを省く。
   */
  folder: documentFolderSummarySchema.nullable().optional(),

  /** 文書に付けられたタグ。 */
  tags: z.array(z.string()).optional(),
});

/**
 * ドキュメント一覧の単一要素型。
 *
 * @interface
 */
export type DocumentListItem = z.infer<typeof documentListItemSchema>;

/** ドキュメント一覧取得レスポンス(`GET /api/documents`)のスキーマ。 */
export const documentListResponseSchema = z.object({
  /** ドキュメント一覧。 */
  items: z.array(documentListItemSchema),

  /** 現在のページ番号(1始まり)。 */
  page: z.number().int().positive(),

  /** 1ページあたりの最大取得件数。 */
  limit: z.number().int().positive(),

  /** 次のページがあるか。総件数は数えない。 */
  hasNext: z.boolean(),
});

/**
 * ドキュメント一覧取得レスポンスの型。
 *
 * @interface
 */
export type DocumentListResponse = z.infer<typeof documentListResponseSchema>;

/**
 * 更新(`PUT /api/documents/:id`)の 409 の応答で、`error.details.reason` に入る値。
 *
 * 更新の要求の `expectedUpdatedAt` が、保存済みの更新日時と一致しなかった (編集の元にした版の後に更新された) ことを示す。
 * クライアントは、他の競合と区別して、最新の本文との統合へ進むために使う。
 */
export const DOCUMENT_MODIFIED_REASON = 'document_modified';

/**
 * 文書の認可が、送られたトークンの無効 (形式の不正、未指定、ロールの不足) で断った応答 (401 と 403) で、
 * `error.details.reason` に入る値。
 *
 * クライアントは、凍結やストレージへの転送の失敗など、トークンが有効でも起きる 401 と 403 と区別して、
 * 保存済みのトークンの破棄と、入力のし直しへ進むために使う。文言には頼らない。
 */
export const TOKEN_REJECTED_REASON = 'token_rejected';

/** ドキュメント更新要求(`PUT /api/documents/:id`)のバリデーションスキーマ。 */
export const documentUpdateRequestSchema = z
  .object({
    /** ドキュメントのタイトル。 */
    title: documentTitleSchema(DOCUMENT_TITLE_MESSAGES, { trim: true }),

    /** 本文の要約・抜粋テキスト(任意)。 */
    description: z
      .string()
      .max(
        MAX_DESCRIPTION_LENGTH,
        `抜粋は${MAX_DESCRIPTION_LENGTH}文字以下である必要がある。`,
      )
      .optional(),

    /** R2にアップロード済みのMarkdown本文オブジェクトキー。 */
    contentR2Key: z.string().min(1, '本文のR2キーは必須である。'),

    /** ドキュメントに紐づく添付ファイル情報の一覧。 */
    attachments: documentAttachmentListSchema,

    /** ドキュメント公開範囲(未指定時は既存設定を維持。指定には `edit` 権限が必要)。 */
    visibility: z.enum(DOCUMENT_VISIBILITIES).optional(),

    /** パスコード保護時の平文パスコード(未指定時は既存設定を維持。指定には `edit` 権限が必要)。 */
    passcode: passcodeInputSchema
      .max(
        MAX_PASSCODE_LENGTH,
        `パスコードは${MAX_PASSCODE_LENGTH}文字以下である必要がある。`,
      )
      .optional(),

    /**
     * 新しい版に紐づける OGP 画像(任意)。
     *
     * 省略すると、既存の OGP 画像を外す。題名や説明が変わると画像が古くなるため、更新のたびに指定し直す。
     */
    ogpImage: documentOgpImageSchema.optional(),

    /**
     * 更新の前提とする、編集の元にした版の更新日時(任意)。
     *
     * 保存済みの更新日時と一致しない場合は、編集の元にした版の後に他の更新があったとして、何も変更せず 409 を返す。
     * 未指定の更新は、他の更新を検知せず上書きする。形式は、取得と更新の応答が返す値をそのまま受け取るため、検査しない。
     */
    expectedUpdatedAt: z.string().min(1).max(64).optional(),
  })
  .refine(
    (data) => {
      if (data.passcode) {
        return data.passcode.length >= MIN_PASSCODE_LENGTH;
      }
      return true;
    },
    {
      message: `パスコードは${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字である必要がある。`,
      path: ['passcode'],
    },
  );

/**
 * ドキュメント更新要求の型。
 *
 * @interface
 */
export type DocumentUpdateRequest = z.infer<typeof documentUpdateRequestSchema>;

/** ドキュメント更新レスポンス(`PUT /api/documents/:id`)のスキーマ。 */
export const documentUpdateResponseSchema = z.object({
  /** ドキュメントID(`Slug`)。 */
  id: z.string(),

  /** 公開パーマリンクURLまたはパス。 */
  url: z.string(),

  /** ドキュメントのタイトル。 */
  title: z.string(),

  /** ドキュメント公開範囲。 */
  visibility: z.enum(DOCUMENT_VISIBILITIES).default('public'),

  /** 本文の要約・抜粋テキスト(`null` の場合は未設定)。 */
  description: z.string().nullable(),

  /** 有効期限日時(ISO 8601文字列、無期限時は `null`)。 */
  expiresAt: z.iso.datetime().nullable(),

  /** 作成日時(ISO 8601文字列)。 */
  createdAt: z.iso.datetime(),

  /** 最終更新日時(ISO 8601文字列)。 */
  updatedAt: z.iso.datetime(),
});

/**
 * ドキュメント更新レスポンスの型。
 *
 * @interface
 */
export type DocumentUpdateResponse = z.infer<
  typeof documentUpdateResponseSchema
>;

/**
 * 文書の整理要求(`PATCH /api/documents/:id/organize`)のスキーマ。
 *
 * フォルダへの移動とタグの付け替えを、本文を送らずに行う。
 * `folderId` に `null` を指定するとフォルダから外し、`tags` は指定した内容で置き換える。
 */
export const documentOrganizeRequestSchema = z
  .object({
    /** 移動先のフォルダの ID。`null` でフォルダから外す。 */
    folderId: documentFolderIdSchema.nullable().optional(),

    /** 付け替え後のタグの全体。空の配列ですべて外す。 */
    tags: documentTagsSchema.optional(),
  })
  .refine((data) => data.folderId !== undefined || data.tags !== undefined, {
    message: 'folderId または tags のどちらかを指定する必要がある。',
  });

/**
 * 文書の整理要求の型。
 *
 * @interface
 */
export type DocumentOrganizeRequest = z.infer<
  typeof documentOrganizeRequestSchema
>;

/** 文書の整理レスポンス(`PATCH /api/documents/:id/organize`)のスキーマ。 */
export const documentOrganizeResponseSchema = z.object({
  /** ドキュメントID(`Slug`)。 */
  id: z.string(),

  /** 所属するフォルダの ID(所属しない場合は `null`)。 */
  folderId: z.string().nullable(),

  /** 整理後のタグ。 */
  tags: z.array(z.string()),

  /** 最終更新日時(ISO 8601文字列)。 */
  updatedAt: z.iso.datetime(),
});

/**
 * 文書の整理レスポンスの型。
 *
 * @interface
 */
export type DocumentOrganizeResponse = z.infer<
  typeof documentOrganizeResponseSchema
>;

/** ドキュメント再公開・有効期限延長要求(`POST /api/documents/:id/renew`)のスキーマ。 */
export const documentRenewRequestSchema = z.object({
  /** 新しい有効期限プリセット指定。 */
  expiration: z.enum(EXPIRATION_PRESETS, {
    error: '無効な有効期限指定である。',
  }),
});

/**
 * ドキュメント再公開・有効期限延長要求の型。
 *
 * @interface
 */
export type DocumentRenewRequest = z.infer<typeof documentRenewRequestSchema>;

/** ドキュメント再公開・有効期限延長レスポンス(`POST /api/documents/:id/renew`)のスキーマ。 */
export const documentRenewResponseSchema = z.object({
  /** ドキュメントID(`Slug`)。 */
  id: z.string(),

  /** 公開パーマリンクURLまたはパス。 */
  url: z.string(),

  /** 更新後の有効期限日時(ISO 8601文字列、無期限時は `null`)。 */
  expiresAt: z.iso.datetime().nullable(),

  /** 最終更新日時(ISO 8601文字列)。 */
  updatedAt: z.iso.datetime(),
});

/**
 * ドキュメント再公開・有効期限延長レスポンスの型。
 *
 * @interface
 */
export type DocumentRenewResponse = z.infer<typeof documentRenewResponseSchema>;

/** ドキュメント削除レスポンス(`DELETE /api/documents/:id`)のスキーマ。 */
export const documentDeleteResponseSchema = z.object({
  /** 削除成功フラグ。 */
  success: z.boolean(),

  /** 削除されたドキュメントID(`Slug`)。 */
  id: z.string(),
});

/**
 * ドキュメント削除レスポンスの型。
 *
 * @interface
 */
export type DocumentDeleteResponse = z.infer<
  typeof documentDeleteResponseSchema
>;

/** パスコード照合要求(`POST /api/documents/:id/verify-passcode`)のスキーマ。 */
export const documentVerifyPasscodeRequestSchema = z.object({
  /** 照合対象のパスコード文字列。 */
  passcode: passcodeInputSchema.min(1, 'パスコードは必須である。'),
});

/**
 * パスコード照合要求の型。
 *
 * @interface
 */
export type DocumentVerifyPasscodeRequest = z.infer<
  typeof documentVerifyPasscodeRequestSchema
>;

/** パスコード照合レスポンス(`POST /api/documents/:id/verify-passcode`)のスキーマ。 */
export const documentVerifyPasscodeResponseSchema = z.object({
  /** 照合成功フラグ。 */
  success: z.boolean(),

  /** 発行された閲覧認証トークン(`JWT`)。 */
  token: z.string().optional(),

  /** トークンの有効期限日時(ISO 8601文字列)。 */
  expiresAt: z.iso.datetime().optional(),
});

/**
 * パスコード照合レスポンスの型。
 *
 * @interface
 */
export type DocumentVerifyPasscodeResponse = z.infer<
  typeof documentVerifyPasscodeResponseSchema
>;

/** 保護ドキュメントの未認証時情報スキーマ。 */
export const documentProtectedInfoSchema = z.object({
  /** ドキュメントID(`Slug`)。 */
  id: z.string(),

  /** ドキュメントのタイトル。 */
  title: z.string(),

  /**
   * 文書自身の公開範囲。
   * 文書自身の保護が原因なら `protected` で、パスコード保護のフォルダが原因なら文書の設定のまま (`public` など) である。
   */
  visibility: z.enum(DOCUMENT_VISIBILITIES),

  /** 保護状態フラグ(`true`)。 */
  isProtected: z.literal(true),

  /** 公開ステータス。 */
  status: z.enum(DOCUMENT_STATUSES),

  /** 所有者ユーザー識別子(`null` の場合は匿名ドキュメント)。 */
  ownerUserId: z.string().nullable().optional(),

  /** 所有者プロバイダ種別(`null` の場合は匿名ドキュメント)。 */
  ownerProvider: z.enum(OAUTH_PROVIDERS).nullable().optional(),

  /** 有効期限日時(ISO 8601文字列、無期限時は `null`)。 */
  expiresAt: z.iso.datetime().nullable(),

  /** 作成日時(ISO 8601文字列)。 */
  createdAt: z.iso.datetime(),

  /** 最終更新日時(ISO 8601文字列)。 */
  updatedAt: z.iso.datetime(),

  /** 添付ファイル一覧(未認証時は空配列)。 */
  attachments: z.array(documentAttachmentSchema).default([]),
});

/**
 * 保護ドキュメントの未認証時情報の型。
 *
 * @interface
 */
export type DocumentProtectedInfo = z.infer<typeof documentProtectedInfoSchema>;

/**
 * 閲覧の認証が無い要求への 401 の応答(`GET /api/documents/:id`)のスキーマ。
 *
 * 原因がパスコード保護のフォルダの場合だけ、`document` と並べて `folder` を含める。
 * 呼び出し側は `folder` の有無で、フォルダのパスコードと文書のパスコードのどちらを求めるかを決める。
 */
export const documentProtectedResponseSchema = z.object({
  /** エラーの情報。 */
  error: z.object({
    /** 利用者へ示すメッセージ。 */
    message: z.string(),
  }),

  /** 本文と添付を伏せた文書の情報。 */
  document: documentProtectedInfoSchema,

  /** 原因のフォルダ(パスコード保護のフォルダが原因の場合に限る)。 */
  folder: documentFolderSummarySchema.optional(),
});

/**
 * 閲覧の認証が無い要求への 401 の応答の型。
 *
 * @interface
 */
export type DocumentProtectedResponse = z.infer<
  typeof documentProtectedResponseSchema
>;

/** ドキュメント所有権移譲要求(`POST /api/documents/:id/claim`)のスキーマ。 */
export const documentClaimRequestSchema = z.object({
  /** ドキュメントの特権管理トークン(`edit_token`)。 */
  editToken: z
    .string()
    .regex(EDIT_TOKEN_PATTERN, '無効な編集用トークン形式です。'),
});

/**
 * ドキュメント所有権移譲要求の型。
 *
 * @interface
 */
export type DocumentClaimRequest = z.infer<typeof documentClaimRequestSchema>;

/** ドキュメント所有権移譲レスポンス(`POST /api/documents/:id/claim`)のスキーマ。 */
export const documentClaimResponseSchema = z.object({
  /** 移譲処理成功フラグ。 */
  success: z.boolean(),

  /** 対象ドキュメントID(`Slug`)。 */
  id: z.string(),

  /** 紐付けられた所有者ユーザー識別子。 */
  ownerUserId: z.string(),

  /** 紐付けられた所有者プロバイダ種別。 */
  ownerProvider: z.enum(OAUTH_PROVIDERS),

  /** 最終更新日時(ISO 8601文字列)。 */
  updatedAt: z.iso.datetime(),
});

/**
 * ドキュメント所有権移譲レスポンスの型。
 *
 * @interface
 */
export type DocumentClaimResponse = z.infer<typeof documentClaimResponseSchema>;

/** 文書の所有者の照会レスポンス (`GET /api/documents/:id/ownership`) の `Zod` スキーマ。 */
export const documentOwnershipResponseSchema = z.object({
  /** 要求のセッションのユーザーが、文書の所有者であれば `true`。未ログインや所有者以外は `false`。 */
  isOwner: z.boolean(),
});

/**
 * 文書の所有者の照会レスポンスの型。
 *
 * @interface
 */
export type DocumentOwnershipResponse = z.infer<
  typeof documentOwnershipResponseSchema
>;
