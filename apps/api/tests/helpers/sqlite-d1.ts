/**
 * テスト用の D1 の代用品。
 *
 * 全マイグレーションを名前順に適用した `node:sqlite` のメモリ上のデータベースを、
 * D1 の `prepare`、`bind`、`first`、`all`、`run`、`batch` だけを持つ形で包む。
 * `batch` は 1 つのトランザクションで文を順に実行し、1 つでも失敗すると全体を巻き戻す。
 */

import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/** `createSqliteD1` が返す、D1 の代用品と元のデータベース。 */
export interface SqliteD1 {
  /** D1 の形で包んだデータベース。 */
  db: D1Database;
  /** 元の SQLite。テストの準備と確認に直接使う。 */
  sqlite: DatabaseSync;
}

/** 文の実行結果。 */
interface StatementResult {
  results: unknown[];
  success: true;
  meta: { changes: number };
}

/**
 * 全マイグレーションを適用した SQLite を作り、D1 の形で包んで返す。
 *
 * @returns D1 の代用品と、元の SQLite。
 */
export function createSqliteD1(): SqliteD1 {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

  const createStatement = (query: string) => {
    let params: SQLInputValue[] = [];
    const runSync = (): StatementResult => {
      const statement = sqlite.prepare(query);
      if (/^\s*(SELECT|WITH)|\bRETURNING\b/i.test(query)) {
        const rows = statement.all(...params);
        return { results: rows, success: true, meta: { changes: 0 } };
      }
      const result = statement.run(...params);
      return {
        results: [],
        success: true,
        meta: { changes: Number(result.changes) },
      };
    };
    return {
      bind(...values: SQLInputValue[]) {
        params = values;
        return this;
      },
      runSync,
      async first() {
        return sqlite.prepare(query).get(...params) ?? null;
      },
      async all() {
        return runSync();
      },
      async run() {
        return runSync();
      },
    };
  };

  const db = {
    prepare: createStatement,
    async batch(statements: Array<{ runSync: () => StatementResult }>) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.runSync());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;

  return { db, sqlite };
}
