/**
 * 同時編集の部屋の、1 日あたりの稼働時間の記録 (`collab-usage`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { COLLAB_DAILY_ROOM_SECONDS_LIMIT } from '@patto-md/shared';
import {
  addCollabUsageSeconds,
  getCollabUsageSeconds,
  isCollabDailyLimitReached,
  toUsageDay,
} from '../src/collab/collab-usage.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

const NOON = new Date('2026-12-19T12:00:00.000Z');

describe('同時編集の稼働時間の記録', () => {
  test('記録が無い日の合計は 0。', async () => {
    const { db } = createSqliteD1();

    assert.equal(await getCollabUsageSeconds(db, NOON), 0);
  });

  test('加算するたびに、その日の合計を返し、記録は 1 日 1 行。', async () => {
    const { db, sqlite } = createSqliteD1();

    assert.equal(await addCollabUsageSeconds(db, 300, NOON), 300);
    assert.equal(await addCollabUsageSeconds(db, 120, NOON), 420);

    const rows = sqlite.prepare('SELECT * FROM collab_usage_daily').all();
    assert.equal(rows.length, 1);
  });

  test('UTC の日付が変わると、合計は新しい日から数え直す。', async () => {
    const { db } = createSqliteD1();
    await addCollabUsageSeconds(db, 500, new Date('2026-12-19T23:59:59.000Z'));

    const next = new Date('2026-12-20T00:00:00.000Z');

    assert.equal(await getCollabUsageSeconds(db, next), 0);
    assert.equal(await addCollabUsageSeconds(db, 60, next), 60);
  });

  test('0 秒以下の加算は、書き込まず、現在の合計を返す。', async () => {
    const { db, sqlite } = createSqliteD1();
    await addCollabUsageSeconds(db, 100, NOON);

    assert.equal(await addCollabUsageSeconds(db, 0, NOON), 100);
    assert.equal(await addCollabUsageSeconds(db, -5, NOON), 100);
    assert.equal(
      (
        sqlite
          .prepare('SELECT room_seconds AS s FROM collab_usage_daily')
          .get() as { s: number }
      ).s,
      100,
    );
  });

  test('小数の秒数は、切り捨てて加算する。', async () => {
    const { db } = createSqliteD1();

    assert.equal(await addCollabUsageSeconds(db, 10.9, NOON), 10);
  });

  test('日付は UTC の YYYY-MM-DD で表す。', () => {
    assert.equal(
      toUsageDay(new Date('2026-12-19T23:59:59.999Z')),
      '2026-12-19',
    );
  });

  test('上限に達したかは、合計が上限以上かで判定する。', () => {
    assert.equal(
      isCollabDailyLimitReached(COLLAB_DAILY_ROOM_SECONDS_LIMIT - 1),
      false,
    );
    assert.equal(
      isCollabDailyLimitReached(COLLAB_DAILY_ROOM_SECONDS_LIMIT),
      true,
    );
  });
});
