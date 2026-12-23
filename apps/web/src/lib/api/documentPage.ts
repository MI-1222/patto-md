/**
 * 文書のページ (`/p/[id]`、`/p/[id]/edit`、`/p/[id]/collab`) とフォルダのページ (`/f/[slug]`) で、
 * SSR の際に使う、取得の失敗の扱い。
 *
 * @module
 */
import { ApiError } from './client';

/**
 * 取得に失敗した場合に、文書のページが返すステータスコード。
 *
 * 本文の無い `Response` でこの値を返すと、Astro は `404.astro` または `500.astro` を同じステータスで描画する。
 * ただし `astro dev` の開発サーバーが描画し直すのは 404 だけで、500 は本文の無い応答になる。
 */
export type DocumentFetchErrorStatus = 404 | 500;

/**
 * `fetchDocument` が投げた例外から、文書のページが返すステータスコードを決める。
 *
 * API が 404 を返した場合 (存在しない、期限切れ、削除済み) だけを 404 とする。
 * API の 5xx (データベースの失敗、本文の欠落など)、接続の失敗 (`status` が 0)、
 * そのほかの例外は、文書の有無が分からないため 500 とする。
 *
 * @param error - `fetchDocument` が投げた例外。
 * @returns ページが返すステータスコード。
 */
export function resolveDocumentFetchErrorStatus(
  error: unknown,
): DocumentFetchErrorStatus {
  if (error instanceof ApiError && error.status === 404) {
    return 404;
  }
  return 500;
}
