/**
 * 文書のタグの一括取得。
 *
 * @module
 */

/**
 * 複数の文書のタグを、1 回の問い合わせでまとめて引く。
 *
 * 各文書のタグは、タグの昇順に並ぶ。タグを持たない文書は、戻り値の `Map` に含まれない。
 *
 * @param db - D1 のデータベース。
 * @param documentIds - タグを引く文書の ID。空の場合は、問い合わせずに空の `Map` を返す。
 * @returns 文書の ID から、タグの配列への `Map`。
 */
export async function fetchTagsByDocument(
  db: D1Database,
  documentIds: readonly string[],
): Promise<Map<string, string[]>> {
  const tagsByDocument = new Map<string, string[]>();
  if (documentIds.length === 0) {
    return tagsByDocument;
  }
  const tagResult = await db
    .prepare(
      `SELECT document_id, tag FROM document_tags
        WHERE document_id IN (SELECT value FROM json_each(?))
        ORDER BY tag`,
    )
    .bind(JSON.stringify(documentIds))
    .all<{ document_id: string; tag: string }>();
  for (const tagRow of tagResult.results ?? []) {
    const tags = tagsByDocument.get(tagRow.document_id) ?? [];
    tags.push(tagRow.tag);
    tagsByDocument.set(tagRow.document_id, tags);
  }
  return tagsByDocument;
}
