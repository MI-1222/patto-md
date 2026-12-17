/**
 * 同時編集の部屋の中核 (`CollabRoomCore`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  CLOSE_CODE_PROTOCOL_VIOLATION,
  CollabRoomCore,
  type RoomConnection,
  type RoomSnapshot,
  type RoomStore,
} from '../src/collab/room.ts';
import {
  COLLAB_TEXT_NAME,
  MESSAGE_SYNC,
  encodeUpdateMessage,
} from '../src/collab/sync.ts';

/** メモリ上の保存先。保存と消去の回数を数える。 */
function createStore(initial?: RoomSnapshot) {
  let snapshot: RoomSnapshot = initial ?? {
    state: null,
    seeded: false,
    baseUpdatedAt: null,
  };
  const calls = { saves: 0, clears: 0 };
  const store: RoomStore = {
    load: () => snapshot,
    save: (next) => {
      snapshot = next;
      calls.saves += 1;
    },
    clear: () => {
      snapshot = { state: null, seeded: false, baseUpdatedAt: null };
      calls.clears += 1;
    },
  };
  return { store, calls, current: () => snapshot };
}

/** 送信を記録する接続。 */
function createConnection(id: string, readOnly = false) {
  const sent: Uint8Array[] = [];
  const closed: Array<{ code: number; reason: string }> = [];
  const connection: RoomConnection = {
    id,
    readOnly,
    send: (data) => sent.push(data),
    close: (code, reason) => closed.push({ code, reason }),
  };
  return { connection, sent, closed };
}

/** 初期の本文を読む関数。呼ばれた回数を数える。 */
function createSeedLoader(text: string) {
  const state = { calls: 0 };
  return {
    state,
    loadSeedText: async () => {
      state.calls += 1;
      return text;
    },
  };
}

/** サーバーからのメッセージを、クライアントの Yjs の文書へ取り込む。 */
function deliverTo(doc: Y.Doc, message: Uint8Array): void {
  const decoder = decoding.createDecoder(message);
  if (decoding.readVarUint(decoder) !== MESSAGE_SYNC) return;
  const encoder = encoding.createEncoder();
  syncProtocol.readSyncMessage(decoder, encoder, doc, 'server');
}

/** クライアントの同期の開始 (step 1) を部屋へ送り、返ってきた状態をクライアントの文書へ取り込む。 */
function handshake(
  room: CollabRoomCore,
  connectionId: string,
  sent: Uint8Array[],
  doc: Y.Doc,
): void {
  const before = sent.length;
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeSyncStep1(encoder, doc);
  room.receive(connectionId, encoding.toUint8Array(encoder));
  for (const message of sent.slice(before)) deliverTo(doc, message);
}

describe('CollabRoomCore の準備', () => {
  test('空の部屋に、文書の本文を初期の本文として投入し、保存する。', async () => {
    const { store, calls, current } = createStore();
    const room = new CollabRoomCore(store);
    const seed = createSeedLoader('# 見出し\r\n本文');

    await room.prepare({ baseUpdatedAt: 'v1', loadSeedText: seed.loadSeedText });

    assert.equal(room.getText(), '# 見出し\n本文');
    assert.equal(seed.state.calls, 1);
    assert.equal(calls.saves, 1);
    assert.equal(current().baseUpdatedAt, 'v1');
    assert.equal(current().seeded, true);
    assert.equal(room.isDirty(), false);
  });

  test('初期の本文の読み込みに失敗した後の再準備で、空の部屋が残らず、本文を投入できる。', async () => {
    const { store } = createStore();
    const room = new CollabRoomCore(store);

    await assert.rejects(
      room.prepare({
        baseUpdatedAt: 'v1',
        loadSeedText: async () => {
          throw new Error('読み込みに失敗');
        },
      }),
    );
    assert.equal(room.isReady(), false);
    await room.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('本文').loadSeedText,
    });

    assert.equal(room.getText(), '本文');
  });

  test('投入後の保存に失敗しても、準備は成功し、更新は他の接続へ届く。', async () => {
    const { store } = createStore();
    let failing = true;
    const room = new CollabRoomCore({
      ...store,
      save: (snapshot) => {
        if (failing) throw new Error('保存に失敗');
        store.save(snapshot);
      },
    });

    await room.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('本文').loadSeedText,
    });
    assert.equal(room.isDirty(), true);
    failing = false;
    const a = createConnection('a');
    const b = createConnection('b');
    room.addConnection(a.connection);
    room.addConnection(b.connection);
    const doc = new Y.Doc();
    handshake(room, 'a', a.sent, doc);
    const before = b.sent.length;
    doc.getText('content').insert(0, 'X');
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(doc));
    room.receive('a', encoding.toUint8Array(encoder));

    assert.ok(b.sent.length > before);
    assert.equal(room.isDirty(), true);
  });

  test('壊れた保存済みの状態は、復元せずに捨て、準備前のままにする。', () => {
    const { store, calls } = createStore({
      state: new Uint8Array([255, 255, 255, 255, 255]),
      seeded: true,
      baseUpdatedAt: 'v1',
    });
    const room = new CollabRoomCore(store);

    room.restore();

    assert.equal(room.isReady(), false);
    assert.equal(calls.clears, 1);
  });

  test('保存済みの状態があれば復元し、初期の本文を読まない。', async () => {
    const first = createStore();
    const roomA = new CollabRoomCore(first.store);
    await roomA.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('保存された本文').loadSeedText,
    });

    const roomB = new CollabRoomCore(createStore(first.current()).store);
    const seed = createSeedLoader('使われない');
    await roomB.prepare({ baseUpdatedAt: 'v1', loadSeedText: seed.loadSeedText });

    assert.equal(roomB.getText(), '保存された本文');
    assert.equal(seed.state.calls, 0);
  });

  test('接続が無く、文書が部屋の外で更新されていたら、保存済みの状態を捨てて作り直す。', async () => {
    const first = createStore();
    const roomA = new CollabRoomCore(first.store);
    await roomA.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('古い本文').loadSeedText,
    });
    const second = createStore(first.current());
    const roomB = new CollabRoomCore(second.store);

    await roomB.prepare({
      baseUpdatedAt: 'v2',
      loadSeedText: createSeedLoader('CLI で更新された本文').loadSeedText,
    });

    assert.equal(roomB.getText(), 'CLI で更新された本文');
    assert.equal(second.current().baseUpdatedAt, 'v2');
  });

  test('古い状態の作り直しで、本文の読み込みに失敗しても、保存済みの状態は消えない。', async () => {
    const first = createStore();
    const roomA = new CollabRoomCore(first.store);
    await roomA.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('古い本文').loadSeedText,
    });
    const second = createStore(first.current());
    const roomB = new CollabRoomCore(second.store);

    await assert.rejects(
      roomB.prepare({
        baseUpdatedAt: 'v2',
        loadSeedText: async () => {
          throw new Error('読み込みに失敗');
        },
      }),
    );

    assert.equal(second.current().baseUpdatedAt, 'v1');
  });

  test('準備済みで、接続があれば、版が違っても作り直さない。', async () => {
    const { store } = createStore();
    const room = new CollabRoomCore(store);
    await room.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('本文').loadSeedText,
    });
    room.addConnection(createConnection('a').connection);
    const seed = createSeedLoader('別の本文');

    await room.prepare({ baseUpdatedAt: 'v2', loadSeedText: seed.loadSeedText });

    assert.equal(room.getText(), '本文');
    assert.equal(seed.state.calls, 0);
  });

  test('準備済みで接続が無くても、版が同じなら、メモリの状態を使う。', async () => {
    const { store } = createStore();
    const room = new CollabRoomCore(store);
    await room.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('本文').loadSeedText,
    });
    const seed = createSeedLoader('別の本文');

    await room.prepare({ baseUpdatedAt: 'v1', loadSeedText: seed.loadSeedText });

    assert.equal(room.getText(), '本文');
    assert.equal(seed.state.calls, 0);
  });

  test('準備前の接続の追加は、例外を投げる。', () => {
    const room = new CollabRoomCore(createStore().store);

    assert.throws(() => room.addConnection(createConnection('a').connection));
  });
});

describe('CollabRoomCore の接続', () => {
  /** 準備済みの部屋と、接続した 2 つのクライアントを作る。 */
  async function setup() {
    const storage = createStore();
    const room = new CollabRoomCore(storage.store);
    await room.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('A').loadSeedText,
    });
    const alice = createConnection('alice');
    const bob = createConnection('bob');
    room.addConnection(alice.connection);
    room.addConnection(bob.connection);
    return { room, alice, bob, storage };
  }

  test('接続すると、同期の開始のメッセージを受け取る。', async () => {
    const { alice } = await setup();

    assert.equal(alice.sent.length, 1);
  });

  test('一方の編集が、もう一方の接続へ届き、未保存になる。', async () => {
    const { room, alice, bob } = await setup();
    const aliceDoc = new Y.Doc();
    const bobDoc = new Y.Doc();
    handshake(room, 'alice', alice.sent, aliceDoc);
    handshake(room, 'bob', bob.sent, bobDoc);
    aliceDoc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== 'server') room.receive('alice', encodeUpdateMessage(update));
    });
    bob.sent.length = 0;

    aliceDoc.getText(COLLAB_TEXT_NAME).insert(1, 'B');

    assert.equal(room.getText(), 'AB');
    assert.equal(room.isDirty(), true);
    assert.equal(bob.sent.length, 1);
    for (const message of bob.sent) deliverTo(bobDoc, message);
    assert.equal(bobDoc.getText(COLLAB_TEXT_NAME).toString(), 'AB');
  });

  test('読み取り専用の接続の編集は、本文を変えない。', async () => {
    const { room } = await setup();
    const viewer = createConnection('viewer', true);
    room.addConnection(viewer.connection);
    const doc = new Y.Doc();
    doc.getText(COLLAB_TEXT_NAME).insert(0, '不正');
    const update = Y.encodeStateAsUpdate(doc);

    room.receive('viewer', encodeUpdateMessage(update));

    assert.equal(room.getText(), 'A');
    assert.equal(viewer.closed.length, 0);
  });

  test('形式が不正なメッセージを送った接続は、閉じられ、部屋から外れる。', async () => {
    const { room, alice } = await setup();

    room.receive('alice', new Uint8Array([99]));

    assert.deepEqual(alice.closed.map((item) => item.code), [
      CLOSE_CODE_PROTOCOL_VIOLATION,
    ]);
    assert.equal(room.connectionCount(), 1);
  });

  test('未知の接続からのメッセージは、無視する。', async () => {
    const { room } = await setup();

    room.receive('unknown', new Uint8Array([99]));

    assert.equal(room.connectionCount(), 2);
  });

  test('接続を外すと、残りの接続の数を返す。外していない接続の外しは、数を変えない。', async () => {
    const { room } = await setup();

    assert.equal(room.removeConnection('alice'), 1);
    assert.equal(room.removeConnection('alice'), 1);
    assert.equal(room.removeConnection('bob'), 0);
  });
});

describe('CollabRoomCore の保存', () => {
  test('未保存の更新がある場合だけ保存する。', async () => {
    const storage = createStore();
    const room = new CollabRoomCore(storage.store);
    await room.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('x').loadSeedText,
    });
    const savesAfterSeed = storage.calls.saves;
    room.addConnection(createConnection('a').connection);
    const doc = new Y.Doc();
    doc.getText(COLLAB_TEXT_NAME).insert(0, 'y');
    room.receive('a', encodeUpdateMessage(Y.encodeStateAsUpdate(doc)));

    room.flush();
    room.flush();

    assert.equal(storage.calls.saves, savesAfterSeed + 1);
    assert.equal(room.isDirty(), false);
  });

  test('保存した状態から、別の部屋が同じ本文を復元する。', async () => {
    const storage = createStore();
    const room = new CollabRoomCore(storage.store);
    await room.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('x').loadSeedText,
    });
    room.addConnection(createConnection('a').connection);
    const doc = new Y.Doc();
    doc.getText(COLLAB_TEXT_NAME).insert(0, '編集');
    room.receive('a', encodeUpdateMessage(Y.encodeStateAsUpdate(doc)));
    room.flush();

    const restored = new CollabRoomCore(createStore(storage.current()).store);
    await restored.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('使われない').loadSeedText,
    });

    assert.equal(restored.getText().includes('編集'), true);
  });

  test('確定した版を記録すると、保存され、同じ版での準備は作り直さない。', async () => {
    const storage = createStore();
    const room = new CollabRoomCore(storage.store);
    await room.prepare({
      baseUpdatedAt: 'v1',
      loadSeedText: createSeedLoader('x').loadSeedText,
    });

    room.markCommitted('v2');
    const seed = createSeedLoader('別');
    await room.prepare({ baseUpdatedAt: 'v2', loadSeedText: seed.loadSeedText });

    assert.equal(storage.current().baseUpdatedAt, 'v2');
    assert.equal(seed.state.calls, 0);
    assert.equal(room.getText(), 'x');
  });
});
