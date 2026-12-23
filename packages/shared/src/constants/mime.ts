/**
 * アップロードを許可する MIME タイプ。
 *
 * @module
 */

/** 許可する画像MIMEタイプのリスト。 */
export const ALLOWED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
] as const;

/**
 * 許可する画像MIMEタイプの型。
 *
 * @useDeclaredType
 */
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

/** 許可するテキストMIMEタイプのリスト。 */
export const ALLOWED_TEXT_MIME_TYPES = ['text/markdown', 'text/plain'] as const;

/**
 * 許可するテキストMIMEタイプの型。
 *
 * @useDeclaredType
 */
export type AllowedTextMimeType = (typeof ALLOWED_TEXT_MIME_TYPES)[number];

/** アップロードを許可する全MIMEタイプのリスト。 */
export const ALLOWED_MIME_TYPES = [
  ...ALLOWED_IMAGE_MIME_TYPES,
  ...ALLOWED_TEXT_MIME_TYPES,
] as const;

/**
 * アップロードを許可するMIMEタイプの型。
 *
 * @useDeclaredType
 */
export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];
