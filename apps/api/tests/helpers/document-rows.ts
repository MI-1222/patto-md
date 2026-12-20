/**
 * テスト用の文書の行の挿入。
 *
 * テストの準備では、`documents` テーブルへ、必要な列だけを指定して行を挿入する。
 * 指定しない列は、テーブルの既定値になる。
 */

import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

/** 挿入する文書の行。キーは列の名前 (スネークケース) で、`id`、`title`、`content_r2_key` は必須。 */
export interface DocumentRowInput {
  /** 文書の ID。 */
  id: string;
  /** タイトル。 */
  title: string;
  /** 本文の R2 キー。 */
  content_r2_key: string;
  /** その他の列。指定した列だけを挿入する。 */
  [column: string]: SQLInputValue;
}

/**
 * 文書の行を 1 件挿入する。
 *
 * @param sqlite - 対象のデータベース。
 * @param row - 挿入する行。キーは列の名前で、値は `NULL` を含めて、そのまま挿入する。
 */
export function insertDocumentRow(
  sqlite: DatabaseSync,
  row: DocumentRowInput,
): void {
  const columns = Object.keys(row);
  sqlite
    .prepare(
      `INSERT INTO documents (${columns.join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})`,
    )
    .run(...columns.map((column) => row[column]));
}
