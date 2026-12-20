/**
 * 同時編集の Durable Object (`CollabRoom`) の、休止からの復帰と、文書への確定の検査。
 *
 * Workers の実行環境が無いため、保存の機能と接続を代用品に置き換え、復帰した後の経路 (メッセージ、alarm、
 * 接続の終了) を検査する。接続の受け付け (`fetch`) は、`WebSocketPair` が Node.js に無いため、対象に含めない。
 */

import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test, { describe, mock } from 'node:test';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  COLLAB_CLOSE_DAILY_LIMIT,
  COLLAB_CLOSE_IDLE,
  COLLAB_DAILY_ROOM_SECONDS_LIMIT,
  COLLAB_CLOSE_SESSION_LIMIT,
  COLLAB_IDLE_LIMIT_MS,
  COLLAB_SESSION_LIMIT_MS,
} from '@patto-md/shared';
import { CollabRoom } from '../src/collab/durable-object.ts';
import { COLLAB_REVOKE_PATH_PREFIX } from '../src/collab/protocol.ts';
import {
  CLOSE_CODE_ACCESS_CHANGED,
  CLOSE_CODE_DOCUMENT_CHANGED,
  CLOSE_CODE_DOCUMENT_GONE,
  type RoomConnection,
} from '../src/collab/room.ts';
import { createSqlRoomStore } from '../src/collab/sql-store.ts';
import {
  COLLAB_TEXT_NAME,
  MESSAGE_AWARENESS,
  MESSAGE_SAVE,
  MESSAGE_STATUS,
  MESSAGE_SYNC,
} from '../src/collab/sync.ts';
import { createSqliteD1 } from './helpers/sqlite-d1.ts';

/** 文書の更新の基準にする版。 */
const BASE = '2026-12-01T00:00:00.000Z';

/** 接続の代用品。 */
class FakeSocket {
  sent: Uint8Array[] = [];
  closed: Array<{ code: number; reason: string }> = [];
  private attachment: unknown;

  constructor(attachment: unknown) {
    this.attachment = attachment;
  }

  send(data: Uint8Array): void {
    this.sent.push(data);
  }

  close(code: number, reason: string): void {
    this.closed.push({ code, reason });
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }

  serializeAttachment(value: unknown): void {
    this.attachment = value;
  }

  /** 受け取った保存の状態の通知を返す。 */
  statuses(): Array<Record<string, unknown>> {
    return this.sent.flatMap((message) => {
      const decoder = decoding.createDecoder(message);
      if (decoding.readVarUint(decoder) !== MESSAGE_STATUS) return [];
      return [JSON.parse(decoding.readVarString(decoder))];
    });
  }
}

/** 休止から復帰した Durable Object と、文書の保存先を用意する。 */
async function createFixture(
  options: {
    text?: string;
    uncommitted?: boolean;
    meta?: { title?: string; description?: string | null };
    sockets?: number;
    readOnly?: boolean;
    /** 接続の添付を、一部だけ置き換える。 */
    attachment?: Record<string, unknown>;
  } = {},
) {
  (globalThis as Record<string, unknown>).WebSocketRequestResponsePair =
    class {};

  // 文書の保存先 (D1 と R2)。
  const { db, sqlite } = createSqliteD1();
  const objects = new Map<string, string>();
  const bucket = {
    put: async (key: string, value: unknown) => {
      objects.set(
        key,
        value instanceof Uint8Array
          ? new TextDecoder().decode(value)
          : String(value),
      );
    },
    get: async (key: string) => {
      const text = objects.get(key);
      return text === undefined
        ? null
        : {
            body: text,
            text: async () => text,
            httpMetadata: { contentType: 'text/markdown' },
            customMetadata: {},
          };
    },
    delete: async (key: string) => {
      objects.delete(key);
    },
  } as unknown as R2Bucket;
  const oldKey = 'exp-7d/uploads/old-id/content.md';
  objects.set(oldKey, '# 元の本文');
  sqlite
    .prepare(
      `INSERT INTO documents (id, title, description, content_r2_key, status,
        expires_at, created_at, updated_at, content_size, revisions_enabled)
       VALUES ('doc1', '元の題名', '元の概要', ?, 'published', ?, ?, ?, 100, 1)`,
    )
    .run(oldKey, new Date(Date.now() + 86_400_000).toISOString(), BASE, BASE);

  // Durable Object の保存先 (SQLite と alarm)。
  const storage = new DatabaseSync(':memory:');
  const sql = {
    exec(query: string, ...rawBindings: unknown[]) {
      const bindings = rawBindings.map((value) =>
        value instanceof ArrayBuffer ? new Uint8Array(value) : value,
      ) as SQLInputValue[];
      const statement = storage.prepare(query);
      const rows = /^\s*SELECT/i.test(query)
        ? (statement.all(...bindings) as Array<Record<string, unknown>>)
        : (statement.run(...bindings), []);
      return { toArray: () => rows };
    },
  };
  const transaction = <T>(callback: () => T): T => {
    storage.exec('BEGIN');
    try {
      const result = callback();
      storage.exec('COMMIT');
      return result;
    } catch (error) {
      storage.exec('ROLLBACK');
      throw error;
    }
  };
  const roomStore = createSqlRoomStore({ sql, transaction });

  // 休止の前に、部屋が保存した状態。
  const doc = new Y.Doc();
  doc.getText(COLLAB_TEXT_NAME).insert(0, options.text ?? '# 新しい本文');
  roomStore.save({
    state: Y.encodeStateAsUpdate(doc),
    seeded: true,
    baseContentKey: 'exp-7d/uploads/old-id/content.md',
    documentId: 'doc1',
    uncommitted: options.uncommitted ?? true,
    pendingMeta: options.meta ?? null,
    lastRevisionAt: null,
  });

  const sockets = Array.from(
    { length: options.sockets ?? 1 },
    (_, index) =>
      new FakeSocket({
        id: `socket-${index}`,
        readOnly: options.readOnly ?? false,
        connectedAt: Date.now(),
        lastActivityAt: Date.now(),
        ...options.attachment,
      }),
  );
  let alarmAt: number | null = null;
  const pending: Promise<unknown>[] = [];
  const ctx = {
    storage: {
      sql,
      transactionSync: transaction,
      getAlarm: async () => alarmAt,
      setAlarm: async (time: number) => {
        alarmAt = time;
      },
      deleteAlarm: async () => {
        alarmAt = null;
      },
    },
    blockConcurrencyWhile: (callback: () => Promise<unknown>) => {
      const promise = callback();
      pending.push(promise);
      return promise;
    },
    getWebSockets: () => sockets,
    setWebSocketAutoResponse: () => {},
    acceptWebSocket: () => {},
  };
  const room = new CollabRoom(ctx as unknown as DurableObjectState, {
    DB: db,
    BUCKET: bucket,
  });
  await Promise.all(pending);

  /** 休止から復帰した、新しい Object。メモリの記録は引き継がず、保存先と接続だけを引き継ぐ。 */
  const wake = async () => {
    const woken = new CollabRoom(ctx as unknown as DurableObjectState, {
      DB: db,
      BUCKET: bucket,
    });
    await Promise.all(pending);
    return woken;
  };

  return {
    room,
    wake,
    sockets,
    sqlite,
    objects,
    oldKey,
    roomStore,
    alarmAt: () => alarmAt,
    document: () =>
      sqlite.prepare('SELECT * FROM documents WHERE id = ?').get('doc1') as {
        title: string;
        description: string | null;
        content_r2_key: string;
        updated_at: string;
      },
    leaseUntil: () =>
      (
        sqlite
          .prepare('SELECT collab_until FROM documents WHERE id = ?')
          .get('doc1') as { collab_until: string | null }
      ).collab_until,
    setLease: () =>
      sqlite
        .prepare(
          "UPDATE documents SET collab_until = '2099-01-01T00:00:00.000Z'",
        )
        .run(),
  };
}

/** 同期の更新のメッセージを作る。 */
function updateMessage(update: Uint8Array): ArrayBuffer {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  const bytes = encoding.toUint8Array(encoder);
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

describe('同時編集の Durable Object の確定', () => {
  test('休止から復帰して alarm が鳴ると、未確定の編集を文書へ確定し、接続へ通知。', async () => {
    const fixture = await createFixture({ meta: { title: '新題名' } });

    await fixture.room.alarm();

    const document = fixture.document();
    assert.equal(document.title, '新題名');
    assert.equal(fixture.objects.get(document.content_r2_key), '# 新しい本文');
    assert.notEqual(document.updated_at, BASE);
    assert.equal(fixture.objects.has(fixture.oldKey), false);
    assert.equal(fixture.sockets[0]!.statuses().at(-1)?.type, 'saved');
    assert.equal(fixture.roomStore.load().uncommitted, false);
  });

  test('未確定の編集が無い場合、alarm は文書を変更しない。', async () => {
    const fixture = await createFixture({ uncommitted: false });

    await fixture.room.alarm();

    assert.equal(fixture.document().updated_at, BASE);
  });

  test('最後の接続が閉じると、文書へ確定し、リビジョンを残す。', async () => {
    const fixture = await createFixture();

    await fixture.room.webSocketClose(
      fixture.sockets[0] as unknown as WebSocket,
      1000,
      '',
    );

    assert.notEqual(fixture.document().updated_at, BASE);
    const revisions = fixture.sqlite
      .prepare('SELECT COUNT(*) AS n FROM document_revisions')
      .get() as { n: number };
    assert.equal(revisions.n, 1);
  });

  test('接続が残っている間に 1 つが閉じても、確定しない。', async () => {
    const fixture = await createFixture({ sockets: 2 });

    await fixture.room.webSocketClose(
      fixture.sockets[0] as unknown as WebSocket,
      1000,
      '',
    );

    assert.equal(fixture.document().updated_at, BASE);
  });

  test('編集のメッセージを受けると、確定の alarm を予約する。', async () => {
    const fixture = await createFixture({ uncommitted: false });
    const client = new Y.Doc();
    Y.applyUpdate(client, fixture.roomStore.load().state!);
    let captured: Uint8Array | null = null;
    client.on('update', (update: Uint8Array) => {
      captured = update;
    });
    client.getText(COLLAB_TEXT_NAME).insert(0, '追記');

    await fixture.room.webSocketMessage(
      fixture.sockets[0] as unknown as WebSocket,
      updateMessage(captured!),
    );

    assert.notEqual(fixture.alarmAt(), null);
    assert.equal(fixture.document().updated_at, BASE);
  });

  test('版を残す保存の要求を受けると、待たずに確定し、リビジョンを残す。', async () => {
    const fixture = await createFixture();
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SAVE);
    const bytes = encoding.toUint8Array(encoder);

    await fixture.room.webSocketMessage(
      fixture.sockets[0] as unknown as WebSocket,
      bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer,
    );

    assert.notEqual(fixture.document().updated_at, BASE);
    const revisions = fixture.sqlite
      .prepare('SELECT COUNT(*) AS n FROM document_revisions')
      .get() as { n: number };
    assert.equal(revisions.n, 1);
  });

  test('文書が部屋の外で更新されていた場合は、接続を閉じ、部屋の状態を捨てる。', async () => {
    const fixture = await createFixture();
    fixture.sqlite
      .prepare(
        "UPDATE documents SET content_r2_key = 'exp-7d/uploads/other/content.md'",
      )
      .run();

    await fixture.room.alarm();

    assert.equal(
      fixture.sockets[0]!.closed[0]?.code,
      CLOSE_CODE_DOCUMENT_CHANGED,
    );
    assert.equal(fixture.roomStore.load().state, null);
    assert.equal(fixture.document().title, '元の題名');
  });

  test('文書が削除されていた場合は、接続を閉じて部屋の状態を捨てる。', async () => {
    const fixture = await createFixture();
    fixture.sqlite.prepare("UPDATE documents SET status = 'deleted'").run();

    await fixture.room.alarm();

    assert.equal(fixture.sockets[0]!.closed[0]?.code, CLOSE_CODE_DOCUMENT_GONE);
  });

  test('文書が部屋の外で更新されていた場合は、確定の予約も取り消す。', async () => {
    const fixture = await createFixture();
    await fixture.room.webSocketMessage(
      fixture.sockets[0] as unknown as WebSocket,
      updateMessage(Y.encodeStateAsUpdate(new Y.Doc())),
    );
    fixture.sqlite
      .prepare(
        "UPDATE documents SET content_r2_key = 'exp-7d/uploads/other/content.md'",
      )
      .run();

    await fixture.room.alarm();

    assert.equal(fixture.alarmAt(), null);
  });

  test('保存容量の超過の後は、新しい編集があるまで、確定を予約しない。', async () => {
    const fixture = await createFixture();
    fixture.sqlite
      .prepare(
        `UPDATE documents SET owner_provider = 'github', owner_user_id = 'owner'`,
      )
      .run();
    fixture.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, created_at,
          updated_at, content_size, owner_provider, owner_user_id)
         VALUES ('big', 'x', 'exp-7d/uploads/b/content.md', 'published', ?, ?, ?, 'github', 'owner')`,
      )
      .run(BASE, BASE, 500 * 1024 * 1024);

    await fixture.room.alarm();

    assert.equal(fixture.alarmAt(), null);
  });

  test('保存容量の超過は、接続へ通知し、編集を残す。', async () => {
    const fixture = await createFixture();
    fixture.sqlite
      .prepare(
        `UPDATE documents SET owner_provider = 'github', owner_user_id = 'owner'`,
      )
      .run();
    fixture.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, created_at,
          updated_at, content_size, owner_provider, owner_user_id)
         VALUES ('big', 'x', 'exp-7d/uploads/b/content.md', 'published', ?, ?, ?, 'github', 'owner')`,
      )
      .run(BASE, BASE, 500 * 1024 * 1024);

    await fixture.room.alarm();

    assert.equal(fixture.sockets[0]!.statuses().at(-1)?.reason, 'quota');
    assert.equal(fixture.document().updated_at, BASE);
    assert.equal(fixture.roomStore.load().uncommitted, true);
  });

  test('メッセージを受けると、同時編集中の貸出を記録する。', async () => {
    const fixture = await createFixture({ uncommitted: false });

    await fixture.room.webSocketMessage(
      fixture.sockets[0] as unknown as WebSocket,
      updateMessage(Y.encodeStateAsUpdate(new Y.Doc())),
    );

    const until = fixture.leaseUntil();
    assert.ok(until !== null && until > new Date().toISOString());
  });

  test('最後の接続が閉じて確定に成功すると、貸出を解除する。', async () => {
    const fixture = await createFixture();
    fixture.setLease();

    await fixture.room.webSocketClose(
      fixture.sockets[0] as unknown as WebSocket,
      1000,
      '',
    );

    assert.equal(fixture.leaseUntil(), null);
  });

  test('接続が残っている間は、貸出を解除しない。', async () => {
    const fixture = await createFixture({ sockets: 2 });
    fixture.setLease();

    await fixture.room.webSocketClose(
      fixture.sockets[0] as unknown as WebSocket,
      1000,
      '',
    );

    assert.notEqual(fixture.leaseUntil(), null);
  });

  test('確定できなかった編集が残る間は、貸出を解除しない。', async () => {
    const fixture = await createFixture();
    fixture.setLease();
    fixture.sqlite
      .prepare(
        `UPDATE documents SET owner_provider = 'github', owner_user_id = 'owner'`,
      )
      .run();
    fixture.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, created_at,
          updated_at, content_size, owner_provider, owner_user_id)
         VALUES ('big', 'x', 'exp-7d/uploads/b/content.md', 'published', ?, ?, ?, 'github', 'owner')`,
      )
      .run(BASE, BASE, 500 * 1024 * 1024);

    await fixture.room.webSocketClose(
      fixture.sockets[0] as unknown as WebSocket,
      1000,
      '',
    );

    assert.notEqual(fixture.leaseUntil(), null);
  });

  test('部屋を捨てると、貸出を解除する。', async () => {
    const fixture = await createFixture();
    fixture.setLease();
    fixture.sqlite
      .prepare(
        "UPDATE documents SET content_r2_key = 'exp-7d/uploads/other/content.md'",
      )
      .run();

    await fixture.room.alarm();

    assert.equal(fixture.leaseUntil(), null);
  });

  test('確定の待ち中に別の接続が来た場合は、貸出を解除しない。', async () => {
    const fixture = await createFixture();
    fixture.setLease();

    // 確定の待ち中 (最初の await の時点) に、別の接続が部屋へ加わる。
    const closing = fixture.room.webSocketClose(
      fixture.sockets[0] as unknown as WebSocket,
      1000,
      '',
    );
    (
      fixture.room as unknown as {
        core: { addConnection(connection: RoomConnection): void };
      }
    ).core.addConnection({
      id: 'socket-rejoin',
      readOnly: false,
      send: () => {},
      close: () => {},
    });
    await closing;

    assert.notEqual(fixture.leaseUntil(), null);
  });

  test('alarm で最後の確定に成功した場合は、貸出を解除する。', async () => {
    const fixture = await createFixture({ sockets: 0 });
    fixture.setLease();

    await fixture.room.alarm();

    assert.equal(fixture.leaseUntil(), null);
  });

  test('読み取り専用の接続のメッセージは、貸出を延ばさない。', async () => {
    const fixture = await createFixture({ uncommitted: false, readOnly: true });

    await fixture.room.webSocketMessage(
      fixture.sockets[0] as unknown as WebSocket,
      updateMessage(Y.encodeStateAsUpdate(new Y.Doc())),
    );

    assert.equal(fixture.leaseUntil(), null);
  });

  test('接続が無くても確定できていない編集が残る間は、alarm で貸出を延ばす。', async () => {
    const fixture = await createFixture({ sockets: 0 });
    // 確定に失敗させるため、文書の本文のキーを部屋の外から変えずに、容量の超過で確定を止める。
    fixture.sqlite
      .prepare(
        `UPDATE documents SET owner_provider = 'github', owner_user_id = 'owner'`,
      )
      .run();
    fixture.sqlite
      .prepare(
        `INSERT INTO documents (id, title, content_r2_key, status, created_at,
          updated_at, content_size, owner_provider, owner_user_id)
         VALUES ('big', 'x', 'exp-7d/uploads/b/content.md', 'published', ?, ?, ?, 'github', 'owner')`,
      )
      .run(BASE, BASE, 500 * 1024 * 1024);

    await fixture.room.alarm();

    const until = fixture.leaseUntil();
    assert.ok(until !== null && until > new Date().toISOString());
  });

  const revoke = (room: CollabRoom, kind: string, method = 'POST') =>
    room.fetch(
      new Request(
        `https://collab.internal${COLLAB_REVOKE_PATH_PREFIX}${kind}`,
        {
          method,
        },
      ),
    );

  test('権限の変更の通知で、未確定の編集を確定してから全員を切り、貸出を解除。', async () => {
    const fixture = await createFixture({ sockets: 2 });
    fixture.setLease();

    const response = await revoke(fixture.room, 'access');

    assert.equal(response.status, 204);
    for (const socket of fixture.sockets) {
      assert.equal(socket.closed[0]?.code, CLOSE_CODE_ACCESS_CHANGED);
    }
    assert.notEqual(fixture.document().content_r2_key, fixture.oldKey);
    assert.equal(fixture.leaseUntil(), null);
  });

  test('文書の削除の通知で、部屋の状態を捨てて全員を切る。', async () => {
    const fixture = await createFixture({ sockets: 2 });
    fixture.setLease();

    const response = await revoke(fixture.room, 'gone');

    assert.equal(response.status, 204);
    for (const socket of fixture.sockets) {
      assert.equal(socket.closed[0]?.code, CLOSE_CODE_DOCUMENT_GONE);
    }
    assert.equal(fixture.document().content_r2_key, fixture.oldKey);
    assert.equal(fixture.leaseUntil(), null);
  });

  test('本文の置き換えの通知で、部屋の状態を捨てて全員を切る。確定はしない。', async () => {
    const fixture = await createFixture({ sockets: 2 });
    fixture.setLease();

    const response = await revoke(fixture.room, 'changed');

    assert.equal(response.status, 204);
    for (const socket of fixture.sockets) {
      assert.equal(socket.closed[0]?.code, CLOSE_CODE_DOCUMENT_CHANGED);
    }
    assert.equal(fixture.document().content_r2_key, fixture.oldKey);
    assert.equal(fixture.leaseUntil(), null);
  });

  test('閉じ済みの接続が混ざっていても、残りの接続をすべて切る。', async () => {
    const fixture = await createFixture({ sockets: 3 });
    fixture.sockets[1]!.close = () => {
      throw new Error('閉じ済みの接続');
    };

    const response = await revoke(fixture.room, 'gone');

    assert.equal(response.status, 204);
    assert.equal(fixture.sockets[0]!.closed[0]?.code, CLOSE_CODE_DOCUMENT_GONE);
    assert.equal(fixture.sockets[2]!.closed[0]?.code, CLOSE_CODE_DOCUMENT_GONE);
  });

  test('不明な通知は 400、POST 以外は昇格の要求として扱い、接続を切らない。', async () => {
    const fixture = await createFixture();

    assert.equal((await revoke(fixture.room, 'other')).status, 400);
    assert.equal((await revoke(fixture.room, 'access', 'GET')).status, 426);
    assert.deepEqual(fixture.sockets[0]!.closed, []);
  });
});

describe('同時編集の Durable Object の無操作と継続時間の上限', () => {
  /** 生存の知らせ (状態が同じ awareness の送り直し) のメッセージ。 */
  function awarenessKeepalive(clock: number): ArrayBuffer {
    const update = encoding.createEncoder();
    encoding.writeVarUint(update, 1);
    encoding.writeVarUint(update, 7);
    encoding.writeVarUint(update, clock);
    encoding.writeVarString(update, JSON.stringify({ cursor: 1 }));
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(message, encoding.toUint8Array(update));
    const bytes = encoding.toUint8Array(message);
    return bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
  }

  /** 状態が `awarenessKeepalive` と違う awareness のメッセージ (カーソルが動いた)。 */
  function awarenessMovedKeepalive(clock: number): ArrayBuffer {
    const update = encoding.createEncoder();
    encoding.writeVarUint(update, 1);
    encoding.writeVarUint(update, 7);
    encoding.writeVarUint(update, clock);
    encoding.writeVarString(update, JSON.stringify({ cursor: 99 }));
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(message, encoding.toUint8Array(update));
    const bytes = encoding.toUint8Array(message);
    return bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
  }

  test('操作が無いまま上限が過ぎた接続は、alarm の機会に、理由つきで閉じる。', async () => {
    const stale = Date.now() - COLLAB_IDLE_LIMIT_MS - 1000;
    const fixture = await createFixture({
      uncommitted: false,
      attachment: { connectedAt: stale, lastActivityAt: stale },
    });

    await fixture.room.alarm();

    assert.equal(fixture.sockets[0].closed.length, 1);
    assert.equal(fixture.sockets[0].closed[0].code, COLLAB_CLOSE_IDLE);
  });

  test('状態が変わる生存の知らせは操作であり、無操作の接続も閉じない。', async () => {
    const stale = Date.now() - COLLAB_IDLE_LIMIT_MS - 1000;
    const fixture = await createFixture({
      uncommitted: false,
      attachment: { connectedAt: stale, lastActivityAt: stale },
    });

    await fixture.room.webSocketMessage(
      fixture.sockets[0] as unknown as WebSocket,
      awarenessKeepalive(1),
    );

    assert.equal(fixture.sockets[0].closed.length, 0);
  });

  test('上限で閉じた接続の close の通知では、確定を重ねて実行しない。', async () => {
    const stale = Date.now() - COLLAB_IDLE_LIMIT_MS - 1000;
    const fixture = await createFixture({
      attachment: { connectedAt: stale, lastActivityAt: stale },
    });

    await fixture.room.alarm();
    const first = fixture.document().updated_at;
    const leaseAfterAlarm = fixture.leaseUntil();
    await fixture.room.webSocketClose(
      fixture.sockets[0] as unknown as WebSocket,
      COLLAB_CLOSE_IDLE,
      '',
    );

    assert.equal(fixture.document().updated_at, first);
    assert.equal(fixture.leaseUntil(), leaseAfterAlarm);
  });

  test('最近操作した接続は、閉じない。', async () => {
    const fixture = await createFixture({ uncommitted: false });

    await fixture.room.webSocketMessage(
      fixture.sockets[0] as unknown as WebSocket,
      awarenessKeepalive(1),
    );

    assert.equal(fixture.sockets[0].closed.length, 0);
  });

  test('休止から復帰しても、状態が同じ生存の知らせは操作にならず、無操作の接続を閉じる。', async () => {
    const fixture = await createFixture({ uncommitted: false });
    const socket = fixture.sockets[0] as unknown as WebSocket;
    // 最初の awareness は状態が変わるため、操作になり、指紋が接続の添付に残る。
    await fixture.room.webSocketMessage(socket, awarenessKeepalive(1));
    const stale = Date.now() - COLLAB_IDLE_LIMIT_MS - 1000;
    fixture.sockets[0].serializeAttachment({
      ...(fixture.sockets[0].deserializeAttachment() as object),
      connectedAt: stale,
      lastActivityAt: stale,
    });

    // 休止から復帰した Object は、中継が持つ状態を失っている。
    const woken = await fixture.wake();
    await woken.webSocketMessage(socket, awarenessKeepalive(2));

    assert.equal(fixture.sockets[0].closed[0]?.code, COLLAB_CLOSE_IDLE);
  });

  test('休止から復帰した後でも、状態が変わった awareness は操作になる。', async () => {
    const fixture = await createFixture({ uncommitted: false });
    const socket = fixture.sockets[0] as unknown as WebSocket;
    await fixture.room.webSocketMessage(socket, awarenessKeepalive(1));
    const stale = Date.now() - COLLAB_IDLE_LIMIT_MS - 1000;
    fixture.sockets[0].serializeAttachment({
      ...(fixture.sockets[0].deserializeAttachment() as object),
      connectedAt: stale,
      lastActivityAt: stale,
    });

    const woken = await fixture.wake();
    await woken.webSocketMessage(socket, awarenessMovedKeepalive(2));

    assert.equal(fixture.sockets[0].closed.length, 0);
  });

  test('継続時間の上限を超えた接続は、操作していても閉じる。', async () => {
    const fixture = await createFixture({
      uncommitted: false,
      attachment: { connectedAt: Date.now() - COLLAB_SESSION_LIMIT_MS - 1000 },
    });

    await fixture.room.webSocketMessage(
      fixture.sockets[0] as unknown as WebSocket,
      awarenessKeepalive(1),
    );

    assert.equal(fixture.sockets[0].closed[0].code, COLLAB_CLOSE_SESSION_LIMIT);
  });

  test('閉じた最後の接続の編集は、文書へ確定される。', async () => {
    const stale = Date.now() - COLLAB_IDLE_LIMIT_MS - 1000;
    const fixture = await createFixture({
      attachment: { connectedAt: stale, lastActivityAt: stale },
    });

    await fixture.room.alarm();

    assert.notEqual(fixture.document().updated_at, BASE);
  });

  test('本文を編集すると、操作の時刻を添付へ記録する。', async () => {
    const stale = Date.now() - 60_000;
    const fixture = await createFixture({
      uncommitted: false,
      attachment: { lastActivityAt: stale },
    });
    const client = new Y.Doc();
    Y.applyUpdate(client, fixture.roomStore.load().state!);
    let captured: Uint8Array | null = null;
    client.on('update', (update: Uint8Array) => {
      captured = update;
    });
    client.getText(COLLAB_TEXT_NAME).insert(0, '追記');

    await fixture.room.webSocketMessage(
      fixture.sockets[0] as unknown as WebSocket,
      updateMessage(captured!),
    );

    const recorded = (
      fixture.sockets[0].deserializeAttachment() as { lastActivityAt: number }
    ).lastActivityAt;
    assert.ok(recorded > stale);
  });
});

describe('同時編集の Durable Object の稼働時間の記録', () => {
  /** 生存の知らせのメッセージ。 */
  function keepalive(clock: number): ArrayBuffer {
    const update = encoding.createEncoder();
    encoding.writeVarUint(update, 1);
    encoding.writeVarUint(update, 7);
    encoding.writeVarUint(update, clock);
    encoding.writeVarString(update, JSON.stringify({ cursor: clock }));
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(message, encoding.toUint8Array(update));
    const bytes = encoding.toUint8Array(message);
    return bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
  }

  /** 今日の稼働時間の合計。記録が無ければ 0。 */
  function usage(fixture: Awaited<ReturnType<typeof createFixture>>): number {
    const row = fixture.sqlite
      .prepare('SELECT room_seconds AS seconds FROM collab_usage_daily')
      .get() as { seconds: number } | undefined;
    return row?.seconds ?? 0;
  }

  test('貸出を延ばすたびに、経過した秒数を加算する。', async (t) => {
    t.after(() => mock.timers.reset());
    mock.timers.enable({
      apis: ['Date'],
      now: new Date('2026-12-19T01:00:00Z'),
    });
    const fixture = await createFixture({ uncommitted: false });
    const socket = fixture.sockets[0] as unknown as WebSocket;

    await fixture.room.webSocketMessage(socket, keepalive(1));
    assert.equal(usage(fixture), 0);
    mock.timers.tick(6 * 60_000);
    await fixture.room.webSocketMessage(socket, keepalive(2));

    assert.equal(usage(fixture), 360);
  });

  test('最後の接続が閉じると、残りの秒数を加算する。', async (t) => {
    t.after(() => mock.timers.reset());
    mock.timers.enable({
      apis: ['Date'],
      now: new Date('2026-12-19T01:00:00Z'),
    });
    const fixture = await createFixture({ uncommitted: false });
    const socket = fixture.sockets[0] as unknown as WebSocket;

    await fixture.room.webSocketMessage(socket, keepalive(1));
    mock.timers.tick(2 * 60_000);
    await fixture.room.webSocketClose(socket, 1000, '');

    assert.equal(usage(fixture), 120);
  });

  test('1 日の上限に達すると、接続を専用の Close Code で閉じ、編集を確定する。', async (t) => {
    t.after(() => mock.timers.reset());
    mock.timers.enable({
      apis: ['Date'],
      now: new Date('2026-12-19T01:00:00Z'),
    });
    const fixture = await createFixture();
    fixture.sqlite
      .prepare(
        'INSERT INTO collab_usage_daily (day, room_seconds) VALUES (?, ?)',
      )
      .run('2026-12-19', COLLAB_DAILY_ROOM_SECONDS_LIMIT - 100);
    const socket = fixture.sockets[0] as unknown as WebSocket;

    await fixture.room.webSocketMessage(socket, keepalive(1));
    assert.equal(fixture.sockets[0].closed.length, 0);
    mock.timers.tick(6 * 60_000);
    await fixture.room.webSocketMessage(socket, keepalive(2));

    assert.equal(fixture.sockets[0].closed[0].code, COLLAB_CLOSE_DAILY_LIMIT);
    assert.notEqual(fixture.document().updated_at, BASE);
  });

  test('休止から復帰しても、貸出の期限から経過した秒数を数え漏らさない。', async (t) => {
    t.after(() => mock.timers.reset());
    mock.timers.enable({
      apis: ['Date'],
      now: new Date('2026-12-19T01:00:00Z'),
    });
    const fixture = await createFixture({ uncommitted: false });
    const socket = fixture.sockets[0] as unknown as WebSocket;

    await fixture.room.webSocketMessage(socket, keepalive(1));
    mock.timers.tick(6 * 60_000);
    const woken = await fixture.wake();
    await woken.webSocketMessage(socket, keepalive(2));

    assert.equal(usage(fixture), 360);
  });

  test('休止から復帰した直後でも、貸出を延ばしてから間もなければ、貸出を書き換えない。', async (t) => {
    t.after(() => mock.timers.reset());
    mock.timers.enable({
      apis: ['Date'],
      now: new Date('2026-12-19T01:00:00Z'),
    });
    const fixture = await createFixture({ uncommitted: false });
    const socket = fixture.sockets[0] as unknown as WebSocket;

    await fixture.room.webSocketMessage(socket, keepalive(1));
    const leaseUntil = fixture.leaseUntil();
    mock.timers.tick(30_000);
    const woken = await fixture.wake();
    await woken.webSocketMessage(socket, keepalive(2));

    assert.equal(fixture.leaseUntil(), leaseUntil);
    assert.equal(usage(fixture), 0);
  });

  test('上限の手前では、接続を閉じない。', async (t) => {
    t.after(() => mock.timers.reset());
    mock.timers.enable({
      apis: ['Date'],
      now: new Date('2026-12-19T01:00:00Z'),
    });
    const fixture = await createFixture({ uncommitted: false });
    const socket = fixture.sockets[0] as unknown as WebSocket;

    await fixture.room.webSocketMessage(socket, keepalive(1));
    mock.timers.tick(6 * 60_000);
    await fixture.room.webSocketMessage(socket, keepalive(2));

    assert.equal(fixture.sockets[0].closed.length, 0);
  });
});
