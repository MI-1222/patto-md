/**
 * 運用者がデプロイ時に設定する、サイト全体の動作の公開用スキーマおよび型定義。
 *
 * @module
 */
import { z } from 'zod';

/** 匿名 (未ログイン) の要求で、文書の作成を拒否するときの文言。 */
export const ANONYMOUS_UPLOAD_DISABLED_MESSAGE =
  'このサイトでは、ログインしていない利用者は文書を公開できません。ログインしてください。';

/** 編集を保護フォルダの中に限る設定で、保護フォルダの外の文書の操作を拒否するときの文言。 */
export const EDIT_OUTSIDE_PROTECTED_FOLDERS_MESSAGE =
  'このサイトでは、指定されたフォルダの中の文書だけを編集できます。';

/** 編集を保護フォルダの中に限る設定で、保護フォルダに指定された slug を使うフォルダの作成を拒否するときの文言。 */
export const PROTECTED_FOLDER_SLUG_RESERVED_MESSAGE =
  'この URL は、編集を許可するフォルダとして運用者が指定しているため、使えません。';

/** 編集を許可する保護フォルダの slug を指定できる最大の件数。 */
export const MAX_EDIT_PROTECTED_FOLDERS = 20;

/** サイト設定取得 (`GET /api/config`) レスポンスの `Zod` スキーマ。 */
export const siteConfigResponseSchema = z.object({
  /** ログインしていない利用者が、文書を新しく公開できるか。 */
  allowAnonymousUpload: z.boolean(),

  /**
   * 編集を許可する保護フォルダの slug。子孫のフォルダも含めて編集できる。
   * `null` は、編集をフォルダで制限していないことを示す。
   * 古い API の応答にはこの項目が無いため、省略時は `null` とする。
   */
  editProtectedFolders: z.array(z.string()).nullable().default(null),
});

/**
 * サイト設定取得レスポンス型。
 *
 * @interface
 */
export type SiteConfigResponse = z.infer<typeof siteConfigResponseSchema>;
