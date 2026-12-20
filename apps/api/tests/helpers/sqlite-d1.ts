/**
 * テスト用の D1 の代用品。
 *
 * 全マイグレーションを名前順に適用した `node:sqlite` のメモリ上のデータベースを、
 * D1 の `prepare`、`bind`、`first`、`all`、`run`、`batch` だけを持つ形で包む。
 * `batch` は 1 つのトランザクションで文を順に実行し、1 つでも失敗すると全体を巻き戻す。
 *
 * 同時の要求の競合を再現するための遅延 (`latencyMs`) と、実行の前後に割り込むフック (`hooks`) を持つ。
 */

import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

/** 文を実行する経路。 */
export type SqliteD1QueryMethod = 'first' | 'all' | 'run';

/** 実行の前後に割り込むフック。テストの途中で差し替えられる。 */
export interface SqliteD1Hooks {
  /**
   * 文を実行する直前に呼ぶ。実行した文の記録と、失敗の注入に使う。
   * 例外を投げると、その文は実行されずに失敗する。
   * `batch` に含まれる文は、`run` として呼ぶ。
   */
  onQuery?: (
    query: string,
    params: readonly SQLInputValue[],
    method: SqliteD1QueryMethod,
  ) => void;

  /** `batch` のトランザクションを開始する前に呼ぶ。操作の途中への割り込みと、失敗の注入に使う。 */
  beforeBatch?: () => void;

  /**
   * `batch` が確定した直後に呼ぶ。
   * 例外を投げると、確定したのに失敗を返す状況を作れる。
   */
  afterBatch?: () => void;
}

/** `createSqliteD1` に渡す設定。 */
export interface SqliteD1Options extends SqliteD1Hooks {
  /**
   * 各問い合わせ (`first`、`all`、`run`、`batch`) の前に待つミリ秒数。
   * D1 の通信を模し、同時の要求が重なるようにする。即座に実行すると、確認と書き込みを分けた実装を検出できない。
   */
  latencyMs?: number;
}

/** `createSqliteD1` が返す、D1 の代用品と元のデータベース。 */
export interface SqliteD1 {
  /** D1 の形で包んだデータベース。 */
  db: D1Database;
  /** 元の SQLite。テストの準備と確認に直接使う。 */
  sqlite: DatabaseSync;
  /** 実行の前後に割り込むフック。初期値は、渡した設定のフック。 */
  hooks: SqliteD1Hooks;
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
 * @param options - 遅延と、フックの初期値。
 * @returns D1 の代用品と、元の SQLite と、フック。
 */
export function createSqliteD1(options: SqliteD1Options = {}): SqliteD1 {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../../migrations/', import.meta.url);
  for (const name of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(name, migrations), 'utf8'));
  }

  const hooks: SqliteD1Hooks = {
    onQuery: options.onQuery,
    beforeBatch: options.beforeBatch,
    afterBatch: options.afterBatch,
  };
  const wait = async (): Promise<void> => {
    if (options.latencyMs) {
      await new Promise((resolve) => setTimeout(resolve, options.latencyMs));
    }
  };

  const createStatement = (query: string) => {
    let params: SQLInputValue[] = [];
    const runSync = (method: SqliteD1QueryMethod = 'run'): StatementResult => {
      hooks.onQuery?.(query, params, method);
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
      runSync: () => runSync('run'),
      async first() {
        await wait();
        hooks.onQuery?.(query, params, 'first');
        return sqlite.prepare(query).get(...params) ?? null;
      },
      async all() {
        await wait();
        return runSync('all');
      },
      async run() {
        await wait();
        return runSync('run');
      },
    };
  };

  const db = {
    prepare: createStatement,
    async batch(statements: Array<{ runSync: () => StatementResult }>) {
      await wait();
      hooks.beforeBatch?.();
      sqlite.exec('BEGIN');
      let results: StatementResult[];
      try {
        results = statements.map((statement) => statement.runSync());
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
      hooks.afterBatch?.();
      return results;
    },
  } as unknown as D1Database;

  return { db, sqlite, hooks };
}
