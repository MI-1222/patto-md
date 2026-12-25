/**
 * 文書一覧の絞り込み (`GET /api/documents` のクエリと MCP の入力) のスキーマおよび型定義。
 *
 * @module
 */

import { z } from 'zod';
import { MAX_DOCUMENT_TITLE_QUERY_LENGTH } from '../constants/document.ts';
import { folderSlugReferenceSchema } from './folder.ts';
import { emptyToUndefined } from './query-input.ts';
import { tagFilterSchema } from './tag.ts';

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

/**
 * 一覧の絞り込みの有効期限の状態の型。
 *
 * @useDeclaredType
 */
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
            `タイトルの検索語は ${MAX_DOCUMENT_TITLE_QUERY_LENGTH} 文字までです。`,
          ),
      )
      .transform((value) => (value === '' ? undefined : value))
      .optional()
      .describe('タイトルに含まれる文字列で絞る (部分一致)。'),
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
      .describe('`folder` の下の階層の文書も含める。'),
  ),
});

/**
 * 文書一覧の絞り込みの型 (検証と正規化の後)。指定のない項目は、キーを持たない。
 *
 * @interface
 */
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
