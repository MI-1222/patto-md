/**
 * 同時編集の部屋の中核 (`CollabRoomCore`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  COLLAB_MAX_CONNECTIONS,
  COLLAB_MAX_EDITORS,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
} from '@patto-md/shared';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  CLOSE_CODE_DOCUMENT_CHANGED,
  CLOSE_CODE_PROTOCOL_VIOLATION,
  CollabRoomCore,
  REVISION_INTERVAL_MS,
  type RoomConnection,
  type RoomSnapshot,
  type RoomStore,
} from '../src/collab/room.ts';
import {
  COLLAB_TEXT_NAME,
  MESSAGE_META,
  MESSAGE_SAVE,
  MESSAGE_STATUS,
  MESSAGE_SYNC,
  encodeUpdateMessage,
} from '../src/collab/sync.ts';

/** メモリ上の保存先。保存と消去の回数を数える。 */
function createStore(initial?: RoomSnapshot) {
  let snapshot: RoomSnapshot = initial ?? {
    state: null,
    seeded: false,
    baseContentKey: null,
  };
  const calls = { saves: 0, clears: 0 };
  const store: RoomStore = {
    load: () => snapshot,
    save: (next) => {
      snapshot = next;
      calls.saves += 1;
    },
    clear: () => {
      snapshot = { state: null, seeded: false, baseContentKey: null };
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

    await room.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: seed.loadSeedText,
    });

    assert.equal(room.getText(), '# 見出し\n本文');
    assert.equal(seed.state.calls, 1);
    assert.equal(calls.saves, 1);
    assert.equal(current().baseContentKey, 'v1');
    assert.equal(current().seeded, true);
    assert.equal(room.isDirty(), false);
  });

  test('初期の本文の読み込みに失敗した後の再準備で、空の部屋が残らず、本文を投入できる。', async () => {
    const { store } = createStore();
    const room = new CollabRoomCore(store);

    await assert.rejects(
      room.prepare({
        documentId: 'doc1',
        contentKey: 'v1',
        loadSeedText: async () => {
          throw new Error('読み込みに失敗');
        },
      }),
    );
    assert.equal(room.isReady(), false);
    await room.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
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
      documentId: 'doc1',
      contentKey: 'v1',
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
      baseContentKey: 'v1',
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
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: createSeedLoader('保存された本文').loadSeedText,
    });

    const roomB = new CollabRoomCore(createStore(first.current()).store);
    const seed = createSeedLoader('使われない');
    await roomB.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: seed.loadSeedText,
    });

    assert.equal(roomB.getText(), '保存された本文');
    assert.equal(seed.state.calls, 0);
  });

  test('接続が無く、文書が部屋の外で更新されていたら、保存済みの状態を捨てて作り直す。', async () => {
    const first = createStore();
    const roomA = new CollabRoomCore(first.store);
    await roomA.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: createSeedLoader('古い本文').loadSeedText,
    });
    const second = createStore(first.current());
    const roomB = new CollabRoomCore(second.store);

    await roomB.prepare({
      documentId: 'doc1',
      contentKey: 'v2',
      loadSeedText: createSeedLoader('CLI で更新された本文').loadSeedText,
    });

    assert.equal(roomB.getText(), 'CLI で更新された本文');
    assert.equal(second.current().baseContentKey, 'v2');
  });

  test('古い状態の作り直しで、本文の読み込みに失敗しても、保存済みの状態は消えない。', async () => {
    const first = createStore();
    const roomA = new CollabRoomCore(first.store);
    await roomA.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: createSeedLoader('古い本文').loadSeedText,
    });
    const second = createStore(first.current());
    const roomB = new CollabRoomCore(second.store);

    await assert.rejects(
      roomB.prepare({
        documentId: 'doc1',
        contentKey: 'v2',
        loadSeedText: async () => {
          throw new Error('読み込みに失敗');
        },
      }),
    );

    assert.equal(second.current().baseContentKey, 'v1');
  });

  test('準備済みで、接続があれば、版が違っても作り直さない。', async () => {
    const { store } = createStore();
    const room = new CollabRoomCore(store);
    await room.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: createSeedLoader('本文').loadSeedText,
    });
    room.addConnection(createConnection('a').connection);
    const seed = createSeedLoader('別の本文');

    await room.prepare({
      documentId: 'doc1',
      contentKey: 'v2',
      loadSeedText: seed.loadSeedText,
    });

    assert.equal(room.getText(), '本文');
    assert.equal(seed.state.calls, 0);
  });

  test('準備済みで接続が無くても、版が同じなら、メモリの状態を使う。', async () => {
    const { store } = createStore();
    const room = new CollabRoomCore(store);
    await room.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: createSeedLoader('本文').loadSeedText,
    });
    const seed = createSeedLoader('別の本文');

    await room.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: seed.loadSeedText,
    });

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
      documentId: 'doc1',
      contentKey: 'v1',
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
      if (origin !== 'server')
        room.receive('alice', encodeUpdateMessage(update));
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

    assert.deepEqual(
      alice.closed.map((item) => item.code),
      [CLOSE_CODE_PROTOCOL_VIOLATION],
    );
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

describe('CollabRoomCore の人数の上限', () => {
  /** 準備済みの部屋に、指定した人数を加える。 */
  async function fill(editors: number, viewers = 0) {
    const { room } = await prepared();
    for (let index = 0; index < editors; index++) {
      room.addConnection(createConnection(`editor-${index}`).connection);
    }
    for (let index = 0; index < viewers; index++) {
      room.addConnection(createConnection(`viewer-${index}`, true).connection);
    }
    return room;
  }

  test('編集できる人数が上限に満たなければ、編集できる役割で受け付ける。', async () => {
    const room = await fill(COLLAB_MAX_EDITORS - 1);

    assert.deepEqual(room.admit(false), {
      accepted: true,
      readOnly: false,
      full: false,
    });
  });

  test('編集できる人数が上限に達していれば、読み取り専用で受け付ける。', async () => {
    const room = await fill(COLLAB_MAX_EDITORS);

    assert.deepEqual(room.admit(false), {
      accepted: true,
      readOnly: true,
      full: true,
    });
  });

  test('読み取り専用の接続は、編集できる人数に数えない。', async () => {
    const room = await fill(COLLAB_MAX_EDITORS - 1, 10);

    assert.equal(room.admit(false).accepted, true);
    assert.equal((room.admit(false) as { readOnly: boolean }).readOnly, false);
  });

  test('認可の側が読み取り専用と指定した接続は、人数の上限の理由にしない。', async () => {
    const room = await fill(COLLAB_MAX_EDITORS);

    assert.deepEqual(room.admit(true), {
      accepted: true,
      readOnly: true,
      full: false,
    });
  });

  test('接続の総数が上限に達していれば、受け付けない。', async () => {
    const room = await fill(
      COLLAB_MAX_EDITORS,
      COLLAB_MAX_CONNECTIONS - COLLAB_MAX_EDITORS,
    );

    assert.deepEqual(room.admit(false), { accepted: false });
    assert.deepEqual(room.admit(true), { accepted: false });
  });

  test('人数の上限のために読み取り専用で加えた接続へは、同期の開始より先に、理由を通知する。', async () => {
    const { room } = await prepared();
    const viewer = createConnection('viewer', true);

    room.addConnection(viewer.connection, { fullReadOnly: true });
    const notices = viewer.sent
      .filter((message) => message[0] === MESSAGE_STATUS)
      .map(readStatus);

    assert.deepEqual(notices, [{ type: 'readonly', reason: 'full' }]);
    assert.equal(viewer.sent[0][0], MESSAGE_STATUS);
  });

  test('読み取り専用の接続の更新は、文書へ反映しない。', async () => {
    const { room } = await prepared('元');
    const viewer = createConnection('viewer', true);
    room.addConnection(viewer.connection, { fullReadOnly: true });
    const doc = new Y.Doc();
    doc.getText(COLLAB_TEXT_NAME).insert(0, '書き込み');
    const update = Y.encodeStateAsUpdate(doc);

    room.receive('viewer', encodeUpdateMessage(update));

    assert.equal(room.getText(), '元');
  });
});

describe('CollabRoomCore の保存', () => {
  test('未保存の更新がある場合だけ保存する。', async () => {
    const storage = createStore();
    const room = new CollabRoomCore(storage.store);
    await room.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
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
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: createSeedLoader('x').loadSeedText,
    });
    room.addConnection(createConnection('a').connection);
    const doc = new Y.Doc();
    doc.getText(COLLAB_TEXT_NAME).insert(0, '編集');
    room.receive('a', encodeUpdateMessage(Y.encodeStateAsUpdate(doc)));
    room.flush();

    const restored = new CollabRoomCore(createStore(storage.current()).store);
    await restored.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: createSeedLoader('使われない').loadSeedText,
    });

    assert.equal(restored.getText().includes('編集'), true);
  });

  test('確定した版を記録すると、保存され、同じ版での準備は作り直さない。', async () => {
    const storage = createStore();
    const room = new CollabRoomCore(storage.store);
    await room.prepare({
      documentId: 'doc1',
      contentKey: 'v1',
      loadSeedText: createSeedLoader('x').loadSeedText,
    });
    edit(room, 'x2');
    const request = room.beginCommit({ now: new Date() })!;

    room.markCommitted(request, committed('v2'));
    const seed = createSeedLoader('別');
    await room.prepare({
      documentId: 'doc1',
      contentKey: 'v2',
      loadSeedText: seed.loadSeedText,
    });

    assert.equal(storage.current().baseContentKey, 'v2');
    assert.equal(seed.state.calls, 0);
    assert.equal(room.getText(), 'x2');
  });
});

/** 確定の結果を作る。日時でない値を渡した場合は、その値を本文のキーとして扱う。 */
function committed(value = new Date().toISOString()) {
  const isTime = !Number.isNaN(Date.parse(value));
  return {
    updatedAt: isTime ? value : new Date().toISOString(),
    contentKey: isTime ? `key-${value}` : value,
  };
}

/** 部屋へ、1 つの接続からの本文の編集を送る。本文の末尾に文字列を足す。 */
function edit(room: CollabRoomCore, text: string): void {
  const doc = new Y.Doc();
  const connection = createConnection('editor');
  room.addConnection(connection.connection);
  handshake(room, 'editor', connection.sent, doc);
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin !== 'server')
      room.receive('editor', encodeUpdateMessage(update));
  });
  const content = doc.getText(COLLAB_TEXT_NAME);
  content.delete(0, content.length);
  content.insert(0, text);
  room.removeConnection('editor');
}

/** 題名と概要のメッセージを作る。 */
function metaMessage(payload: unknown): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_META);
  encoding.writeVarString(encoder, JSON.stringify(payload));
  return encoding.toUint8Array(encoder);
}

/** 種別だけを付けた、JSON でない題名と概要のメッセージを作る。 */
function rawMetaMessage(text: string): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_META);
  encoding.writeVarString(encoder, text);
  return encoding.toUint8Array(encoder);
}

/** 保存の状態の通知を読む。 */
function readStatus(message: Uint8Array): {
  type: string;
  [key: string]: unknown;
} {
  const decoder = decoding.createDecoder(message);
  assert.equal(decoding.readVarUint(decoder), MESSAGE_STATUS);
  return JSON.parse(decoding.readVarString(decoder));
}

/** 準備の済んだ部屋を作る。 */
async function prepared(text = '元') {
  const storage = createStore();
  const room = new CollabRoomCore(storage.store);
  await room.prepare({
    documentId: 'doc1',
    contentKey: 'v1',
    loadSeedText: createSeedLoader(text).loadSeedText,
  });
  return { room, storage };
}

describe('CollabRoomCore の確定', () => {
  test('編集が無い部屋は、確定する内容を持たない。', async () => {
    const { room } = await prepared();

    assert.equal(room.needsCommit(), false);
    assert.equal(room.beginCommit({ now: new Date() }), null);
  });

  test('編集すると、本文と基準の版を持つ確定の内容を作り、最初の確定ではリビジョンを残す。', async () => {
    const { room } = await prepared();

    edit(room, '新');
    const request = room.beginCommit({ now: new Date() })!;

    assert.equal(room.needsCommit(), true);
    assert.equal(request.documentId, 'doc1');
    assert.equal(request.baseContentKey, 'v1');
    assert.equal(request.markdown, '新');
    assert.equal(request.title, null);
    assert.equal(request.description, undefined);
    assert.equal(request.createRevision, true);
  });

  test('リビジョンは、前回から 15 分を過ぎるまで残さず、最後の接続が閉じた後の確定では必ず残す。', async () => {
    const { room } = await prepared();
    const start = new Date('2026-12-19T00:00:00.000Z');
    edit(room, '1');
    room.markCommitted(
      room.beginCommit({ now: start })!,
      committed(start.toISOString()),
    );

    edit(room, '2');
    const soon = room.beginCommit({ now: new Date(start.getTime() + 60_000) })!;
    room.markCommitted(soon, committed('v3'));
    edit(room, '3');
    const later = room.beginCommit({
      now: new Date(start.getTime() + REVISION_INTERVAL_MS),
    })!;
    edit(room, '4');
    const ended = room.beginCommit({ now: start, sessionEnd: true })!;

    assert.equal(soon.createRevision, false);
    assert.equal(later.createRevision, true);
    assert.equal(ended.createRevision, true);
  });

  test('確定の準備の後に編集があった場合は、未確定のまま残す。', async () => {
    const { room, storage } = await prepared();
    edit(room, '1');
    const request = room.beginCommit({ now: new Date() })!;

    edit(room, '2');
    room.markCommitted(request, committed('v2'));

    assert.equal(room.needsCommit(), true);
    assert.equal(storage.current().uncommitted, true);
    assert.equal(room.beginCommit({ now: new Date() })!.markdown, '2');
  });

  test('確定の記録で、接続へ保存の成功を知らせ、未確定の印と題名の保留を消す。', async () => {
    const { room, storage } = await prepared();
    const viewer = createConnection('viewer');
    room.addConnection(viewer.connection);
    room.receive('viewer', metaMessage({ title: '新題名', description: null }));
    const request = room.beginCommit({ now: new Date() })!;
    viewer.sent.length = 0;

    const result = committed();
    room.markCommitted(request, result);

    assert.deepEqual(readStatus(viewer.sent.at(-1)!), {
      type: 'saved',
      updatedAt: result.updatedAt,
      pending: false,
    });
    assert.equal(room.needsCommit(), false);
    assert.equal(storage.current().pendingMeta, null);
    assert.equal(storage.current().uncommitted, false);
  });

  test('題名と概要のメッセージで、確定の内容の題名と概要が決まる。', async () => {
    const { room } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);

    room.receive('writer', metaMessage({ title: '  新題名  ' }));
    room.receive('writer', metaMessage({ description: '概要' }));
    const request = room.beginCommit({ now: new Date() })!;

    assert.equal(request.title, '新題名');
    assert.equal(request.description, '概要');
  });

  test('入力の途中で起こり得る不正な題名と概要は、取り込まずに送信元へ通知し、接続は閉じない。', async () => {
    const { room } = await prepared();
    for (const payload of [
      { title: '' },
      { title: 'a'.repeat(MAX_TITLE_LENGTH + 1) },
      { description: 'a'.repeat(MAX_DESCRIPTION_LENGTH + 1) },
      { title: 1 },
      { description: 1 },
    ]) {
      const writer = createConnection('writer');
      room.addConnection(writer.connection);
      writer.sent.length = 0;

      room.receive('writer', metaMessage(payload));

      assert.equal(readStatus(writer.sent[0]!).reason, 'invalid');
      assert.equal(writer.closed.length, 0);
    }
    assert.equal(room.needsCommit(), false);
  });

  test('JSON でない題名と概要のメッセージは、接続を閉じる。', async () => {
    const { room } = await prepared();
    for (const message of [metaMessage([]), rawMetaMessage('壊れた')]) {
      const writer = createConnection('writer');
      room.addConnection(writer.connection);

      room.receive('writer', message);

      assert.equal(writer.closed[0]?.code, CLOSE_CODE_PROTOCOL_VIOLATION);
    }
  });

  test('同じ内容の題名と概要のメッセージを繰り返しても、編集の通し番号は進まない。', async () => {
    const { room } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);

    room.receive('writer', metaMessage({ title: '題名', description: '概要' }));
    const first = room.beginCommit({ now: new Date() })!;
    room.receive('writer', metaMessage({ title: '題名', description: '概要' }));
    const second = room.beginCommit({ now: new Date() })!;

    assert.equal(second.revision, first.revision);
  });

  test('概要を外す指定 (null) は、現状を保つ指定とは別に扱い、未確定にする。', async () => {
    const { room } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);

    room.receive('writer', metaMessage({ description: null }));

    assert.equal(room.needsCommit(), true);
    assert.equal(room.beginCommit({ now: new Date() })!.description, null);
  });

  test('未確定の編集が無いときの保存の要求には、現在の版の保存済みを返す。', async () => {
    const { room } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);
    writer.sent.length = 0;

    room.receive('writer', saveMessage());

    assert.deepEqual(readStatus(writer.sent[0]!), {
      type: 'saved',
      updatedAt: null,
      pending: false,
    });
  });

  test('読み取り専用の接続の、題名と保存の要求は、無視する。', async () => {
    const { room } = await prepared();
    const viewer = createConnection('viewer', true);
    room.addConnection(viewer.connection);

    room.receive('viewer', metaMessage({ title: '改ざん' }));
    room.receive('viewer', saveMessage());

    assert.equal(room.needsCommit(), false);
    assert.equal(room.hasSaveRequest(), false);
  });

  test('保存の要求は、未確定の編集がある間だけ有効で、確定に成功するまで消えず、リビジョンを残す。', async () => {
    const { room } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);

    room.receive('writer', saveMessage());
    assert.equal(room.hasSaveRequest(), false);
    edit(room, '新');
    room.receive('writer', saveMessage());
    const first = room.beginCommit({ now: new Date() })!;
    room.markCommitted(first, committed(new Date().toISOString()));
    edit(room, '再び');
    const second = room.beginCommit({ now: new Date() })!;

    assert.equal(first.createRevision, true);
    assert.equal(room.hasSaveRequest(), false);
    assert.equal(second.createRevision, false);
  });

  test('確定に失敗した場合は、保存の要求が残り、次の確定でリビジョンを残す。', async () => {
    const { room } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);
    edit(room, '1');
    room.markCommitted(room.beginCommit({ now: new Date() })!, committed('v2'));
    edit(room, '2');
    room.receive('writer', saveMessage());

    room.beginCommit({ now: new Date() });

    assert.equal(room.hasSaveRequest(), true);
    assert.equal(room.beginCommit({ now: new Date() })!.createRevision, true);
  });

  test('確定の最中に部屋が捨てられた場合は、遅れた記録を無視する。', async () => {
    const { room, storage } = await prepared();
    edit(room, '新');
    const request = room.beginCommit({ now: new Date() })!;

    room.discard(CLOSE_CODE_DOCUMENT_CHANGED, '文書が更新されました。');
    room.markCommitted(request, committed('v2'));

    assert.equal(storage.current().baseContentKey, null);
    assert.equal(room.isReady(), false);
  });

  test('休止から復帰しても、保存の要求は残り、次の確定でリビジョンを残す。', async () => {
    const { room, storage } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);
    edit(room, '1');
    room.markCommitted(
      room.beginCommit({ now: new Date() })!,
      committed(new Date().toISOString()),
    );
    edit(room, '2');
    room.receive('writer', saveMessage());
    room.flush();

    const revived = new CollabRoomCore(storage.store);
    revived.restore();

    assert.equal(revived.hasSaveRequest(), true);
    assert.equal(
      revived.beginCommit({ now: new Date() })!.createRevision,
      true,
    );
  });

  test('空の概要は、概要なしとして扱う。', async () => {
    const { room } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);

    room.receive('writer', metaMessage({ description: '   ' }));

    assert.equal(room.beginCommit({ now: new Date() })!.description, null);
  });

  test('保存の失敗を、接続へ知らせる。', async () => {
    const { room } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);
    writer.sent.length = 0;

    edit(room, '新');
    writer.sent.length = 0;
    room.reportCommitFailure(room.beginCommit({ now: new Date() })!, {
      type: 'error',
      reason: 'quota',
      message: '容量',
    });

    assert.deepEqual(readStatus(writer.sent[0]!), {
      type: 'error',
      reason: 'quota',
      message: '容量',
    });
  });

  test('休止から復帰しても、未確定の編集と題名と文書の識別子を引き継ぐ。', async () => {
    const { room, storage } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);
    room.receive('writer', metaMessage({ title: '題名' }));
    edit(room, '新');
    room.flush();

    const revived = new CollabRoomCore(storage.store);
    revived.restore();
    const request = revived.beginCommit({ now: new Date() })!;

    assert.equal(request.documentId, 'doc1');
    assert.equal(request.markdown, '新');
    assert.equal(request.title, '題名');
  });

  test('部屋を捨てると、接続を指定の Close Code で閉じ、保存済みの状態も消す。', async () => {
    const { room, storage } = await prepared();
    const writer = createConnection('writer');
    room.addConnection(writer.connection);
    edit(room, '新');

    room.discard(CLOSE_CODE_DOCUMENT_CHANGED, '文書が更新されました。');

    assert.equal(writer.closed[0]?.code, CLOSE_CODE_DOCUMENT_CHANGED);
    assert.equal(room.isReady(), false);
    assert.equal(room.connectionCount(), 0);
    assert.equal(storage.current().state, null);
    assert.equal(room.needsCommit(), false);
  });
});

/** 版を残す保存の要求のメッセージを作る。 */
function saveMessage(): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SAVE);
  return encoding.toUint8Array(encoder);
}
