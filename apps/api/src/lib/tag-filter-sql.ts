/**
 * タグの絞り込みの式 (構文木) から、文書の絞り込みの SQL の条件を作る。
 */

import type { TagFilterNode } from '@patto-md/shared';

/** 絞り込みの SQL の条件と、束縛する値。 */
export interface TagFilterCondition {
  /** `WHERE` 句に `AND` でつなげられる条件。`document_tags` を引く副問い合わせを含む。 */
  sql: string;
  /** `sql` の `?` に、先頭から順に束縛するタグ。 */
  params: string[];
}

/**
 * 構文木を、SQL の条件にする。
 *
 * タグ 1 件は、`document_tags` に行があるかの `EXISTS` にし、AND、OR、除外は SQL の `AND`、`OR`、`NOT` にする。
 * タグは束縛変数で渡すため、式の内容が SQL の構文に混ざらない。束縛変数の数は、式のタグの数と同じである。
 *
 * @param filter - タグの絞り込みの構文木。
 * @param documentIdColumn - 文書の ID を指す列 (例: `d.id`)。呼び出し側が決めた固定の文字列を渡し、利用者の入力を渡さない。
 * @returns SQL の条件と、束縛する値。
 */
export function buildTagFilterCondition(
  filter: TagFilterNode,
  documentIdColumn: string,
): TagFilterCondition {
  const params: string[] = [];

  const build = (node: TagFilterNode): string => {
    switch (node.kind) {
      case 'tag':
        params.push(node.tag);
        return `EXISTS (SELECT 1 FROM document_tags t WHERE t.document_id = ${documentIdColumn} AND t.tag = ?)`;
      case 'not':
        return `NOT (${build(node.operand)})`;
      case 'and':
        return `(${node.operands.map(build).join(' AND ')})`;
      case 'or':
        return `(${node.operands.map(build).join(' OR ')})`;
    }
  };

  const sql = build(filter);
  return { sql, params };
}
