/**
 * 割り込みと失敗を注入する D1 のラッパー (`helpers/racing-db.ts`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { createRacingDb, type RacingDbHooks } from './helpers/racing-db.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 文書を 1 件登録する文。 */
const INSERT_DOCUMENT = `INSERT INTO documents (id, title, content_r2_key) VALUES (?, ?, ?)`;

/** 包んだ D1 と、元の SQLite と、フックを返す。 */
function createFixture() {
  const { db, sqlite } = createSqliteD1();
  const hooks: RacingDbHooks = {};
  return { racing: createRacingDb(db, hooks), sqlite, hooks };
}

/** 文書の件数を数える。 */
function countDocuments(sqlite: ReturnType<typeof createSqliteD1>['sqlite']) {
  return sqlite.prepare('SELECT COUNT(*) AS total FROM documents').get()?.total;
}

describe('createRacingDb の batch', () => {
  test('beforeBatch が、次の batch の直前に 1 度だけ呼ばれることに成功。', async () => {
    const { racing, hooks } = createFixture();
    let calls = 0;
    hooks.beforeBatch = () => {
      calls++;
    };

    await racing.batch([racing.prepare(INSERT_DOCUMENT).bind('a', 'a', 'k')]);
    await racing.batch([racing.prepare(INSERT_DOCUMENT).bind('b', 'b', 'k')]);

    assert.equal(calls, 1);
  });

  test('failBatch が、何も書き込まずに batch を失敗させることに成功。', async () => {
    const { racing, sqlite, hooks } = createFixture();
    hooks.failBatch = true;

    await assert.rejects(
      racing.batch([racing.prepare(INSERT_DOCUMENT).bind('a', 'a', 'k')]),
      /batch の失敗/,
    );
    assert.equal(countDocuments(sqlite), 0);
  });

  test('failAfterBatch が、確定した後に失敗を返すことに成功。', async () => {
    const { racing, sqlite, hooks } = createFixture();
    hooks.failAfterBatch = true;

    await assert.rejects(
      racing.batch([racing.prepare(INSERT_DOCUMENT).bind('a', 'a', 'k')]),
      /確定後の切断/,
    );
    assert.equal(countDocuments(sqlite), 1);
  });
});

describe('createRacingDb の prepare', () => {
  test('onPrepare が、文の SQL を受け取ることに成功。', () => {
    const { racing, hooks } = createFixture();
    const queries: string[] = [];
    hooks.onPrepare = (query) => queries.push(query);

    racing.prepare('SELECT 1 AS one');

    assert.deepEqual(queries, ['SELECT 1 AS one']);
  });

  test('failPrepare が、該当する文の準備だけを失敗させることに成功。', () => {
    const { racing, hooks } = createFixture();
    hooks.failPrepare = (query) => query.includes('documents');

    assert.throws(
      () => racing.prepare('SELECT * FROM documents'),
      /準備に失敗/,
    );
    assert.doesNotThrow(() => racing.prepare('SELECT 1 AS one'));
  });
});
