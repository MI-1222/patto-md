/**
 * 同時編集の部屋の SQLite の保存先 (`createSqlRoomStore`) の検査。
 */

import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe } from 'node:test';
import {
  STATE_CHUNK_BYTES,
  createSqlRoomStore,
  type SqlLike,
} from '../src/collab/sql-store.ts';

/** `node:sqlite` を、Durable Objects の `SqlStorage` の形で包む。 */
function createSql() {
  const database = new DatabaseSync(':memory:');
  const sql: SqlLike = {
    exec(query, ...rawBindings) {
      // `SqlStorage` は `ArrayBuffer` を受け取る。`node:sqlite` は型付き配列を受け取るため、変換する。
      const bindings = rawBindings.map((value) =>
        value instanceof ArrayBuffer ? new Uint8Array(value) : value,
      );
      const statement = database.prepare(query);
      const isRead = /^\s*SELECT/i.test(query);
      const rows = isRead
        ? (statement.all(...(bindings as SQLInputValue[])) as Array<
            Record<string, unknown>
          >)
        : (statement.run(...(bindings as SQLInputValue[])), []);
      return { toArray: () => rows };
    },
  };
  return {
    database,
    options: {
      sql,
      transaction: <T>(callback: () => T): T => {
        database.exec('BEGIN');
        try {
          const result = callback();
          database.exec('COMMIT');
          return result;
        } catch (error) {
          database.exec('ROLLBACK');
          throw error;
        }
      },
    },
  };
}

/** 何も保存していない部屋の、読み出しの結果。 */
const EMPTY = {
  state: null,
  seeded: false,
  baseContentKey: null,
  documentId: null,
  uncommitted: false,
  pendingMeta: null,
  lastRevisionAt: null,
  saveRequested: false,
};

describe('部屋の SQLite の保存先', () => {
  test('何も保存していない状態は、空の状態を返す。', () => {
    const store = createSqlRoomStore(createSql().options);

    assert.deepEqual(store.load(), EMPTY);
  });

  test('保存した状態を、そのまま読み出す。', () => {
    const store = createSqlRoomStore(createSql().options);

    store.save({
      state: new Uint8Array([1, 2, 3, 4]),
      seeded: true,
      baseContentKey: '2026-12-17T00:00:00.000Z',
    });
    const loaded = store.load();

    assert.deepEqual([...loaded.state!], [1, 2, 3, 4]);
    assert.equal(loaded.seeded, true);
    assert.equal(loaded.baseContentKey, '2026-12-17T00:00:00.000Z');
  });

  test('1 MiB を超える状態は、複数の行に分けて保存し、つないで読み出す。', () => {
    const { options, database } = createSql();
    const store = createSqlRoomStore(options);
    const state = new Uint8Array(STATE_CHUNK_BYTES * 2 + 10).map(
      (_, index) => index % 251,
    );

    store.save({ state, seeded: true, baseContentKey: null });
    const rows = database
      .prepare('SELECT COUNT(*) AS n FROM room_state')
      .get() as {
      n: number;
    };

    assert.equal(rows.n, 3);
    assert.deepEqual(store.load().state, state);
  });

  test('上書きすると、前の状態の行を残さない。基準の版が `null` なら、記録も消える。', () => {
    const { options, database } = createSql();
    const store = createSqlRoomStore(options);
    store.save({
      state: new Uint8Array(STATE_CHUNK_BYTES + 1),
      seeded: true,
      baseContentKey: 'v1',
    });

    store.save({
      state: new Uint8Array([9]),
      seeded: true,
      baseContentKey: null,
    });
    const rows = database
      .prepare('SELECT COUNT(*) AS n FROM room_state')
      .get() as {
      n: number;
    };

    assert.equal(rows.n, 1);
    assert.deepEqual([...store.load().state!], [9]);
    assert.equal(store.load().baseContentKey, null);
  });

  test('状態が `null` の保存でも、投入済みの印は残る。', () => {
    const store = createSqlRoomStore(createSql().options);

    store.save({ state: null, seeded: true, baseContentKey: 'v1' });

    assert.deepEqual(store.load(), {
      ...EMPTY,
      seeded: true,
      baseContentKey: 'v1',
    });
  });

  test('消去すると、空の状態に戻る。', () => {
    const store = createSqlRoomStore(createSql().options);
    store.save({
      state: new Uint8Array([1]),
      seeded: true,
      baseContentKey: 'v1',
    });

    store.clear();

    assert.deepEqual(store.load(), EMPTY);
  });

  test('確定に関わる状態 (文書、未確定の印、題名と概要、リビジョンの日時) を、そのまま読み出す。', () => {
    const store = createSqlRoomStore(createSql().options);

    store.save({
      state: new Uint8Array([1]),
      seeded: true,
      baseContentKey: 'v1',
      documentId: 'doc1',
      uncommitted: true,
      pendingMeta: { title: '題名', description: null },
      lastRevisionAt: '2026-12-19T00:00:00.000Z',
      saveRequested: true,
    });
    const loaded = store.load();

    assert.equal(loaded.documentId, 'doc1');
    assert.equal(loaded.uncommitted, true);
    assert.deepEqual(loaded.pendingMeta, { title: '題名', description: null });
    assert.equal(loaded.lastRevisionAt, '2026-12-19T00:00:00.000Z');
    assert.equal(loaded.saveRequested, true);

    store.save({
      state: new Uint8Array([1]),
      seeded: true,
      baseContentKey: 'v1',
    });
    const cleared = store.load();
    assert.equal(cleared.uncommitted, false);
    assert.equal(cleared.pendingMeta, null);
    assert.equal(cleared.lastRevisionAt, null);
  });

  test('表が既にあっても、作り直さずに使える。', () => {
    const { options } = createSql();
    createSqlRoomStore(options).save({
      state: new Uint8Array([7]),
      seeded: true,
      baseContentKey: 'v1',
    });

    const reopened = createSqlRoomStore(options);

    assert.deepEqual([...reopened.load().state!], [7]);
  });

  test('保存の途中で失敗すると、前の状態が残る。', () => {
    const { options } = createSql();
    const store = createSqlRoomStore(options);
    store.save({
      state: new Uint8Array([1]),
      seeded: true,
      baseContentKey: 'v1',
    });
    const failing = createSqlRoomStore({
      ...options,
      sql: {
        exec(query, ...bindings) {
          if (query.startsWith('INSERT INTO room_meta')) {
            throw new Error('書き込みに失敗');
          }
          return options.sql.exec(query, ...bindings);
        },
      },
    });

    assert.throws(() =>
      failing.save({
        state: new Uint8Array([2]),
        seeded: true,
        baseContentKey: 'v2',
      }),
    );

    assert.deepEqual([...store.load().state!], [1]);
    assert.equal(store.load().baseContentKey, 'v1');
  });
});
