/**
 * タグの絞り込みの式 (構文木) から、文書の絞り込みの SQL の条件を作る。
 *
 * @module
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

/** 駆動タグと、それを除いた残りの式。 */
export interface TagFilterDriverSplit {
  /** 先に引くタグ。文書は、このタグの索引から作成日時の新しい順に読む。 */
  driver: string;
  /** 駆動タグを除いた式。駆動タグだけの式なら `null`。 */
  rest: TagFilterNode | null;
}

/**
 * 式から、先に引く 1 つのタグ (駆動タグ) を切り出す。
 *
 * 文書が必ず持つタグでなければ、そのタグの索引は駆動に使えない。
 * そのため、式の全体が 1 つのタグである場合と、式が AND で、その直下にタグがある場合に限る。
 * 直下のタグが複数あるときは、先頭のタグを選ぶ。選び方は、タグが付いた文書の件数を見ない。
 * 先頭のタグが多くの文書に付いていると、残りの式で飛ばす行が増えて読む行数も増える。
 *
 * @param filter - タグの絞り込みの構文木。
 * @returns 駆動タグと残りの式。切り出せない式 (OR、除外だけの式など) は `null`。
 */
export function splitTagFilterDriver(
  filter: TagFilterNode,
): TagFilterDriverSplit | null {
  if (filter.kind === 'tag') {
    return { driver: filter.tag, rest: null };
  }
  if (filter.kind !== 'and') {
    return null;
  }
  const index = filter.operands.findIndex((operand) => operand.kind === 'tag');
  const driverNode = filter.operands[index];
  if (index < 0 || driverNode?.kind !== 'tag') {
    return null;
  }
  const others = filter.operands.filter((_operand, i) => i !== index);
  let rest: TagFilterNode | null = null;
  if (others.length === 1) {
    rest = others[0] ?? null;
  } else if (others.length > 1) {
    rest = { kind: 'and', operands: others };
  }
  return { driver: driverNode.tag, rest };
}
