/**
 * フォルダと別名のバリデーションスキーマおよび型定義。
 *
 * @module
 */

import { z } from 'zod';
import {
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  OAUTH_PROVIDERS,
} from '../constants/auth.ts';
import { MAX_DESCRIPTION_LENGTH } from '../constants/document.ts';
import {
  FOLDER_VISIBILITIES,
  MAX_FOLDER_SLUG_LENGTH,
  MAX_FOLDER_TITLE_LENGTH,
  MIN_FOLDER_SLUG_LENGTH,
  MIN_FOLDER_TITLE_LENGTH,
} from '../constants/folder.ts';
import { MAX_TAGS_PER_FOLDER } from '../constants/tag.ts';
import { EDIT_TOKEN_PATTERN } from '../constants/tokens.ts';
import {
  type FolderSlugValidation,
  validateFolderSlug,
} from '../utils/folder.ts';
import {
  documentFolderIdSchema,
  documentVerifyPasscodeResponseSchema,
  passcodeInputSchema,
} from './document.ts';
import { tagSchema } from './tag.ts';

/** slug の検証で拒否された理由ごとの文言。 */
const FOLDER_SLUG_MESSAGES = {
  length: `URL は ${MIN_FOLDER_SLUG_LENGTH}〜${MAX_FOLDER_SLUG_LENGTH} 文字で入力してください。`,
  format:
    'URL には、小文字の英数字とハイフンだけを使えます。ハイフンは先頭、末尾、連続に使えません。',
  reserved: 'この URL は予約されているため使えません。',
} as const satisfies Record<
  Extract<FolderSlugValidation, { ok: false }>['reason'],
  string
>;

/**
 * フォルダの slug (カスタム URL) の入力のスキーマ。
 * 前後の空白を除いて小文字にそろえ、長さ、形式、予約語を検査する。出力は正規化した slug である。
 */
export const folderSlugSchema = z
  .string()
  .superRefine((value, context) => {
    const result = validateFolderSlug(value);
    if (!result.ok) {
      context.addIssue({
        code: 'custom',
        message: FOLDER_SLUG_MESSAGES[result.reason],
      });
    }
  })
  .transform((value) => validateFolderSlug(value, { allowReserved: true }))
  .transform((result) => (result.ok ? result.slug : ''));

/**
 * 既存のフォルダを指す slug の入力のスキーマ。
 * 作成済みの slug を引くだけなので、予約語は拒否しない。長さと形式は検査する。
 */
export const folderSlugReferenceSchema = z
  .string()
  .superRefine((value, context) => {
    const result = validateFolderSlug(value, { allowReserved: true });
    if (!result.ok) {
      context.addIssue({
        code: 'custom',
        message: FOLDER_SLUG_MESSAGES[result.reason],
      });
    }
  })
  .transform((value) => validateFolderSlug(value, { allowReserved: true }))
  .transform((result) => (result.ok ? result.slug : ''));

/** フォルダの名前のスキーマ。 */
export const folderTitleSchema = z
  .string()
  .trim()
  .min(MIN_FOLDER_TITLE_LENGTH, 'フォルダ名は必須です。')
  .max(
    MAX_FOLDER_TITLE_LENGTH,
    `フォルダ名は ${MAX_FOLDER_TITLE_LENGTH} 文字以下で入力してください。`,
  );

/** フォルダの説明のスキーマ。 */
const folderDescriptionSchema = z
  .string()
  .max(
    MAX_DESCRIPTION_LENGTH,
    `説明は ${MAX_DESCRIPTION_LENGTH} 文字以下で入力してください。`,
  );

/**
 * フォルダのパスコードの入力のスキーマ。長さの下限と上限を検査する。
 * 入力欄が空のまま送られる要求と同じく、前後の空白を除いた結果が空の場合は、未指定として扱う。
 */
const folderPasscodeSchema = passcodeInputSchema
  .min(
    MIN_PASSCODE_LENGTH,
    `パスコードは ${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH} 文字で入力してください。`,
  )
  .max(
    MAX_PASSCODE_LENGTH,
    `パスコードは ${MAX_PASSCODE_LENGTH} 文字以下で入力してください。`,
  );

/** 空のパスコードを未指定にそろえる前処理を含めた、任意のパスコードのスキーマ。 */
const optionalFolderPasscodeSchema = z.preprocess(
  (value) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  folderPasscodeSchema.optional(),
);

/**
 * フォルダの投稿設定のスキーマ。
 * 1 つのパスコードで閲覧と投稿を守るため、投稿の受付だけを切り替える。
 */
export const folderSubmissionSettingsSchema = z.object({
  /** 他のユーザーからの投稿を受け付けるか。 */
  acceptSubmissions: z.boolean(),
});

/**
 * フォルダの投稿設定の型。
 *
 * @interface
 */
export type FolderSubmissionSettings = z.infer<
  typeof folderSubmissionSettingsSchema
>;

/** フォルダごとのタグの種類の上限のスキーマ。0 以上、既定の上限以下の整数。 */
export const folderTagLimitSchema = z
  .number()
  .int('タグの上限は整数で指定してください。')
  .min(0, 'タグの上限は 0 以上で指定してください。')
  .max(
    MAX_TAGS_PER_FOLDER,
    `タグの上限は ${MAX_TAGS_PER_FOLDER} 件以下で指定してください。`,
  );

/**
 * フォルダ作成要求 (`POST /api/folders`) のスキーマ。
 * `slug` を省くと、API がランダムな slug を発行する。保護の公開範囲にはパスコードが要る。
 */
export const folderCreateRequestSchema = z
  .object({
    /** フォルダの名前。 */
    title: folderTitleSchema,

    /** フォルダの説明 (任意)。 */
    description: folderDescriptionSchema.optional(),

    /** カスタム URL の slug (任意)。ログイン中の利用者だけが指定できる。 */
    slug: folderSlugSchema.optional(),

    /** 公開範囲。 */
    visibility: z.enum(FOLDER_VISIBILITIES).default('public'),

    /** 保護の公開範囲で使う平文パスコード。文字列で指定する。前後の空白を除くと空になる値は、未指定として扱う。 */
    passcode: optionalFolderPasscodeSchema,

    /** 他のユーザーからの投稿を受け付けるか。 */
    acceptSubmissions: z.boolean().default(false),

    /** 親のフォルダの ID (任意)。指定すると子フォルダを作る。自分が所有するフォルダに限る。 */
    parentId: documentFolderIdSchema.optional(),
  })
  .refine((data) => (data.visibility === 'protected') === !!data.passcode, {
    message: `パスコード保護の場合だけ、${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH} 文字のパスコードが必要です。`,
    path: ['passcode'],
  });

/**
 * フォルダ作成要求の型 (入力側)。
 *
 * @interface
 */
export type FolderCreateRequest = z.input<typeof folderCreateRequestSchema>;

/**
 * フォルダ更新要求 (`PUT /api/folders/:slug`) のスキーマ。
 * 指定した項目だけを更新し、1 つも指定しない要求は拒否する。
 * 公開範囲を保護にしてパスコードを省くと、設定済みのパスコードを保つ (未設定の場合は API が拒否する)。
 * 公開範囲を省いてパスコードだけを指定した場合は、スキーマでは通す。現在の公開範囲との整合は API が確かめる。
 */
export const folderUpdateRequestSchema = z
  .object({
    /** フォルダの名前。 */
    title: folderTitleSchema.optional(),

    /** フォルダの説明 (`null` で消す)。 */
    description: folderDescriptionSchema.nullable().optional(),

    /** 新しい正規の slug。古い slug は別名として残す。 */
    slug: folderSlugSchema.optional(),

    /** 公開範囲。 */
    visibility: z.enum(FOLDER_VISIBILITIES).optional(),

    /** 平文パスコード。文字列で指定する。前後の空白を除くと空になる値は、未指定として扱う。 */
    passcode: optionalFolderPasscodeSchema,

    /** 他のユーザーからの投稿を受け付けるか。 */
    acceptSubmissions: z.boolean().optional(),

    /**
     * 部分木の文書で使えるタグの種類の上限。`null` で既定の上限 (`MAX_TAGS_PER_FOLDER`) に戻す。
     * 既定の上限より上げることはできない。
     */
    tagLimit: folderTagLimitSchema.nullable().optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.slug !== undefined ||
      data.visibility !== undefined ||
      data.passcode !== undefined ||
      data.acceptSubmissions !== undefined ||
      data.tagLimit !== undefined,
    { message: '更新する項目を 1 つ以上指定してください。' },
  )
  .refine(
    (data) =>
      data.passcode === undefined ||
      data.visibility === undefined ||
      data.visibility === 'protected',
    {
      message: 'パスコードを指定できるのは、公開範囲が保護の場合だけです。',
      path: ['passcode'],
    },
  );

/**
 * フォルダ更新要求の型。
 *
 * @interface
 */
export type FolderUpdateRequest = z.infer<typeof folderUpdateRequestSchema>;

/**
 * フォルダの移動要求 (`POST /api/folders/:slug/move`) のスキーマ。
 * `parentId` に新しい親のフォルダの ID を指定する。`null` で最上位へ移す。
 * 部分木の実効の公開範囲が緩む移動 (保護の親から外すなど) は、`confirm: true` を要する。
 */
export const folderMoveRequestSchema = z.object({
  /** 新しい親のフォルダの ID。`null` で最上位。 */
  parentId: documentFolderIdSchema.nullable(),

  /** 実効の公開範囲が緩むことを承知しているか。 */
  confirm: z.boolean().default(false),
});

/**
 * フォルダの移動要求の型 (入力側)。
 *
 * @interface
 */
export type FolderMoveRequest = z.input<typeof folderMoveRequestSchema>;

/**
 * フォルダの管理者によるタグの削除要求 (`POST /api/folders/:slug/tags/remove`) のスキーマ。
 * 対象のフォルダの文書 (所有者のセッションと PAT は、子孫のフォルダの文書を含む) すべてから、指定したタグを外す。
 */
export const folderTagRemoveRequestSchema = z.object({
  /** 外すタグ。正規化した値になる。 */
  tag: tagSchema,
});

/**
 * フォルダの管理者によるタグの削除要求の型 (入力側)。
 *
 * @interface
 */
export type FolderTagRemoveRequest = z.input<
  typeof folderTagRemoveRequestSchema
>;

/** フォルダの管理者によるタグの削除の応答のスキーマ。 */
export const folderTagRemoveResponseSchema = z.object({
  /** 外したタグ。 */
  tag: z.string(),

  /** タグを外した文書の件数。 */
  removedCount: z.number().int().nonnegative(),

  /** 対象にした範囲。`subtree` は子孫のフォルダを含み、`folder` はそのフォルダの文書だけ。 */
  scope: z.enum(['subtree', 'folder']),
});

/**
 * フォルダの管理者によるタグの削除の応答の型。
 *
 * @interface
 */
export type FolderTagRemoveResponse = z.infer<
  typeof folderTagRemoveResponseSchema
>;

/** 別名の追加要求 (`POST /api/folders/:slug/aliases`) のスキーマ。 */
export const folderAliasCreateRequestSchema = z.object({
  /** 追加する別名の slug。カスタム URL と同じ規則で検査する。 */
  alias: folderSlugSchema,
});

/**
 * 別名の追加要求の型。
 *
 * @interface
 */
export type FolderAliasCreateRequest = z.infer<
  typeof folderAliasCreateRequestSchema
>;

/** フォルダの詳細の応答のスキーマ。 */
export const folderResponseSchema = z.object({
  /** フォルダの ID。 */
  id: z.string(),

  /** 正規の slug。 */
  slug: z.string(),

  /** フォルダの名前。 */
  title: z.string(),

  /** フォルダの説明 (未設定の場合は `null`)。 */
  description: z.string().nullable(),

  /** 親のフォルダの ID (最上位は `null`)。 */
  parentId: z.string().nullable(),

  /** 最上位を 0 とする深さ。 */
  depth: z.number().int().nonnegative(),

  /** 自分に設定した公開範囲。 */
  visibility: z.enum(FOLDER_VISIBILITIES),

  /** 祖先と自分の公開範囲のうち、最も厳しいもの。 */
  effectiveVisibility: z.enum(FOLDER_VISIBILITIES),

  /** パスコードで保護されているか。祖先の保護を引き継ぐ場合も `true`。 */
  isProtected: z.boolean(),

  /** 他のユーザーからの投稿を受け付けているか。 */
  acceptSubmissions: z.boolean(),

  /** 部分木の文書で使えるタグの種類の上限 (`null` は既定の上限)。 */
  tagLimit: folderTagLimitSchema.nullable(),

  /** 所有者のユーザー ID (匿名で作られたフォルダは `null`)。 */
  ownerUserId: z.string().nullable(),

  /** 所有者の認証プロバイダ (匿名で作られたフォルダは `null`)。 */
  ownerProvider: z.enum(OAUTH_PROVIDERS).nullable(),

  /** 別名の slug の一覧。 */
  aliases: z.array(z.string()),

  /** 作成日時 (ISO 8601 文字列)。 */
  createdAt: z.iso.datetime(),

  /** 最終更新日時 (ISO 8601 文字列)。 */
  updatedAt: z.iso.datetime(),
});

/**
 * フォルダの詳細の応答の型。
 *
 * @interface
 */
export type FolderResponse = z.infer<typeof folderResponseSchema>;

/** 祖先 (パンくず) の 1 件のスキーマ。 */
export const folderSummarySchema = z.object({
  /** フォルダの ID。 */
  id: z.string(),

  /** 正規の slug。 */
  slug: z.string(),

  /** フォルダの名前。 */
  title: z.string(),
});

/**
 * 祖先 (パンくず) の 1 件の型。
 *
 * @interface
 */
export type FolderSummary = z.infer<typeof folderSummarySchema>;

/** フォルダ作成の応答のスキーマ。管理用トークンは、この応答でだけ返す。 */
export const folderCreateResponseSchema = folderResponseSchema.extend({
  /** フォルダのパス (`/f/<slug>`)。 */
  url: z.string(),

  /** フォルダの管理用 (`edit`) トークン。 */
  editToken: z
    .string()
    .regex(EDIT_TOKEN_PATTERN, '無効な Edit Token 形式です。'),
});

/**
 * フォルダ作成の応答の型。
 *
 * @interface
 */
export type FolderCreateResponse = z.infer<typeof folderCreateResponseSchema>;

/** フォルダ削除の応答のスキーマ。 */
export const folderDeleteResponseSchema = z.object({
  /** 削除に成功したか。 */
  success: z.literal(true),

  /** 削除したフォルダの ID。 */
  id: z.string(),
});

/**
 * フォルダ削除の応答の型。
 *
 * @interface
 */
export type FolderDeleteResponse = z.infer<typeof folderDeleteResponseSchema>;

/** フォルダ一覧の 1 件のスキーマ。 */
export const folderListItemSchema = z.object({
  /** フォルダの ID。 */
  id: z.string(),

  /** 正規の slug。 */
  slug: z.string(),

  /** フォルダの名前。 */
  title: z.string(),

  /** フォルダの説明 (未設定の場合は `null`)。 */
  description: z.string().nullable(),

  /** 親のフォルダの ID (最上位は `null`)。 */
  parentId: z.string().nullable(),

  /** 最上位を 0 とする深さ。 */
  depth: z.number().int().nonnegative(),

  /** 自分に設定した公開範囲。 */
  visibility: z.enum(FOLDER_VISIBILITIES),

  /** 祖先と自分の公開範囲のうち、最も厳しいもの。 */
  effectiveVisibility: z.enum(FOLDER_VISIBILITIES),

  /** 他のユーザーからの投稿を受け付けているか。 */
  acceptSubmissions: z.boolean(),

  /** フォルダ内の文書の件数 (子フォルダの文書は含めない)。所有者以外には、公開範囲が公開の文書だけを数える。 */
  documentCount: z.number().int().nonnegative(),

  /** 作成日時 (ISO 8601 文字列)。 */
  createdAt: z.iso.datetime(),
});

/**
 * フォルダ一覧の 1 件の型。
 *
 * @interface
 */
export type FolderListItem = z.infer<typeof folderListItemSchema>;

/** 子フォルダの 1 件のスキーマ。一覧の項目に、子の数を加える。 */
export const folderChildSchema = folderListItemSchema.extend({
  /** 直下の子フォルダのうち、閲覧者に見せてよいものの数。 */
  childCount: z.number().int().nonnegative(),
});

/**
 * 子フォルダの 1 件の型。
 *
 * @interface
 */
export type FolderChild = z.infer<typeof folderChildSchema>;

/**
 * フォルダの取得の応答 (`GET /api/folders/:slug`) のスキーマ。
 * 詳細に、文書の件数と、祖先 (パンくず)、閲覧者に見せてよい子フォルダを加える。
 */
export const folderDetailResponseSchema = folderResponseSchema.extend({
  /** このフォルダ自身の文書の件数 (子孫のフォルダの文書は含めない)。公開中で期限内のものを数え、所有者以外には公開範囲が公開の文書だけを数える。 */
  documentCount: z.number().int().nonnegative(),

  /** 祖先を、最上位から親の順に並べたもの。閲覧者に見せてよい祖先だけを含む。 */
  ancestors: z.array(folderSummarySchema),

  /** 閲覧者に見せてよい子フォルダ。名前の順。 */
  children: z.array(folderChildSchema),
});

/**
 * フォルダの取得の応答の型。
 *
 * @interface
 */
export type FolderDetailResponse = z.infer<typeof folderDetailResponseSchema>;

/** フォルダ一覧の応答 (`GET /api/folders`) のスキーマ。 */
export const folderListResponseSchema = z.object({
  /** フォルダの一覧。 */
  items: z.array(folderListItemSchema),

  /** 現在のページ番号 (1 始まり)。 */
  page: z.number().int().positive(),

  /** 1 ページあたりの最大件数。 */
  limit: z.number().int().positive(),

  /** 次のページがあるか。総件数は数えない。 */
  hasNext: z.boolean(),
});

/**
 * フォルダ一覧の応答の型。
 *
 * @interface
 */
export type FolderListResponse = z.infer<typeof folderListResponseSchema>;

/** 別名の解決の応答のスキーマ。要求の slug から、正規の slug を導く。 */
export const folderResolveResponseSchema = z.object({
  /** フォルダの ID。 */
  id: z.string(),

  /** 正規の slug。 */
  slug: z.string(),

  /** 要求された slug。 */
  requestedSlug: z.string(),

  /** 要求された slug が別名か (`true` の場合、正規の URL への転送を促す)。 */
  isAlias: z.boolean(),
});

/**
 * 別名の解決の応答の型。
 *
 * @interface
 */
export type FolderResolveResponse = z.infer<typeof folderResolveResponseSchema>;

/**
 * フォルダのパスコード照合レスポンス(`POST /api/folders/:slug/verify-passcode`)のスキーマ。
 *
 * 文書の照合の応答に、閲覧認証の対象のフォルダの ID を足す。
 * Web と API が別オリジンの構成では、API が設定する `Cookie` が Web の SSR へ届かない。
 * そのため Web は、この ID を `Cookie` 名に使い、閲覧トークンを Web 側の `Cookie` に保存する。
 */
export const folderVerifyPasscodeResponseSchema =
  documentVerifyPasscodeResponseSchema.extend({
    /**
     * パスコードを照合した境界のフォルダの ID。
     * 保護を継承する子孫のフォルダの URL で照合した場合も、自分を含めて最も近い保護のフォルダの ID になる。
     */
    folderId: z.string(),
  });

/**
 * フォルダのパスコード照合レスポンスの型。
 *
 * @interface
 */
export type FolderVerifyPasscodeResponse = z.infer<
  typeof folderVerifyPasscodeResponseSchema
>;
