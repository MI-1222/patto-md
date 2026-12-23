import { z } from 'zod';
import { MAX_PASSCODE_LENGTH, MIN_PASSCODE_LENGTH } from '../constants/auth.ts';
import { isValidPasscodeLength } from '../utils/passcode.ts';
import {
  DOCUMENT_VISIBILITIES,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
} from '../constants/document.ts';
import {
  EXPIRATION_APPROACHING_DAYS,
  EXPIRATION_PRESETS,
} from '../constants/expiration.ts';
import {
  MAX_MCP_CONTENT_BYTES,
  MAX_MCP_IMAGES_PER_REQUEST,
  MCP_LIST_DEFAULT_LIMIT,
  MCP_LIST_MAX_LIMIT,
} from '../constants/mcp.ts';
import { ALLOWED_IMAGE_MIME_TYPES } from '../constants/mime.ts';
import {
  MAX_TAGS_PER_DOCUMENT,
  MAX_TAG_COUNT_LIMIT,
  MAX_TAG_LENGTH,
  TAG_COUNT_DEFAULT_LIMIT,
} from '../constants/tag.ts';
import {
  BYTES_PER_MIB,
  MAX_FILE_NAME_LENGTH,
  MAX_SINGLE_FILE_SIZE,
  MAX_TOTAL_FILE_SIZE,
} from '../constants/upload.ts';
import { documentFolderIdSchema, passcodeInputSchema } from './document.ts';
import { documentSlugSchema, documentTitleSchema } from './document-fields.ts';
import {
  DOCUMENT_EXPIRY_FILTERS,
  documentListFilterInputSchema,
  type DocumentExpiryFilter,
  TAG_FILTER_DESCRIPTION,
} from './document-list-filter.ts';
import { folderTitleSchema } from './folder.ts';
import { documentTagsSchema, tagSchema } from './tag.ts';

/** タイトルの検証で拒否された理由ごとの文言。 */
const MCP_TITLE_MESSAGES = {
  required: 'タイトルの指定が必要です。',
  tooLong: `タイトルは最大${MAX_TITLE_LENGTH}文字までです。`,
};

/** ドキュメント ID (Slug) の形式が合わないときの文言。 */
const MCP_DOCUMENT_ID_MESSAGE = '無効なドキュメントID形式です。';

/** タグの指定の説明に共通する、件数と長さの制限。 */
const TAG_LIMIT_DESCRIPTION = `最大${MAX_TAGS_PER_DOCUMENT}件、1 件${MAX_TAG_LENGTH}文字以内。空白、カンマ、見えない文字は使えない。正規化して重複を除く`;

/** MCP の Markdown 本文の上限(MiB 単位、メッセージ表示用)。 */
const MAX_MCP_CONTENT_MIB = MAX_MCP_CONTENT_BYTES / BYTES_PER_MIB;

/** MCP の Markdown 本文。空文字列と、UTF-8 で上限を超えるものを拒否する。 */
const mcpContentSchema = z
  .string()
  .min(1, '本文の入力が必要です。')
  .refine(
    (content) =>
      new TextEncoder().encode(content).byteLength <= MAX_MCP_CONTENT_BYTES,
    { message: `本文は最大${MAX_MCP_CONTENT_MIB}MiBまでです。` },
  );

/** MCP 経由でアップロードされる添付画像アイテムのバリデーションスキーマ。 */
export const mcpImageItemSchema = z.object({
  /** Markdown 本文の画像の記法で参照している相対パス(例: `./images/arch.png`, `arch.png`)。本文の参照と、`./` の有無やエスケープを除いて突き合わせる。 */
  path: z
    .string()
    .min(1, '画像パスの指定が必要です。')
    .max(
      MAX_FILE_NAME_LENGTH,
      `画像パスは${MAX_FILE_NAME_LENGTH}文字以内で指定してください。`,
    )
    .describe(
      'Markdown 本文の画像の記法 (`![説明](パス)`) に書いた相対パス(例: `./images/arch.png`)。HTML の `<img>` は置換しない',
    ),

  /**
   * 画像データの Base64 文字列。
   *
   * 文字長から概算バイト数(約0.75倍)を算出し、単一ファイル上限以下かを事前検証する。
   */
  base64Data: z
    .string()
    .min(1, 'Base64データの指定が必要です。')
    .refine(
      (data) => {
        const estimatedSize = Math.ceil((data.length * 3) / 4);
        return estimatedSize <= MAX_SINGLE_FILE_SIZE;
      },
      {
        message: `単一画像のサイズは最大${MAX_SINGLE_FILE_SIZE / BYTES_PER_MIB}MBまでです。`,
      },
    )
    .describe('画像データの Base64 文字列(単一最大10MB)'),

  /** 画像の MIME タイプ。 */
  mimeType: z
    .enum(ALLOWED_IMAGE_MIME_TYPES, {
      error: '許可されていない画像形式です。',
    })
    .describe(
      '画像の MIME タイプ(`image/png`, `image/jpeg`, `image/webp`, `image/gif`, `image/svg+xml`)',
    ),
});

/**
 * MCP 添付画像アイテムの型。
 *
 * @interface
 */
export type McpImageItem = z.infer<typeof mcpImageItemSchema>;

/** ドキュメント公開ツール(`publish_document`)の入力オブジェクトスキーマ。 */
export const mcpPublishDocumentBaseSchema = z.object({
  /** ドキュメントのタイトル。 */
  title: documentTitleSchema(MCP_TITLE_MESSAGES).describe(
    'ドキュメントのタイトル(1〜100文字)',
  ),

  /** Markdown 本文。 */
  content: mcpContentSchema.describe(
    `Markdown 本文(UTF-8 で最大${MAX_MCP_CONTENT_MIB}MiB。画像パスを置換した後も同じ上限)`,
  ),

  /** ドキュメントの要約・抜粋(任意)。 */
  description: z
    .string()
    .max(
      MAX_DESCRIPTION_LENGTH,
      `要約は最大${MAX_DESCRIPTION_LENGTH}文字までです。`,
    )
    .optional()
    .describe(
      `ドキュメントの要約・抜粋(任意、最大${MAX_DESCRIPTION_LENGTH}文字)`,
    ),

  /** 有効期限プリセット(既定値: `'7days'`)。 */
  expiration: z
    .enum(EXPIRATION_PRESETS, {
      error: '無効な有効期限の指定です。',
    })
    .default('7days')
    .describe('有効期限プリセット(1day, 7days, 30days, never。既定値: 7days)'),

  /** 公開範囲(既定値: `'unlisted'`)。 */
  visibility: z
    .enum(DOCUMENT_VISIBILITIES, {
      error: '無効な公開範囲の指定です。',
    })
    .default('unlisted')
    .describe('公開範囲(public, unlisted, protected。既定値: unlisted)'),

  /** パスコード保護時の暗証番号(`MIN_PASSCODE_LENGTH` 〜 `MAX_PASSCODE_LENGTH` 文字)。 */
  passcode: passcodeInputSchema
    .min(
      MIN_PASSCODE_LENGTH,
      `パスコードは${MIN_PASSCODE_LENGTH}文字以上で指定してください。`,
    )
    .max(
      MAX_PASSCODE_LENGTH,
      `パスコードは${MAX_PASSCODE_LENGTH}文字以内で指定してください。`,
    )
    .optional()
    .describe(
      `パスコード保護時の暗証番号(visibilityがprotectedの場合は必須、${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字)`,
    ),

  /**
   * 添付画像リスト(任意、最大 `MAX_MCP_IMAGES_PER_REQUEST` 件)。
   *
   * 登録された全画像の概算合計サイズがシステム上限以下かを事前検証する。
   */
  images: z
    .array(mcpImageItemSchema)
    .max(
      MAX_MCP_IMAGES_PER_REQUEST,
      `添付画像は最大${MAX_MCP_IMAGES_PER_REQUEST}件までです。`,
    )
    .refine(
      (images) => {
        const totalEstimatedSize = images.reduce((sum, img) => {
          return sum + Math.ceil((img.base64Data.length * 3) / 4);
        }, 0);
        return totalEstimatedSize <= MAX_TOTAL_FILE_SIZE;
      },
      {
        message: `添付画像の合計サイズは最大${MAX_TOTAL_FILE_SIZE / BYTES_PER_MIB}MBまでです。`,
      },
    )
    .optional()
    .describe(
      `添付画像リスト(最大${MAX_MCP_IMAGES_PER_REQUEST}件、単一最大${MAX_SINGLE_FILE_SIZE / BYTES_PER_MIB}MB、合計最大${MAX_TOTAL_FILE_SIZE / BYTES_PER_MIB}MB)`,
    ),

  /** 所属させるフォルダの ID(任意)。 */
  folderId: documentFolderIdSchema
    .optional()
    .describe(
      '所属させるフォルダの ID(任意。`list_folders` で確かめた `id`。slug ではない)。自分が所有するフォルダに登録できる。他の利用者のフォルダには、投稿を受け付けていて、パスコード保護でない場合に限り登録できる',
    ),

  /** 文書に付けるタグ(任意)。 */
  tags: documentTagsSchema
    .optional()
    .describe(`文書に付けるタグ(任意。${TAG_LIMIT_DESCRIPTION})`),
});

/**
 * ドキュメント公開ツールの完成バリデーションスキーマ。
 *
 * visibility が protected の場合は、暗証番号(passcode)の入力を必須とする。
 */
export const mcpPublishDocumentSchema = mcpPublishDocumentBaseSchema.refine(
  (data) => {
    if (data.visibility === 'protected') {
      return (
        typeof data.passcode === 'string' &&
        isValidPasscodeLength(data.passcode)
      );
    }
    return true;
  },
  {
    message: `公開範囲に protected を指定する場合は、${MIN_PASSCODE_LENGTH}〜${MAX_PASSCODE_LENGTH}文字のパスコード(passcode)の指定が必須です。`,
    path: ['passcode'],
  },
);

/**
 * ドキュメント公開ツールの入力型。
 *
 * @interface
 */
export type McpPublishDocumentInput = z.infer<typeof mcpPublishDocumentSchema>;

/** ドキュメント更新ツール(`update_document`)の入力オブジェクトスキーマ。 */
export const mcpUpdateDocumentBaseSchema = z.object({
  /** 対象ドキュメントの Slug(12文字)。 */
  id: documentSlugSchema(MCP_DOCUMENT_ID_MESSAGE).describe(
    '更新対象ドキュメントのID(Slug 12文字)',
  ),

  /**
   * 更新の前提とする、取得時の更新日時(任意)。
   *
   * 保存済みの更新日時と一致しない場合は、取得の後に他の更新があったとして更新を拒否する。
   * 形式は、`get_document` と更新の応答が返す値をそのまま受け取るため、検査しない。
   */
  expectedUpdatedAt: z
    .string()
    .min(1, '取得時の更新日時が空です。')
    .max(64, '取得時の更新日時が長すぎます。')
    .optional()
    .describe(
      'get_document で取得した「更新日時」の値(任意。指定すると、取得の後に他の更新があった場合に更新を拒否する。無期限の文書では指定を推奨)',
    ),

  /** 更新後の Markdown 本文。 */
  content: mcpContentSchema.describe(
    `更新後の Markdown 本文(UTF-8 で最大${MAX_MCP_CONTENT_MIB}MiB。画像パスを置換した後も同じ上限)`,
  ),

  /** 更新後のドキュメントタイトル(任意)。未指定時は既存維持。 */
  title: documentTitleSchema(MCP_TITLE_MESSAGES)
    .optional()
    .describe('更新後のタイトル(任意。未指定時は既存維持)'),

  /** 更新後の要約・抜粋(任意)。 */
  description: z
    .string()
    .max(
      MAX_DESCRIPTION_LENGTH,
      `要約は最大${MAX_DESCRIPTION_LENGTH}文字までです。`,
    )
    .optional()
    .describe('更新後の要約・抜粋(任意)'),

  /** 更新後の公開範囲(任意)。 */
  visibility: z
    .enum(DOCUMENT_VISIBILITIES, {
      error: '無効な公開範囲の指定です。',
    })
    .optional()
    .describe('更新後の公開範囲(任意)'),

  /** 更新後のパスコード(任意)。 */
  passcode: passcodeInputSchema
    .min(
      MIN_PASSCODE_LENGTH,
      `パスコードは${MIN_PASSCODE_LENGTH}文字以上で指定してください。`,
    )
    .max(
      MAX_PASSCODE_LENGTH,
      `パスコードは${MAX_PASSCODE_LENGTH}文字以内で指定してください。`,
    )
    .optional()
    .describe('更新後のパスコード(任意)'),

  /**
   * 新規追加添付画像リスト(任意、最大 `MAX_MCP_IMAGES_PER_REQUEST` 件)。
   *
   * 登録された全画像の概算合計サイズがシステム上限以下かを事前検証する。
   */
  images: z
    .array(mcpImageItemSchema)
    .max(
      MAX_MCP_IMAGES_PER_REQUEST,
      `添付画像は最大${MAX_MCP_IMAGES_PER_REQUEST}件までです。`,
    )
    .refine(
      (images) => {
        const totalEstimatedSize = images.reduce((sum, img) => {
          return sum + Math.ceil((img.base64Data.length * 3) / 4);
        }, 0);
        return totalEstimatedSize <= MAX_TOTAL_FILE_SIZE;
      },
      {
        message: `添付画像の合計サイズは最大${MAX_TOTAL_FILE_SIZE / BYTES_PER_MIB}MBまでです。`,
      },
    )
    .optional()
    .describe('新規追加する添付画像リスト(任意)'),

  /** 付け替え後のフォルダの ID(任意)。`null` でフォルダから外す。 */
  folderId: documentFolderIdSchema
    .nullable()
    .optional()
    .describe(
      '移動先のフォルダの ID(任意。未指定時は現在のフォルダを維持し、`null` でフォルダから外す。移動先には、フォルダの公開と同じ権限が要る)',
    ),

  /** 付け替え後のタグの全体(任意)。 */
  tags: documentTagsSchema
    .optional()
    .describe(
      `付け替え後のタグの全体(任意。未指定時は現在のタグを維持し、空の配列ですべて外す。指定した内容で置き換える。${TAG_LIMIT_DESCRIPTION})`,
    ),
});

/** ドキュメント更新ツールの完成バリデーションスキーマ。項目をまたぐ検査は無い。 */
export const mcpUpdateDocumentSchema = mcpUpdateDocumentBaseSchema;

/**
 * ドキュメント更新ツールの入力型。
 *
 * @interface
 */
export type McpUpdateDocumentInput = z.infer<typeof mcpUpdateDocumentSchema>;

/** ドキュメント取得ツール(`get_document`)の入力バリデーションスキーマ。 */
export const mcpGetDocumentSchema = z.object({
  /** 取得対象ドキュメントの Slug(12文字)。 */
  id: documentSlugSchema(MCP_DOCUMENT_ID_MESSAGE).describe(
    '取得対象ドキュメントのID(Slug 12文字)',
  ),

  /**
   * パスコード保護時の暗証番号(任意)。
   *
   * 最小文字数を引き上げる前に設定された短いパスコードでも閲覧できるよう、下限は空でないことだけを検査する。
   */
  passcode: passcodeInputSchema
    .min(1, 'パスコードを指定してください。')
    .max(
      MAX_PASSCODE_LENGTH,
      `パスコードは${MAX_PASSCODE_LENGTH}文字以内で指定してください。`,
    )
    .optional()
    .describe(
      'パスコード保護ドキュメント、またはパスコード保護のフォルダ内のドキュメントの閲覧時の暗証番号(任意)。所有者は不要。フォルダとドキュメントの両方が保護されている場合は、同じ値が両方に一致する必要がある',
    ),
});

/**
 * ドキュメント取得ツールの入力型。
 *
 * @interface
 */
export type McpGetDocumentInput = z.infer<typeof mcpGetDocumentSchema>;

/** 一覧の絞り込みで指定できる、有効期限の状態。REST の一覧と共通の定義を使う。 */
export const MCP_DOCUMENT_EXPIRY_FILTERS = DOCUMENT_EXPIRY_FILTERS;

/**
 * 一覧の絞り込みの有効期限の状態の型。
 *
 * @useDeclaredType
 */
export type McpDocumentExpiryFilter = DocumentExpiryFilter;

/** 一覧のページ番号と件数の入力。`list_documents` と `list_folders` で共通する。 */
const mcpPagingShape = {
  /** ページ番号(1 始まり)。 */
  page: z
    .number()
    .int('ページ番号は整数で指定してください。')
    .min(1, 'ページ番号は 1 以上で指定してください。')
    .optional()
    .describe('ページ番号(1 始まり。既定値: 1)'),

  /** 1 ページあたりの件数。 */
  limit: z
    .number()
    .int('件数は整数で指定してください。')
    .min(1, '件数は 1 以上で指定してください。')
    .max(MCP_LIST_MAX_LIMIT, `件数は最大${MCP_LIST_MAX_LIMIT}件までです。`)
    .optional()
    .describe(
      `1 ページあたりの件数(最大${MCP_LIST_MAX_LIMIT}件。既定値: ${MCP_LIST_DEFAULT_LIMIT})`,
    ),
};

/**
 * 文書一覧ツール(`list_documents`)の、ツールの登録に使う入力オブジェクトスキーマ。
 *
 * `tag` の式の構文解析は、値を変換するため、1 回しかかけられない。MCP の SDK は登録した `shape` で、
 * ハンドラは `mcpListDocumentsSchema` で入力を検証するため、登録には式を文字列のまま通すこのスキーマを使う。
 */
export const mcpListDocumentsBaseSchema = z.object({
  /** このフォルダ(自分が所有するフォルダの slug または別名)の文書に絞る。 */
  folder: documentListFilterInputSchema.shape.folder.describe(
    '自分が所有するフォルダ(slug または別名)の文書に絞る。省くと、自分の文書を返す',
  ),

  /** `folder` の子孫のフォルダの文書も含める。 */
  descendants: documentListFilterInputSchema.shape.descendants.describe(
    'true を指定すると、folder の子フォルダ以下(子孫のフォルダ)の文書も含める。folder を指定した場合だけ有効',
  ),

  /** タグの式 (構文解析は `mcpListDocumentsSchema` で行う)。 */
  tag: z.string().optional().describe(TAG_FILTER_DESCRIPTION),

  /** 有効期限の状態で絞る。 */
  expiry: z
    .enum(MCP_DOCUMENT_EXPIRY_FILTERS, {
      error: '無効な有効期限の状態の指定です。',
    })
    .optional()
    .describe(
      `有効期限の状態で絞る。approaching: 期限が近い(有効期限内で、残りが${EXPIRATION_APPROACHING_DAYS}日以内)、grace: 期限を過ぎて猶予の期間内にある、never: 無期限`,
    ),

  ...mcpPagingShape,
});

/**
 * 文書一覧ツール(`list_documents`)の入力オブジェクトスキーマ。
 *
 * `folder` を省くと、自分の文書を返す。`folder` を指定すると、自分が所有するフォルダの文書を、
 * 所有者を問わず返す。`tag` と `expiry` は、`folder` と AND で組み合わせられる。
 * `tag` は式 (空白区切りの AND、縦棒の OR、括弧、除外のハイフン) で、検証の結果は構文木になる。
 */
export const mcpListDocumentsSchema = mcpListDocumentsBaseSchema.extend({
  /** タグの絞り込みの式。検証の結果は構文木になる。 */
  tag: documentListFilterInputSchema.shape.tag,
});

/**
 * 文書一覧ツールの入力型。
 *
 * @interface
 */
export type McpListDocumentsInput = z.infer<typeof mcpListDocumentsSchema>;

/**
 * タグの件数ツール(`list_tags`)の入力オブジェクトスキーマ。
 *
 * `folder` を省くと、自分の文書のタグを返す。`folder` を指定すると、自分が所有するフォルダの文書のタグを、
 * 所有者を問わず数える。`q` の正規化と、`limit` の既定値は、ハンドラが `tagCountQuerySchema` で行う。
 */
export const mcpListTagsSchema = z.object({
  /** このフォルダ(自分が所有するフォルダの slug または別名)の文書のタグに絞る。 */
  folder: documentListFilterInputSchema.shape.folder.describe(
    '自分が所有するフォルダ(slug または別名)の文書のタグに絞る。省くと、自分の文書のタグを返す',
  ),

  /** `folder` の子孫のフォルダの文書のタグも数える。 */
  descendants: documentListFilterInputSchema.shape.descendants.describe(
    'true を指定すると、folder の子フォルダ以下(子孫のフォルダ)の文書のタグも数える。folder を指定した場合だけ有効',
  ),

  /** タグの先頭の文字列 (前方一致)。 */
  q: z
    .string()
    .optional()
    .describe(
      `このタグの先頭の文字列で絞る(前方一致。最大${MAX_TAG_LENGTH}文字。表記は正規化される)`,
    ),

  /** 返すタグの最大件数。 */
  limit: z
    .number()
    .int('件数は整数で指定してください。')
    .min(1, '件数は 1 以上で指定してください。')
    .max(MAX_TAG_COUNT_LIMIT, `件数は最大${MAX_TAG_COUNT_LIMIT}件までです。`)
    .optional()
    .describe(
      `返すタグの最大件数(最大${MAX_TAG_COUNT_LIMIT}件。既定値: ${TAG_COUNT_DEFAULT_LIMIT})`,
    ),
});

/**
 * タグの件数ツールの入力型。
 *
 * @interface
 */
export type McpListTagsInput = z.infer<typeof mcpListTagsSchema>;

/** フォルダ一覧ツール(`list_folders`)の入力オブジェクトスキーマ。自分が所有するフォルダを返す。 */
export const mcpListFoldersSchema = z.object(mcpPagingShape);

/**
 * フォルダ一覧ツールの入力型。
 *
 * @interface
 */
export type McpListFoldersInput = z.infer<typeof mcpListFoldersSchema>;

/** 文書削除ツール(`delete_document`)の入力バリデーションスキーマ。 */
export const mcpDeleteDocumentSchema = z.object({
  /** 削除対象ドキュメントの Slug(12文字)。 */
  id: documentSlugSchema(MCP_DOCUMENT_ID_MESSAGE).describe(
    '削除対象ドキュメントのID(Slug 12文字)',
  ),

  /** 削除の意思の確認。`true` のみ受け付ける。 */
  confirm: z
    .literal(true, {
      error:
        '削除するには、利用者に確認した上で confirm に true を指定する必要があります。',
    })
    .describe(
      '削除の確認。人間の利用者が、この文書の削除を明示的に承認した場合に限り true を指定する',
    ),
});

/**
 * 文書削除ツールの入力型。
 *
 * @interface
 */
export type McpDeleteDocumentInput = z.infer<typeof mcpDeleteDocumentSchema>;

/** フォルダのタグ削除ツール(`remove_folder_tag`)の入力バリデーションスキーマ。 */
export const mcpRemoveFolderTagSchema = z.object({
  /** タグを外す対象のフォルダの ID。自分が所有するフォルダに限る。 */
  folderId: documentFolderIdSchema.describe(
    'タグを外す対象のフォルダのID。自分が所有するフォルダに限る(list_folders で確認する)',
  ),

  /** 外すタグ。正規化した値になる。 */
  tag: tagSchema.describe(
    '外すタグ。list_tags の folder と descendants で、使われているタグを確認する',
  ),

  /** 削除の意思の確認。`true` のみ受け付ける。 */
  confirm: z
    .literal(true, {
      error:
        'タグを外すには、利用者に確認した上で confirm に true を指定する必要があります。',
    })
    .describe(
      '削除の確認。人間の利用者が、このタグを外すことを明示的に承認した場合に限り true を指定する',
    ),
});

/**
 * フォルダのタグ削除ツールの入力型。
 *
 * @interface
 */
export type McpRemoveFolderTagInput = z.infer<typeof mcpRemoveFolderTagSchema>;

/** フォルダ管理ツール(`manage_folder`)の操作。 */
export const MCP_FOLDER_ACTIONS = ['create', 'update'] as const;

/**
 * フォルダ管理ツールの操作の型。
 *
 * @useDeclaredType
 */
export type McpFolderAction = (typeof MCP_FOLDER_ACTIONS)[number];

/** MCP からフォルダを作るときに指定できる公開範囲。パスコード保護は、MCP から設定できない。 */
export const MCP_FOLDER_CREATE_VISIBILITIES = ['public', 'unlisted'] as const;

/** フォルダ管理ツールの入力オブジェクトスキーマ。ツールの登録には、この形を使う。 */
export const mcpManageFolderBaseSchema = z.object({
  /** 操作。`create` は作成、`update` は名前と説明の変更。 */
  action: z
    .enum(MCP_FOLDER_ACTIONS, { error: '無効な操作の指定です。' })
    .describe(
      '操作。create: フォルダを作成する。update: 自分が所有するフォルダの名前と説明を変更する',
    ),

  /** 変更するフォルダの ID。`update` で必須。 */
  folderId: documentFolderIdSchema
    .optional()
    .describe(
      '変更するフォルダの ID(update で必須。list_folders で確かめる。create では指定しない)',
    ),

  /** 親にするフォルダの ID。`create` だけで指定できる。 */
  parentId: documentFolderIdSchema
    .optional()
    .describe(
      '親にするフォルダの ID(create のみ。list_folders で確かめた、自分が所有するフォルダ。省くと最上位に作る)。作成の後は、MCP から移動できない',
    ),

  /** フォルダの名前。`create` で必須。 */
  title: folderTitleSchema
    .optional()
    .describe('フォルダの名前(create で必須。update では指定した場合だけ変更)'),

  /** フォルダの説明。`update` では `null` で消す。 */
  description: z
    .string()
    .trim()
    .min(
      1,
      '説明は 1 文字以上で指定してください。説明が無い場合は省略し、update で消すには、空の文字列ではなく null を指定してください。',
    )
    .max(
      MAX_DESCRIPTION_LENGTH,
      `説明は ${MAX_DESCRIPTION_LENGTH} 文字以下で入力してください。`,
    )
    .nullable()
    .optional()
    .describe(
      'フォルダの説明(任意。update では null で消す。未指定時は変更しない)',
    ),

  /** 作成するフォルダの公開範囲。`create` だけで指定できる。 */
  visibility: z
    .enum(MCP_FOLDER_CREATE_VISIBILITIES, {
      error:
        'MCP から指定できる公開範囲は public と unlisted です。パスコード保護は、MCP からは設定できません。人間に依頼してください。',
    })
    .optional()
    .describe(
      '作成するフォルダの公開範囲(create のみ。public: 公開の一覧に載る、unlisted: URL を知る人だけが見られる。既定値: unlisted)。作成の後は、MCP から変更できない',
    ),
});

/**
 * フォルダ管理ツールの完成バリデーションスキーマ。
 * 操作ごとに必須の項目と、指定できない項目を検査する。
 */
export const mcpManageFolderSchema = mcpManageFolderBaseSchema.superRefine(
  (data, context) => {
    if (data.action === 'create') {
      if (data.title === undefined) {
        context.addIssue({
          code: 'custom',
          message: 'フォルダを作成するには、名前の指定が必要です。',
          path: ['title'],
        });
      }
      if (data.folderId !== undefined) {
        context.addIssue({
          code: 'custom',
          message: 'フォルダの作成では、folderId を指定できません。',
          path: ['folderId'],
        });
      }
      if (data.description === null) {
        context.addIssue({
          code: 'custom',
          message: 'フォルダの作成では、description に null を指定できません。',
          path: ['description'],
        });
      }
      return;
    }

    if (data.folderId === undefined) {
      context.addIssue({
        code: 'custom',
        message: 'フォルダを変更するには、folderId の指定が必要です。',
        path: ['folderId'],
      });
    }
    if (data.visibility !== undefined) {
      context.addIssue({
        code: 'custom',
        message: '公開範囲は、MCP から変更できません。人間に依頼してください。',
        path: ['visibility'],
      });
    }
    if (data.parentId !== undefined) {
      context.addIssue({
        code: 'custom',
        message:
          '親のフォルダは、MCP から変更できません。人間に依頼してください。',
        path: ['parentId'],
      });
    }
    if (data.title === undefined && data.description === undefined) {
      context.addIssue({
        code: 'custom',
        message: '変更する項目(title か description)を指定してください。',
      });
    }
  },
);

/**
 * フォルダ管理ツールの入力型。
 *
 * @interface
 */
export type McpManageFolderInput = z.infer<typeof mcpManageFolderSchema>;
