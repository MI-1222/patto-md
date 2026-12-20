/**
 * テスト用の D1 の代用品 (`helpers/sqlite-d1.ts`) の、遅延とフックの検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  createSqliteD1,
  type SqliteD1QueryMethod,
} from './helpers/sqlite-d1.ts';

/** 文書を 1 件登録する文。 */
const INSERT_DOCUMENT = `INSERT INTO documents (id, title, content_r2_key) VALUES (?, ?, ?)`;

describe('createSqliteD1 のフック', () => {
  test('onQuery が、実行した文と経路を順に受け取ることに成功。', async () => {
    const calls: Array<[string, SqliteD1QueryMethod]> = [];
    const { db } = createSqliteD1({
      onQuery: (query, _params, method) => calls.push([query, method]),
    });

    await db.prepare(INSERT_DOCUMENT).bind('a', 'a', 'k').run();
    await db.prepare('SELECT id FROM documents WHERE id = ?').bind('a').first();
    await db.prepare('SELECT id FROM documents').all();

    assert.deepEqual(
      calls.map(([, method]) => method),
      ['run', 'first', 'all'],
    );
    assert.equal(calls[0]?.[0], INSERT_DOCUMENT);
  });

  test('onQuery が例外を投げると、その文は実行されずに失敗することに成功。', async () => {
    const { db, sqlite } = createSqliteD1({
      onQuery: () => {
        throw new Error('注入した失敗。');
      },
    });

    await assert.rejects(
      db.prepare(INSERT_DOCUMENT).bind('a', 'a', 'k').run(),
      /注入した失敗。/,
    );
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS total FROM documents').get()?.total,
      0,
    );
  });

  test('hooks の差し替えが、作成後の実行に反映されることに成功。', async () => {
    const { db, hooks } = createSqliteD1();
    const queries: string[] = [];
    hooks.onQuery = (query) => queries.push(query);

    await db.prepare('SELECT 1 AS one').all();

    assert.deepEqual(queries, ['SELECT 1 AS one']);
  });

  test('batch の文を onQuery が run として受け取り、前後のフックが呼ばれることに成功。', async () => {
    const order: string[] = [];
    const { db } = createSqliteD1({
      onQuery: (_query, _params, method) => order.push(`query:${method}`),
      beforeBatch: () => order.push('before'),
      afterBatch: () => order.push('after'),
    });

    await db.batch([
      db.prepare(INSERT_DOCUMENT).bind('a', 'a', 'k'),
      db.prepare(INSERT_DOCUMENT).bind('b', 'b', 'k'),
    ]);

    assert.deepEqual(order, ['before', 'query:run', 'query:run', 'after']);
  });

  test('afterBatch の例外で、確定した書き込みが巻き戻されないことに成功。', async () => {
    const { db, sqlite } = createSqliteD1({
      afterBatch: () => {
        throw new Error('確定後の失敗。');
      },
    });

    await assert.rejects(
      db.batch([db.prepare(INSERT_DOCUMENT).bind('a', 'a', 'k')]),
      /確定後の失敗。/,
    );
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS total FROM documents').get()?.total,
      1,
    );
  });

  test('batch の途中の失敗で、全体が巻き戻されることに成功。', async () => {
    const { db, sqlite } = createSqliteD1();

    await assert.rejects(
      db.batch([
        db.prepare(INSERT_DOCUMENT).bind('a', 'a', 'k'),
        db.prepare(INSERT_DOCUMENT).bind('a', 'a', 'k'),
      ]),
    );
    assert.equal(
      sqlite.prepare('SELECT COUNT(*) AS total FROM documents').get()?.total,
      0,
    );
  });
});

describe('createSqliteD1 の遅延', () => {
  test('latencyMs を指定すると、問い合わせが指定した時間だけ遅れることに成功。', async () => {
    const { db } = createSqliteD1({ latencyMs: 30 });

    const startedAt = performance.now();
    await db.prepare('SELECT 1 AS one').first();

    assert.ok(performance.now() - startedAt >= 25);
  });
});
