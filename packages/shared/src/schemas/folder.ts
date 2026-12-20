/** フォルダ、別名、タグ、文書一覧の絞り込みのバリデーションスキーマおよび型定義。 */

import { z } from 'zod';
import {
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
  OAUTH_PROVIDERS,
} from '../constants/auth.ts';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_DOCUMENT_TITLE_QUERY_LENGTH,
} from '../constants/document.ts';
import {
  FOLDER_VISIBILITIES,
  MAX_FOLDER_SLUG_LENGTH,
  MAX_FOLDER_TITLE_LENGTH,
  MIN_FOLDER_SLUG_LENGTH,
  MIN_FOLDER_TITLE_LENGTH,
} from '../constants/folder.ts';
import {
  MAX_TAGS_PER_FOLDER,
  MAX_TAG_COUNT_LIMIT,
  MAX_TAG_LENGTH,
  TAG_COUNT_DEFAULT_LIMIT,
} from '../constants/tag.ts';
import { EDIT_TOKEN_PATTERN } from '../constants/tokens.ts';
import {
  type FolderSlugValidation,
  normalizeTag,
  validateFolderSlug,
} from '../utils/folder.ts';
import {
  documentFolderIdSchema,
  documentVerifyPasscodeResponseSchema,
  passcodeInputSchema,
} from './document.ts';
import { tagFilterSchema, tagSchema } from './tag.ts';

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

/** フォルダの投稿設定の型。 */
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

    /** 保護の公開範囲で使う平文パスコード。 */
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

/** フォルダ更新要求の型。 */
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

/** フォルダの移動要求の型 (入力側)。 */
export type FolderMoveRequest = z.input<typeof folderMoveRequestSchema>;

/**
 * フォルダの管理者によるタグの削除要求 (`POST /api/folders/:slug/tags/remove`) のスキーマ。
 * 対象のフォルダの文書 (所有者のセッションと PAT は、子孫のフォルダの文書を含む) すべてから、指定したタグを外す。
 */
export const folderTagRemoveRequestSchema = z.object({
  /** 外すタグ。正規化した値になる。 */
  tag: tagSchema,
});

/** フォルダの管理者によるタグの削除要求の型 (入力側)。 */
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

/** フォルダの管理者によるタグの削除の応答の型。 */
export type FolderTagRemoveResponse = z.infer<
  typeof folderTagRemoveResponseSchema
>;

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

/** フォルダの詳細の応答の型。 */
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

/** 祖先 (パンくず) の 1 件の型。 */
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

/** フォルダ一覧の 1 件の型。 */
export type FolderListItem = z.infer<typeof folderListItemSchema>;

/** 子フォルダの 1 件のスキーマ。一覧の項目に、子の数を加える。 */
export const folderChildSchema = folderListItemSchema.extend({
  /** 直下の子フォルダのうち、閲覧者に見せてよいものの数。 */
  childCount: z.number().int().nonnegative(),
});

/** 子フォルダの 1 件の型。 */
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

/** フォルダの取得の応答の型。 */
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

/** タグの絞り込みの式を受け取る項目の説明。API の説明文と、MCP のツールの入力の説明に使う。 */
export const TAG_FILTER_DESCRIPTION =
  'タグで絞る式。空白区切りは AND、縦棒は OR、括弧はグループ、タグの直前のハイフンは除外。例: (設計 | 運用) mcp -古い';

/** 一覧の絞り込みで指定できる、有効期限の状態。 */
export const DOCUMENT_EXPIRY_FILTERS = [
  'approaching',
  'grace',
  'never',
] as const;

/** 一覧の絞り込みの有効期限の状態の型。 */
export type DocumentExpiryFilter = (typeof DOCUMENT_EXPIRY_FILTERS)[number];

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

  /**
   * タグで絞る式。タグ 1 件の指定も、そのまま使える。
   * 空白区切りは AND、縦棒は OR、括弧はグループ、タグの直前のハイフンは除外である。
   */
  tag: z.preprocess(
    emptyToUndefined,
    tagFilterSchema.optional().describe(TAG_FILTER_DESCRIPTION),
  ),

  /** このフォルダ (正規の slug または別名) の文書だけに絞る。 */
  folder: z.preprocess(
    emptyToUndefined,
    folderSlugReferenceSchema
      .optional()
      .describe('このフォルダ (slug または別名) の文書だけに絞る。'),
  ),

  /**
   * 題名に含まれる文字列で絞る (部分一致。ASCII の英字の大文字と小文字は区別しない)。前後の空白は除き、空白だけなら指定が無いものとする。
   * 全件の走査を避けるため、`folder` か `mine` と一緒に指定する (API が検査する)。
   */
  q: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .transform((value) => value.trim())
      .pipe(
        z
          .string()
          .max(
            MAX_DOCUMENT_TITLE_QUERY_LENGTH,
            `題名の検索語は ${MAX_DOCUMENT_TITLE_QUERY_LENGTH} 文字までです。`,
          ),
      )
      .transform((value) => (value === '' ? undefined : value))
      .optional()
      .describe('題名に含まれる文字列で絞る (部分一致)。'),
  ),

  /**
   * 有効期限の状態で絞る (`mine` と一緒に指定する。API が検査する)。
   * `approaching` は期限内で残りが近いもの、`grace` は期限を過ぎて猶予の期間内にあるもの、`never` は無期限のもの。
   */
  expiry: z.preprocess(
    emptyToUndefined,
    z
      .enum(DOCUMENT_EXPIRY_FILTERS, {
        error: '無効な有効期限の状態の指定です。',
      })
      .optional()
      .describe('有効期限の状態で絞る (自分の文書のみ)。'),
  ),

  /**
   * `folder` の子孫のフォルダの文書も含める。`folder` を指定しない場合は無視する。
   * 見せてよい子孫のフォルダだけを対象にする。フォルダの所有者と `mine` には、すべての子孫を対象にする。
   * それ以外には、公開のフォルダと、パスコードを通した同じ境界の保護のフォルダを対象にする。
   */
  descendants: z.preprocess(
    emptyToUndefined,
    booleanQuerySchema
      .optional()
      .describe('`folder` の子孫のフォルダの文書も含める。'),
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

/**
 * タグの件数の `q` の、正規化の前の最大文字数。
 * 正規化で長さが変わる入力 (前後の空白、互換文字) を受け付けつつ、巨大な文字列の処理を避ける上限である。
 */
const MAX_TAG_COUNT_QUERY_INPUT_LENGTH = MAX_TAG_LENGTH * 8;

/** タグの件数の `q` が長すぎるときの文言。 */
const Q_TOO_LONG_MESSAGE = `タグの先頭の文字列は ${MAX_TAG_LENGTH} 文字までです。`;

/**
 * タグの件数の一覧の入力のスキーマ (整形前)。MCP の入力には、この `shape` を使う。
 *
 * `mine`、`folder`、`descendants` は、文書一覧の絞り込みと同じ形で、同じ意味である (指定した項目は AND)。
 * 件数は、この範囲の文書全体で数える。タグの絞り込みの式では絞らない。
 */
export const tagCountQueryInputSchema = documentListFilterInputSchema
  .pick({ mine: true, folder: true, descendants: true })
  .extend({
    /** 前方一致で絞るタグの先頭の文字列。タグと同じ表記に正規化する。 */
    q: z.preprocess(
      emptyToUndefined,
      z
        .string()
        .max(MAX_TAG_COUNT_QUERY_INPUT_LENGTH, Q_TOO_LONG_MESSAGE)
        .transform(normalizeTag)
        .pipe(z.string().max(MAX_TAG_LENGTH, Q_TOO_LONG_MESSAGE))
        .transform((value) => (value === '' ? undefined : value))
        .optional()
        .describe('このタグの先頭の文字列で絞る (前方一致)。'),
    ),

    /** 返すタグの最大件数。件数の多い順に数える。 */
    limit: z.preprocess(
      (value) =>
        value === ''
          ? undefined
          : typeof value === 'string' && /^\d+$/.test(value)
            ? Number(value)
            : value,
      z
        .number()
        .int()
        .min(1)
        .max(MAX_TAG_COUNT_LIMIT)
        .default(TAG_COUNT_DEFAULT_LIMIT)
        .describe('返すタグの最大件数。'),
    ),
  });

/** タグの件数の一覧の入力の型 (検証と正規化の後)。指定のない項目は、キーを持たない。`limit` は必ず持つ。 */
export type TagCountQuery = {
  [Key in keyof z.output<typeof tagCountQueryInputSchema>]?: Exclude<
    z.output<typeof tagCountQueryInputSchema>[Key],
    undefined
  >;
} & { limit: number };

/** タグの件数の一覧の入力のスキーマ。`tagCountQueryInputSchema` の結果から、指定のない項目のキーを除く。 */
export const tagCountQuerySchema = tagCountQueryInputSchema.transform(
  (query) =>
    Object.fromEntries(
      Object.entries(query).filter(([, value]) => value !== undefined),
    ) as TagCountQuery,
);

/**
 * タグの件数の範囲の種類。
 *
 * - `recent`: 全体の公開一覧。最近の公開文書 (`PUBLIC_TAG_COUNT_RECENT_DOCUMENTS` 件) だけで数えた
 * - `all`: 範囲の文書の全体で数えた
 */
export const TAG_COUNT_BASES = ['recent', 'all'] as const;

/** タグの件数の一覧の応答 (`GET /api/tags`) のスキーマ。件数の多い順、同数ならタグの順に並ぶ。 */
export const tagCountResponseSchema = z.object({
  /** タグと、そのタグを持つ文書の件数。 */
  items: z.array(
    z.object({
      tag: z.string(),
      count: z.number().int().nonnegative(),
    }),
  ),

  /** 件数を数えた範囲の種類。 */
  basis: z.enum(TAG_COUNT_BASES),
});

/** タグの件数の一覧の応答の型。 */
export type TagCountResponse = z.infer<typeof tagCountResponseSchema>;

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

/** フォルダのパスコード照合レスポンスの型。 */
export type FolderVerifyPasscodeResponse = z.infer<
  typeof folderVerifyPasscodeResponseSchema
>;
