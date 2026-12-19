/**
 * 同時編集の接続の、無操作と継続時間の上限の判定 (`findExpiredConnections`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  COLLAB_CLOSE_IDLE,
  COLLAB_CLOSE_SESSION_LIMIT,
  COLLAB_IDLE_LIMIT_MS,
  COLLAB_SESSION_LIMIT_MS,
} from '@patto-md/shared';
import {
  EXPIRY_CLOSE,
  findExpiredConnections,
  type ConnectionActivity,
} from '../src/collab/limits.ts';

const NOW = 1_000_000_000_000;

/** 接続の記録を作る。時刻は、現在からの経過 (ミリ秒) で指定する。 */
function activity(
  id: string,
  options: {
    readOnly?: boolean;
    connectedAgo?: number;
    activeAgo?: number;
  } = {},
): ConnectionActivity {
  const connectedAgo = options.connectedAgo ?? 0;
  return {
    id,
    readOnly: options.readOnly ?? false,
    connectedAt: NOW - connectedAgo,
    lastActivityAt: NOW - (options.activeAgo ?? connectedAgo),
  };
}

describe('接続の無操作と継続時間の上限', () => {
  test('どの上限にも達していなければ、閉じない。', () => {
    const expired = findExpiredConnections(
      [
        activity('a', { activeAgo: COLLAB_IDLE_LIMIT_MS - 1 }),
        activity('v', { readOnly: true }),
      ],
      NOW,
    );

    assert.equal(expired.size, 0);
  });

  test('編集できる接続は、自分の最後の操作から無操作の上限が過ぎたら閉じる。', () => {
    const expired = findExpiredConnections(
      [
        activity('idle', {
          connectedAgo: COLLAB_IDLE_LIMIT_MS * 2,
          activeAgo: COLLAB_IDLE_LIMIT_MS,
        }),
        activity('busy', {
          connectedAgo: COLLAB_IDLE_LIMIT_MS * 2,
          activeAgo: 1000,
        }),
      ],
      NOW,
    );

    assert.deepEqual([...expired], [['idle', 'idle']]);
  });

  test('読み取り専用の接続は、他の接続が操作している間は、閉じない。', () => {
    const expired = findExpiredConnections(
      [
        activity('v', {
          readOnly: true,
          connectedAgo: COLLAB_IDLE_LIMIT_MS * 3,
        }),
        activity('editor', {
          connectedAgo: COLLAB_IDLE_LIMIT_MS * 3,
          activeAgo: 1000,
        }),
      ],
      NOW,
    );

    assert.equal(expired.size, 0);
  });

  test('部屋のだれも操作しない状態が続けば、読み取り専用の接続も閉じる。', () => {
    const old = COLLAB_IDLE_LIMIT_MS + 1;
    const expired = findExpiredConnections(
      [
        activity('v', { readOnly: true, connectedAgo: old }),
        activity('editor', { connectedAgo: old, activeAgo: old }),
      ],
      NOW,
    );

    assert.deepEqual([...expired].sort(), [
      ['editor', 'idle'],
      ['v', 'idle'],
    ]);
  });

  test('入ったばかりの読み取り専用の接続は、古い部屋でも、閉じない。', () => {
    const old = COLLAB_IDLE_LIMIT_MS * 2;
    const expired = findExpiredConnections(
      [
        activity('v', { readOnly: true, connectedAgo: 1000 }),
        activity('editor', { connectedAgo: old, activeAgo: old }),
      ],
      NOW,
    );

    assert.deepEqual([...expired], [['editor', 'idle']]);
  });

  test('継続時間の上限を超えた接続は、操作していても閉じ、理由を継続時間とする。', () => {
    const expired = findExpiredConnections(
      [
        activity('long', {
          connectedAgo: COLLAB_SESSION_LIMIT_MS,
          activeAgo: 0,
        }),
        activity('short', {
          connectedAgo: COLLAB_SESSION_LIMIT_MS - 1,
          activeAgo: 0,
        }),
      ],
      NOW,
    );

    assert.deepEqual([...expired], [['long', 'session-limit']]);
  });

  test('理由ごとの Close Code は、共有の定数と一致する。', () => {
    assert.equal(EXPIRY_CLOSE.idle.code, COLLAB_CLOSE_IDLE);
    assert.equal(
      EXPIRY_CLOSE['session-limit'].code,
      COLLAB_CLOSE_SESSION_LIMIT,
    );
  });
});

describe('接続の上限の判定の補足', () => {
  test('継続時間の上限で閉じる接続の操作は、読み取り専用の接続の無操作の判定に使わない。', () => {
    const old = COLLAB_IDLE_LIMIT_MS + 1;
    const expired = findExpiredConnections(
      [
        activity('v', { readOnly: true, connectedAgo: old }),
        activity('long', {
          connectedAgo: COLLAB_SESSION_LIMIT_MS,
          activeAgo: 1000,
        }),
      ],
      NOW,
    );

    assert.deepEqual([...expired].sort(), [
      ['long', 'session-limit'],
      ['v', 'idle'],
    ]);
  });
});

describe('閲覧だけの接続の基準時刻', () => {
  test('新しく入った閲覧だけの接続は、古くからある閲覧だけの接続を延命しない。', () => {
    const old = COLLAB_IDLE_LIMIT_MS + 1;
    const expired = findExpiredConnections(
      [
        activity('old', { readOnly: true, connectedAgo: old }),
        activity('new', { readOnly: true, connectedAgo: 1000 }),
      ],
      NOW,
    );

    assert.deepEqual([...expired], [['old', 'idle']]);
  });
});
