/** タグの入力のバリデーションスキーマ。 */

import { z } from 'zod';
import { MAX_TAG_LENGTH, MAX_TAGS_PER_DOCUMENT } from '../constants/limits.ts';
import { validateTag } from '../utils/folder.ts';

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
