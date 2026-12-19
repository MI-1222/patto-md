/** 運用者がデプロイ時に設定する、サイト全体の動作の公開用スキーマおよび型定義。 */
import { z } from 'zod';

/** 匿名 (未ログイン) の要求で、文書の作成を拒否するときの文言。 */
export const ANONYMOUS_UPLOAD_DISABLED_MESSAGE =
  'このサイトでは、ログインしていない利用者は文書を公開できません。ログインしてください。';

/** サイト設定取得 (`GET /api/config`) レスポンスの `Zod` スキーマ。 */
export const siteConfigResponseSchema = z.object({
  /** ログインしていない利用者が、文書を新しく公開できるか。 */
  allowAnonymousUpload: z.boolean(),
});

/** サイト設定取得レスポンス型。 */
export type SiteConfigResponse = z.infer<typeof siteConfigResponseSchema>;
