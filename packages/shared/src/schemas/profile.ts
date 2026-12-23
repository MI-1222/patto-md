/**
 * ユーザーのプロフィール (表示名) のバリデーションスキーマおよび型定義。
 *
 * @module
 */

import { z } from 'zod';
import { MAX_DISPLAY_NAME_LENGTH } from '../constants/profile.ts';

/**
 * 表示名に使えない文字。制御文字と、書式制御の文字 (双方向の制御、ゼロ幅の空白、タグ文字など。
 * Unicode の一般カテゴリ Cf)、行と段落の区切り、空白に見える埋め草 (ハングルの埋め草、点字の空白など)。
 * 絵文字や一部の文字に必要なゼロ幅の結合子 (U+200C、U+200D) は許す。
 */
const FORBIDDEN_DISPLAY_NAME_PATTERN =
  /(?!\u200C|\u200D)\p{Cf}|[\p{Cc}\u034F\u115F\u1160\u2028\u2029\u2800\u3164\uFFA0\uFFFC]/u;

/** 空白と結合用の文字を除く、見える文字の判定。表示名には、見える文字が 1 文字以上必要である。 */
const VISIBLE_CHARACTER_PATTERN = /[^\s\u200C\u200D\uFE00-\uFE0F]/u;

/**
 * 表示名を正規化する。連続する空白を 1 つにまとめ、前後の空白を除く。
 *
 * @param value - 入力された表示名。
 * @returns 正規化後の表示名。
 */
export function normalizeDisplayName(value: string): string {
  return value.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/**
 * 表示名の `Zod` スキーマ。正規化した後で、1 文字以上かつ上限以内、制御文字なしを検証する。
 */
export const displayNameSchema = z
  .string()
  .transform(normalizeDisplayName)
  .pipe(
    z
      .string()
      .min(1, '表示名を入力してください。')
      .refine(
        (value) => [...value].length <= MAX_DISPLAY_NAME_LENGTH,
        `表示名は${MAX_DISPLAY_NAME_LENGTH}文字以内で入力してください。`,
      )
      .refine(
        (value) => VISIBLE_CHARACTER_PATTERN.test(value),
        '表示名に、見える文字を含めてください。',
      )
      .refine(
        (value) => !FORBIDDEN_DISPLAY_NAME_PATTERN.test(value),
        '表示名に使えない文字が含まれています。',
      ),
  );

/**
 * 表示名の更新要求 (`PUT /api/user/profile`) の `Zod` スキーマ。
 * `displayName` が `null` の場合は、表示名を未設定に戻す。
 */
export const updateUserProfileRequestSchema = z.object({
  /** 設定する表示名。`null` は未設定に戻す。 */
  displayName: displayNameSchema.nullable(),
});

/**
 * 表示名の更新要求の入力型。
 *
 * @interface
 */
export type UpdateUserProfileRequest = z.input<
  typeof updateUserProfileRequestSchema
>;

/** プロフィールの取得と更新のレスポンス。 */
export interface UserProfileResponse {
  /** 設定済みの表示名。未設定は `null`。 */
  displayName: string | null;
}
