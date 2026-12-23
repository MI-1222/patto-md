/**
 * タグの入力のバリデーションスキーマ。
 *
 * @module
 */

import { z } from 'zod';
import {
  MAX_TAGS_PER_DOCUMENT,
  MAX_TAG_FILTER_DEPTH,
  MAX_TAG_FILTER_LENGTH,
  MAX_TAG_FILTER_TERMS,
  MAX_TAG_LENGTH,
} from '../constants/tag.ts';
import { validateTag } from '../utils/folder.ts';
import {
  parseTagFilter,
  type TagFilterErrorKind,
  type TagFilterNode,
} from '../utils/tag-filter.ts';

/** タグの検証で拒否された理由ごとの文言。 */
const TAG_MESSAGES = {
  length: `タグは 1〜${MAX_TAG_LENGTH} 文字で入力してください。`,
  format: 'タグには、空白、カンマ、見えない文字を使えません。',
} as const;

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

/** タグの絞り込みの式の構文解析が失敗した理由ごとの文言。 */
const TAG_FILTER_MESSAGES: Record<TagFilterErrorKind, string> = {
  empty: 'タグの絞り込みの式が空です。',
  'too-long': `タグの絞り込みの式は ${MAX_TAG_FILTER_LENGTH} 文字までです。`,
  'too-many-terms': `タグの絞り込みの式に書けるタグは ${MAX_TAG_FILTER_TERMS} 件までです。`,
  'too-deep': `タグの絞り込みの式の括弧は ${MAX_TAG_FILTER_DEPTH} 段までです。`,
  'unbalanced-parenthesis': 'タグの絞り込みの式の括弧が対応していません。',
  'empty-group': 'タグの絞り込みの式の括弧の中が空です。',
  'missing-operand':
    'タグの絞り込みの式で、縦棒の前後や括弧の中には、タグまたは括弧のグループが必要です。',
  'unexpected-token':
    'タグの絞り込みの式で、ハイフンの直後には、空白を挟まずにタグまたは開き括弧を続けてください。',
  'invalid-tag': 'タグの絞り込みの式に、タグとして使えない文字列があります。',
};

/**
 * タグの絞り込みの式のスキーマ。出力は構文木である。
 *
 * 空白区切りが AND、縦棒が OR、括弧がグループ、タグの直前のハイフンが除外である。
 * タグ 1 件だけの指定も、そのまま使える。式の仕様は `parseTagFilter` を参照する。
 */
export const tagFilterSchema = z
  .string()
  .transform((value, context): TagFilterNode => {
    const result = parseTagFilter(value);
    if (!result.ok) {
      context.addIssue({
        code: 'custom',
        message: `${TAG_FILTER_MESSAGES[result.kind]} (${result.position + 1} 文字目)`,
      });
      return z.NEVER;
    }
    return result.filter;
  });
