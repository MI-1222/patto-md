/**
 * 範囲の文書に付くタグの件数を、D1 で数える。
 *
 * @module
 */

import type { DocumentScope } from './document-scope.ts';

/** タグと、そのタグを持つ文書の件数。 */
export interface TagCount {
  tag: string;
  count: number;
}

/** タグの件数を数える入力。 */
export interface CountTagsOptions {
  /** 数える文書の範囲。表の別名は `d`。 */
  scope: DocumentScope;
  /**
   * 範囲の文書のうち、新しい順に先頭から数える件数。`null` なら範囲の文書の全体を数える。
   * 並びは `created_at` の降順、同時刻は ID の昇順で、公開一覧と同じである。
   */
  recentLimit: number | null;
  /** パスコード保護の文書を数えないか。一覧がタグを伏せる文書は、件数にも含めない。 */
  excludeProtected: boolean;
  /** 前方一致で絞るタグの先頭の文字列 (正規化済み)。指定しなければ絞らない。 */
  prefix: string | undefined;
  /** 返すタグの最大件数。 */
  limit: number;
}

/**
 * 範囲の文書に付くタグを、件数の多い順 (同数ならタグの順) に数える。
 *
 * 前方一致は、`LIKE` の記号 (`%`、`_`) の意味を持たせないよう、先頭の文字数で切り出して比べる。
 * 同じ文書に同じタグは 1 度しか付かないため、行の数が文書の件数になる。
 *
 * @param db - D1 のデータベース。
 * @param options - 範囲と絞り込み。
 * @returns タグと件数の一覧。
 */
export async function countTags(
  db: D1Database,
  options: CountTagsOptions,
): Promise<TagCount[]> {
  const { scope, recentLimit, excludeProtected, prefix, limit } = options;
  const params: unknown[] = [...scope.params];

  let documentWhere = scope.where;
  if (excludeProtected) {
    documentWhere += " AND d.visibility != 'protected'";
  }
  let documentQuery = `SELECT d.id FROM documents d WHERE ${documentWhere}`;
  if (recentLimit !== null) {
    documentQuery += ' ORDER BY d.created_at DESC, d.id LIMIT ?';
    params.push(recentLimit);
  }

  let prefixCondition = '';
  if (prefix) {
    prefixCondition = ' AND substr(t.tag, 1, ?) = ?';
    params.push([...prefix].length, prefix);
  }
  params.push(limit);

  const result = await db
    .prepare(
      `SELECT t.tag AS tag, COUNT(*) AS count
       FROM document_tags t
       WHERE t.document_id IN (${documentQuery})${prefixCondition}
       GROUP BY t.tag
       ORDER BY count DESC, t.tag
       LIMIT ?`,
    )
    .bind(...params)
    .all<{ tag: string; count: number }>();
  return (result.results ?? []).map((row) => ({
    tag: row.tag,
    count: Number(row.count),
  }));
}
