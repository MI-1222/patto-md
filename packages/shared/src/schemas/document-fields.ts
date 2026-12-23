/**
 * 文書のタイトルと Slug の項目のスキーマを組み立てる部品。
 *
 * REST API と MCP は同じ制約を使うが、エラーの文言の文体が異なるため、文言は呼び出し側が渡す。
 * `index.ts` からは公開しない。
 *
 * @module
 */

import { z } from 'zod';
import {
  MAX_TITLE_LENGTH,
  MIN_TITLE_LENGTH,
  SLUG_PATTERN,
} from '../constants/document.ts';

/** タイトルの検証で拒否された理由ごとの文言。 */
export interface DocumentTitleMessages {
  /** 空のタイトルを拒否するときの文言。 */
  required: string;

  /** 長すぎるタイトルを拒否するときの文言。 */
  tooLong: string;
}

/**
 * 文書のタイトルのスキーマを返す。
 *
 * @param messages - 拒否の理由ごとの文言。
 * @param options - `trim` が `true` の場合は、前後の空白を除いてから長さを検査する。
 * @returns 文字数を `MIN_TITLE_LENGTH` 以上 `MAX_TITLE_LENGTH` 以下に制限する文字列のスキーマ。
 */
export function documentTitleSchema(
  messages: DocumentTitleMessages,
  options: { trim?: boolean } = {},
) {
  const base = options.trim ? z.string().trim() : z.string();
  return base
    .min(MIN_TITLE_LENGTH, messages.required)
    .max(MAX_TITLE_LENGTH, messages.tooLong);
}

/**
 * 文書の Slug (公開用の ID) のスキーマを返す。
 *
 * @param message - 形式が合わないときの文言。
 * @returns `SLUG_PATTERN` に一致する文字列のスキーマ。
 */
export function documentSlugSchema(message: string) {
  return z.string().regex(SLUG_PATTERN, message);
}
