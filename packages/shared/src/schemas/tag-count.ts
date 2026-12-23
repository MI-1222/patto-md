/**
 * タグの件数の一覧 (`GET /api/tags` のクエリと応答、MCP の入力) のスキーマおよび型定義。
 *
 * @module
 */

import { z } from 'zod';
import {
  MAX_TAG_COUNT_LIMIT,
  MAX_TAG_LENGTH,
  TAG_COUNT_DEFAULT_LIMIT,
} from '../constants/tag.ts';
import { normalizeTag } from '../utils/folder.ts';
import { documentListFilterInputSchema } from './document-list-filter.ts';
import { emptyToUndefined } from './query-input.ts';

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

/**
 * タグの件数の一覧の入力の型 (検証と正規化の後)。指定のない項目は、キーを持たない。`limit` は必ず持つ。
 *
 * @interface
 */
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
      /** タグ。 */
      tag: z.string(),
      /** 数えた範囲で、そのタグを持つ文書の件数。 */
      count: z.number().int().nonnegative(),
    }),
  ),

  /** 件数を数えた範囲の種類。 */
  basis: z.enum(TAG_COUNT_BASES),
});

/**
 * タグの件数の一覧の応答の型。
 *
 * @interface
 */
export type TagCountResponse = z.infer<typeof tagCountResponseSchema>;
