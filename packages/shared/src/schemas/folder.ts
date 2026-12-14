/** フォルダ、別名、タグ、文書一覧の絞り込みのバリデーションスキーマおよび型定義。 */

import { z } from 'zod';
import {
  FOLDER_VISIBILITIES,
  MAX_DESCRIPTION_LENGTH,
  MAX_FOLDER_SLUG_LENGTH,
  MAX_FOLDER_TITLE_LENGTH,
  MAX_PASSCODE_LENGTH,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_DOCUMENT,
  MIN_FOLDER_SLUG_LENGTH,
  MIN_FOLDER_TITLE_LENGTH,
  MIN_PASSCODE_LENGTH,
  OAUTH_PROVIDERS,
} from '../constants/limits.ts';
import { EDIT_TOKEN_PATTERN } from '../constants/tokens.ts';
import {
  type FolderSlugValidation,
  validateFolderSlug,
  validateTag,
} from '../utils/folder.ts';
import { passcodeInputSchema } from './document.ts';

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

/** タグの検証で拒否された理由ごとの文言。 */
const TAG_MESSAGES = {
  length: `タグは 1〜${MAX_TAG_LENGTH} 文字で入力してください。`,
  format: 'タグには、空白、カンマ、見えない文字を使えません。',
} as const;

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

/** タグ 1 件の入力のスキーマ。出力は正規化したタグである。 */
export const tagSchema = z
  .string()
  .superRefine((value, context) => {
    const result = validateTag(value);
    if (!result.ok) {
      context.addIssue({
        code: 'custom',
        message: TAG_MESSAGES[result.reason],
      });
    }
  })
  .transform((value) => {
    const result = validateTag(value);
    return result.ok ? result.tag : '';
  });

/**
 * 文書に付けるタグの一覧のスキーマ。
 * 正規化の後に重複を除き (最初の出現の順序を保つ)、除いた件数が `MAX_TAGS_PER_DOCUMENT` を超える場合は拒否する。
 * 巨大な配列を処理しないよう、重複を除く前の件数にも、上限の 3 倍の制限をかける。
 */
export const documentTagsSchema = z
  .array(tagSchema)
  .max(
    MAX_TAGS_PER_DOCUMENT * 3,
    `タグは ${MAX_TAGS_PER_DOCUMENT} 件までです。`,
  )
  .transform((tags) => Array.from(new Set(tags)))
  .pipe(
    z
      .array(z.string())
      .max(
        MAX_TAGS_PER_DOCUMENT,
        `タグは ${MAX_TAGS_PER_DOCUMENT} 件までです。`,
      ),
  );

/** フォルダの名前のスキーマ。 */
const folderTitleSchema = z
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

/** フォルダの投稿設定の型。 */
export type FolderSubmissionSettings = z.infer<
  typeof folderSubmissionSettingsSchema
>;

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

    /** 保護の公開範囲で使う平文パスコード。 */
    passcode: optionalFolderPasscodeSchema,

    /** 他のユーザーからの投稿を受け付けるか。 */
    acceptSubmissions: z.boolean().default(false),
  })
  .refine((data) => (data.visibility === 'protected') === !!data.passcode, {
    message: `パスコード保護の場合だけ、${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH} 文字のパスコードが必要です。`,
    path: ['passcode'],
  });

/** フォルダ作成要求の型 (入力側)。 */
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

    /** 平文パスコード。 */
    passcode: optionalFolderPasscodeSchema,

    /** 他のユーザーからの投稿を受け付けるか。 */
    acceptSubmissions: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.slug !== undefined ||
      data.visibility !== undefined ||
      data.passcode !== undefined ||
      data.acceptSubmissions !== undefined,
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

/** フォルダ更新要求の型。 */
export type FolderUpdateRequest = z.infer<typeof folderUpdateRequestSchema>;

/** 別名の追加要求 (`POST /api/folders/:slug/aliases`) のスキーマ。 */
export const folderAliasCreateRequestSchema = z.object({
  /** 追加する別名の slug。カスタム URL と同じ規則で検査する。 */
  alias: folderSlugSchema,
});

/** 別名の追加要求の型。 */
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

  /** 公開範囲。 */
  visibility: z.enum(FOLDER_VISIBILITIES),

  /** パスコードで保護されているか。 */
  isProtected: z.boolean(),

  /** 他のユーザーからの投稿を受け付けているか。 */
  acceptSubmissions: z.boolean(),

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

/** フォルダの詳細の応答の型。 */
export type FolderResponse = z.infer<typeof folderResponseSchema>;

/** フォルダ作成の応答のスキーマ。管理用トークンは、この応答でだけ返す。 */
export const folderCreateResponseSchema = folderResponseSchema.extend({
  /** フォルダのパス (`/f/<slug>`)。 */
  url: z.string(),

  /** フォルダの管理用 (`edit`) トークン。 */
  editToken: z
    .string()
    .regex(EDIT_TOKEN_PATTERN, '無効な Edit Token 形式です。'),
});

/** フォルダ作成の応答の型。 */
export type FolderCreateResponse = z.infer<typeof folderCreateResponseSchema>;

/** フォルダ削除の応答のスキーマ。 */
export const folderDeleteResponseSchema = z.object({
  /** 削除に成功したか。 */
  success: z.literal(true),

  /** 削除したフォルダの ID。 */
  id: z.string(),
});

/** フォルダ削除の応答の型。 */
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

  /** 公開範囲。 */
  visibility: z.enum(FOLDER_VISIBILITIES),

  /** 他のユーザーからの投稿を受け付けているか。 */
  acceptSubmissions: z.boolean(),

  /** フォルダ内の文書の件数。 */
  documentCount: z.number().int().nonnegative(),

  /** 作成日時 (ISO 8601 文字列)。 */
  createdAt: z.iso.datetime(),
});

/** フォルダ一覧の 1 件の型。 */
export type FolderListItem = z.infer<typeof folderListItemSchema>;

/** フォルダ一覧の応答 (`GET /api/folders`) のスキーマ。 */
export const folderListResponseSchema = z.object({
  /** フォルダの一覧。 */
  items: z.array(folderListItemSchema),

  /** 条件に合う総件数。 */
  total: z.number().int().nonnegative(),

  /** 現在のページ番号 (1 始まり)。 */
  page: z.number().int().positive(),

  /** 1 ページあたりの最大件数。 */
  limit: z.number().int().positive(),

  /** 総ページ数。 */
  totalPages: z.number().int().nonnegative(),
});

/** フォルダ一覧の応答の型。 */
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

/** 別名の解決の応答の型。 */
export type FolderResolveResponse = z.infer<typeof folderResolveResponseSchema>;

/**
 * クエリ文字列の項目を、空文字列を未指定として扱いながら読むための前処理。
 * 他の絞り込みの値と同じく、指定のない項目は結果に含めない。
 */
function emptyToUndefined(value: unknown): unknown {
  return value === '' ? undefined : value;
}

/** クエリ文字列の真偽値 (`1`、`true`、`0`、`false`。大文字小文字は区別しない) と、真偽値そのものを受け付ける。 */
const booleanQuerySchema = z.preprocess((value) => {
  if (typeof value === 'string') {
    const lowered = value.toLowerCase();
    if (lowered === '1' || lowered === 'true') return true;
    if (lowered === '0' || lowered === 'false') return false;
  }
  return value;
}, z.boolean());

/**
 * 文書一覧の絞り込みの入力のスキーマ (整形前)。
 *
 * 指定した項目は AND で組み合わせる。たとえば `mine` と `tag` の両方を指定すると、
 * 「自分の文書で、そのタグを持つもの」に絞る。
 * ページ番号など、絞り込み以外の項目は読み飛ばす。MCP の入力には、この `shape` を使う。
 */
export const documentListFilterInputSchema = z.object({
  /** ログイン中の利用者の文書だけに絞る。 */
  mine: z.preprocess(
    emptyToUndefined,
    booleanQuerySchema
      .optional()
      .describe('ログイン中の利用者の文書だけに絞る。'),
  ),

  /** このタグを持つ文書だけに絞る。 */
  tag: z.preprocess(
    emptyToUndefined,
    tagSchema.optional().describe('このタグを持つ文書だけに絞る。'),
  ),

  /** このフォルダ (正規の slug または別名) の文書だけに絞る。 */
  folder: z.preprocess(
    emptyToUndefined,
    folderSlugReferenceSchema
      .optional()
      .describe('このフォルダ (slug または別名) の文書だけに絞る。'),
  ),
});

/** 文書一覧の絞り込みの型 (検証と正規化の後)。指定のない項目は、キーを持たない。 */
export type DocumentListFilter = {
  [Key in keyof z.output<typeof documentListFilterInputSchema>]?: Exclude<
    z.output<typeof documentListFilterInputSchema>[Key],
    undefined
  >;
};

/**
 * 文書一覧の絞り込みのスキーマ。
 *
 * `documentListFilterInputSchema` の結果から、指定のない項目のキーを除く。
 * `GET /api/documents` が使い、MCP は `documentListFilterInputSchema` の `shape` を共有する。
 */
export const documentListFilterSchema = documentListFilterInputSchema.transform(
  (filter) =>
    Object.fromEntries(
      Object.entries(filter).filter(([, value]) => value !== undefined),
    ) as DocumentListFilter,
);
