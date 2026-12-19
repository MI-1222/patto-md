/**
 * 同時編集の同期の中核 (`CollabSync`、`AwarenessRelay`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  AwarenessRelay,
  COLLAB_TEXT_NAME,
  CollabProtocolError,
  CollabSync,
  MAX_COLLAB_MESSAGE_BYTES,
  MAX_COLLAB_TEXT_LENGTH,
  MESSAGE_AWARENESS,
  MESSAGE_SYNC,
  encodeUpdateMessage,
} from '../src/collab/sync.ts';

/** クライアントを模す、Yjs の文書とサーバーとのやり取り。 */
function createClient(
  sync: CollabSync,
  connectionId: string,
  readOnly = false,
) {
  const doc = new Y.Doc();
  /** サーバーへ送ったメッセージ。 */
  const sentUpdates: Uint8Array[] = [];

  /** サーバーからのメッセージを取り込む。 */
  function deliver(message: Uint8Array): Uint8Array[] {
    const decoder = decoding.createDecoder(message);
    const type = decoding.readVarUint(decoder);
    const replies: Uint8Array[] = [];
    if (type === MESSAGE_SYNC) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.readSyncMessage(decoder, encoder, doc, 'server');
      if (encoding.length(encoder) > 1) {
        replies.push(encoding.toUint8Array(encoder));
      }
    }
    return replies;
  }

  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === 'server') return;
    const message = encodeUpdateMessage(update);
    sentUpdates.push(message);
    const result = sync.receive(connectionId, message, { readOnly });
    for (const broadcast of result.broadcasts) deliver(broadcast);
  });

  /** 接続して、同期の往復を済ませる。 */
  function connect() {
    for (const message of sync.greeting()) {
      for (const reply of deliver(message)) {
        const result = sync.receive(connectionId, reply, { readOnly });
        for (const back of result.replies) deliver(back);
      }
    }
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, doc);
    const result = sync.receive(connectionId, encoding.toUint8Array(encoder), {
      readOnly,
    });
    for (const reply of result.replies) deliver(reply);
  }

  return { doc, connect, deliver, sentUpdates };
}

/** awareness の更新を作る。 */
function awarenessUpdate(
  items: Array<{ clientId: number; clock: number; state: unknown }>,
): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, items.length);
  for (const item of items) {
    encoding.writeVarUint(encoder, item.clientId);
    encoding.writeVarUint(encoder, item.clock);
    encoding.writeVarString(encoder, JSON.stringify(item.state));
  }
  return encoding.toUint8Array(encoder);
}

/** awareness の更新を読み取る。 */
function readAwareness(update: Uint8Array) {
  const decoder = decoding.createDecoder(update);
  const count = decoding.readVarUint(decoder);
  return Array.from({ length: count }, () => ({
    clientId: decoding.readVarUint(decoder),
    clock: decoding.readVarUint(decoder),
    state: JSON.parse(decoding.readVarString(decoder)) as unknown,
  }));
}

describe('CollabSync の本文', () => {
  test('空の文書に初期の本文を投入し、CRLF と CR を LF に揃える。', () => {
    const sync = new CollabSync();

    assert.equal(sync.isEmpty(), true);
    assert.equal(sync.seed('一行目\r\n二行目\r三行目'), true);

    assert.equal(sync.getText(), '一行目\n二行目\n三行目');
    assert.equal(sync.isEmpty(), false);
  });

  test('空でない文書への初期の本文の投入は、何もしない。', () => {
    const sync = new CollabSync();
    sync.seed('最初');

    assert.equal(sync.seed('二度目'), false);
    assert.equal(sync.getText(), '最初');
  });

  test('空の本文を投入しても、再投入はされない。', () => {
    const sync = new CollabSync();
    sync.seed('');

    assert.equal(sync.getText(), '');
    assert.equal(sync.isEmpty(), false);
    assert.equal(sync.seed('あとから'), false);
    assert.equal(sync.getText(), '');
  });

  test('上限を超える初期の本文は、CollabProtocolError を投げ、投入済みにしない。', () => {
    const sync = new CollabSync();

    assert.throws(
      () => sync.seed('x'.repeat(MAX_COLLAB_TEXT_LENGTH + 1)),
      CollabProtocolError,
    );
    assert.equal(sync.isEmpty(), true);
  });

  test('投入済みの印を引き継ぐと、復元した空の文書へ再投入しない。', () => {
    const original = new CollabSync();
    original.seed('');

    const restored = new CollabSync(
      original.encodeState(),
      original.hasSeeded(),
    );

    assert.equal(restored.seed('別の本文'), false);
    assert.equal(restored.getText(), '');
  });

  test('保存した状態から復元すると、同じ本文になる。', () => {
    const original = new CollabSync();
    original.seed('保存する本文');

    const restored = new CollabSync(original.encodeState());

    assert.equal(restored.getText(), '保存する本文');
    assert.equal(restored.isEmpty(), false);
  });
});

describe('CollabSync の同期', () => {
  test('接続した新しいクライアントが、サーバーの本文を受け取る。', () => {
    const sync = new CollabSync();
    sync.seed('サーバーの本文');
    const client = createClient(sync, 'a');

    client.connect();

    assert.equal(
      client.doc.getText(COLLAB_TEXT_NAME).toString(),
      'サーバーの本文',
    );
  });

  test('クライアントの編集が、サーバーと他のクライアントに届く。', () => {
    const sync = new CollabSync();
    sync.seed('A');
    const alice = createClient(sync, 'alice');
    const bob = createClient(sync, 'bob');
    alice.connect();
    bob.connect();
    sync.onUpdate((update, origin) => {
      for (const target of [alice, bob]) {
        if (origin !== (target === alice ? 'alice' : 'bob')) {
          target.deliver(encodeUpdateMessage(update));
        }
      }
    });

    alice.doc.getText(COLLAB_TEXT_NAME).insert(1, 'B');

    assert.equal(sync.getText(), 'AB');
    assert.equal(bob.doc.getText(COLLAB_TEXT_NAME).toString(), 'AB');
  });

  test('読み取り専用の接続の更新は、本文に取り込まず、捨てたことを結果で知らせる。', () => {
    const sync = new CollabSync();
    sync.seed('元');
    const viewer = createClient(sync, 'viewer', true);
    viewer.connect();

    viewer.doc.getText(COLLAB_TEXT_NAME).insert(1, '不正');
    const result = sync.receive('viewer', viewer.sentUpdates.at(-1)!, {
      readOnly: true,
    });

    assert.equal(sync.getText(), '元');
    assert.equal(result.rejectedWrite, true);
    assert.equal(result.changedDocument, false);
  });

  test('読み取り専用の接続でも、同期の開始 (step 1) には返信する。', () => {
    const sync = new CollabSync();
    sync.seed('本文');
    const viewer = createClient(sync, 'viewer', true);

    viewer.connect();

    assert.equal(viewer.doc.getText(COLLAB_TEXT_NAME).toString(), '本文');
  });

  test('更新の取り込み元の接続の識別子を、購読者へ渡す。', () => {
    const sync = new CollabSync();
    const origins: unknown[] = [];
    sync.onUpdate((_update, origin) => origins.push(origin));
    const client = createClient(sync, 'conn-1');
    client.connect();

    client.doc.getText(COLLAB_TEXT_NAME).insert(0, 'x');

    assert.deepEqual(origins, ['conn-1']);
  });

  test('壊れたメッセージと未知の種別は、例外を投げる。', () => {
    const sync = new CollabSync();
    const unknownType = encoding.createEncoder();
    encoding.writeVarUint(unknownType, 99);

    assert.throws(
      () =>
        sync.receive('a', encoding.toUint8Array(unknownType), {
          readOnly: false,
        }),
      CollabProtocolError,
    );
    assert.throws(
      () =>
        sync.receive('a', new Uint8Array([MESSAGE_SYNC]), { readOnly: false }),
      CollabProtocolError,
    );
    assert.throws(
      () =>
        sync.receive('a', new Uint8Array([MESSAGE_SYNC, 9, 0]), {
          readOnly: false,
        }),
      CollabProtocolError,
    );
  });

  test('同じ編集を二重に受け取っても、本文は変わらない。', () => {
    const sync = new CollabSync();
    sync.seed('x');
    const client = createClient(sync, 'a');
    client.connect();
    client.doc.getText(COLLAB_TEXT_NAME).insert(1, 'y');
    const message = client.sentUpdates.at(-1)!;

    sync.receive('a', message, { readOnly: false });

    assert.equal(sync.getText(), 'xy');
  });
});

describe('AwarenessRelay', () => {
  test('更新を取り込み、中継する更新と、全体の状態を返す。', () => {
    const relay = new AwarenessRelay();

    const relayed = relay.apply(
      awarenessUpdate([{ clientId: 1, clock: 1, state: { name: 'A' } }]),
      'conn-a',
    );

    assert.deepEqual(readAwareness(relayed!), [
      { clientId: 1, clock: 1, state: { name: 'A' } },
    ]);
    assert.deepEqual(readAwareness(relay.snapshot()!), [
      { clientId: 1, clock: 1, state: { name: 'A' } },
    ]);
  });

  test('時計が古い、または同じ更新は、取り込まない。', () => {
    const relay = new AwarenessRelay();
    relay.apply(
      awarenessUpdate([{ clientId: 1, clock: 5, state: { v: 'new' } }]),
      'a',
    );

    const stale = relay.apply(
      awarenessUpdate([{ clientId: 1, clock: 5, state: { v: 'same' } }]),
      'a',
    );

    assert.equal(stale, null);
    assert.deepEqual(readAwareness(relay.snapshot()!)[0].state, { v: 'new' });
  });

  test('退出済みのクライアントは、時計が古くても、再接続の状態で置き換える。', () => {
    const relay = new AwarenessRelay();
    relay.apply(awarenessUpdate([{ clientId: 1, clock: 5, state: {} }]), 'a');
    relay.release('a');

    const rejoined = relay.apply(
      awarenessUpdate([{ clientId: 1, clock: 5, state: { name: 'A' } }]),
      'b',
    );

    assert.notEqual(rejoined, null);
    assert.deepEqual(readAwareness(relay.snapshot()!)[0].state, { name: 'A' });
  });

  test('同じクライアントの識別子で別の接続から更新が届くと、持ち主を付け替え、旧い接続の退出で消さない。', () => {
    const relay = new AwarenessRelay();
    relay.apply(
      awarenessUpdate([{ clientId: 1, clock: 1, state: { v: 'old' } }]),
      'old-conn',
    );

    const moved = relay.apply(
      awarenessUpdate([{ clientId: 1, clock: 2, state: { v: 'new' } }]),
      'new-conn',
    );
    const farewell = relay.release('old-conn');

    assert.notEqual(moved, null);
    assert.equal(farewell, null);
    assert.deepEqual(readAwareness(relay.snapshot()!)[0].state, { v: 'new' });
  });

  test('退出を知らせたクライアントは、接続のクライアント数の枠を使わない。', () => {
    const relay = new AwarenessRelay();
    for (let index = 0; index < 20; index += 1) {
      relay.apply(
        awarenessUpdate([{ clientId: 500 + index, clock: 1, state: {} }]),
        'a',
      );
      relay.apply(
        awarenessUpdate([{ clientId: 500 + index, clock: 2, state: null }]),
        'a',
      );
    }

    const next = relay.apply(
      awarenessUpdate([{ clientId: 999, clock: 1, state: {} }]),
      'a',
    );

    assert.notEqual(next, null);
  });

  test('大きすぎる状態と、1 接続のクライアント数の上限を超える分は、捨てる。', () => {
    const relay = new AwarenessRelay();
    const tooLarge = relay.apply(
      awarenessUpdate([
        { clientId: 1, clock: 1, state: { v: 'x'.repeat(5000) } },
      ]),
      'a',
    );
    const many = relay.apply(
      awarenessUpdate(
        Array.from({ length: 12 }, (_, index) => ({
          clientId: 100 + index,
          clock: 1,
          state: { index },
        })),
      ),
      'b',
    );

    assert.equal(tooLarge, null);
    assert.equal(readAwareness(many!).length, 8);
  });

  test('接続が閉じると、その接続のクライアントの退出を知らせ、全体の状態から外す。', () => {
    const relay = new AwarenessRelay();
    relay.apply(
      awarenessUpdate([
        { clientId: 1, clock: 3, state: {} },
        { clientId: 2, clock: 1, state: {} },
      ]),
      'conn-a',
    );
    relay.apply(
      awarenessUpdate([{ clientId: 3, clock: 1, state: {} }]),
      'conn-b',
    );

    const removal = relay.release('conn-a');

    assert.deepEqual(
      readAwareness(removal!).map((item) => [
        item.clientId,
        item.clock,
        item.state,
      ]),
      [
        [1, 4, null],
        [2, 2, null],
      ],
    );
    assert.deepEqual(
      readAwareness(relay.snapshot()!).map((item) => item.clientId),
      [3],
    );
  });

  test('クライアントを持たない接続の退出は、`null` を返す。全員が退出した全体の状態は `null`。', () => {
    const relay = new AwarenessRelay();
    assert.equal(relay.release('none'), null);
    relay.apply(awarenessUpdate([{ clientId: 1, clock: 1, state: {} }]), 'a');
    relay.release('a');

    assert.equal(relay.snapshot(), null);
  });

  test('壊れた更新は、例外を投げ、読み取れた分も反映しない。', () => {
    const relay = new AwarenessRelay();
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, 2);
    encoding.writeVarUint(encoder, 1);
    encoding.writeVarUint(encoder, 1);
    encoding.writeVarString(encoder, '{}');
    encoding.writeVarUint(encoder, 2);

    assert.throws(() => relay.apply(encoding.toUint8Array(encoder), 'a'));
    assert.equal(relay.snapshot(), null);
    assert.equal(relay.release('a'), null);
  });
});

describe('CollabSync の awareness', () => {
  test('awareness のメッセージを他の接続へ中継し、接続の終了で退出を知らせる。', () => {
    const sync = new CollabSync();
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      message,
      awarenessUpdate([{ clientId: 7, clock: 1, state: { name: 'A' } }]),
    );

    const result = sync.receive('a', encoding.toUint8Array(message), {
      readOnly: false,
    });
    const farewell = sync.disconnect('a');

    assert.equal(result.broadcasts.length, 1);
    assert.equal(farewell.length, 1);
    assert.equal(sync.greeting().length, 1);
  });

  test('読み取り専用の接続の awareness は、受け付けない。', () => {
    const sync = new CollabSync();
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      message,
      awarenessUpdate([{ clientId: 7, clock: 1, state: {} }]),
    );

    const result = sync.receive('v', encoding.toUint8Array(message), {
      readOnly: true,
    });

    assert.deepEqual(result.broadcasts, []);
  });
});

describe('CollabSync の操作の判定', () => {
  /** awareness のメッセージを作る。 */
  function awarenessMessage(clock: number, state: unknown): Uint8Array {
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      message,
      awarenessUpdate([{ clientId: 7, clock, state }]),
    );
    return encoding.toUint8Array(message);
  }

  test('awareness の指紋は、状態が同じなら時計が進んでも同じで、状態が変われば変わる。', () => {
    const sync = new CollabSync();
    const options = { readOnly: false };

    const first = sync.receive(
      'a',
      awarenessMessage(1, { cursor: 1 }),
      options,
    );
    const keepalive = sync.receive(
      'a',
      awarenessMessage(2, { cursor: 1 }),
      options,
    );
    const moved = sync.receive(
      'a',
      awarenessMessage(3, { cursor: 5 }),
      options,
    );

    assert.notEqual(first.awarenessFingerprint, null);
    assert.equal(keepalive.awarenessFingerprint, first.awarenessFingerprint);
    assert.notEqual(moved.awarenessFingerprint, first.awarenessFingerprint);
    assert.equal(first.activity, false);
  });

  test('指紋は、中継の状態に依らず、新しい部屋でも同じ内容から同じ値になる。', () => {
    const options = { readOnly: false };
    const message = awarenessMessage(7, { cursor: 3 });

    const a = new CollabSync().receive('a', message, options);
    const b = new CollabSync().receive('b', message, options);

    assert.equal(a.awarenessFingerprint, b.awarenessFingerprint);
  });

  test('awareness 以外のメッセージは、指紋を持たない。', () => {
    const sync = new CollabSync();
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(message, new Y.Doc());

    const result = sync.receive('a', encoding.toUint8Array(message), {
      readOnly: false,
    });

    assert.equal(result.awarenessFingerprint, null);
  });

  test('同期のメッセージは操作とし、読み取り専用の接続のメッセージは操作としない。', () => {
    const sync = new CollabSync();
    const message = encoding.createEncoder();
    encoding.writeVarUint(message, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(message, new Y.Doc());
    const data = encoding.toUint8Array(message);

    assert.equal(sync.receive('a', data, { readOnly: false }).activity, true);
    assert.equal(sync.receive('v', data, { readOnly: true }).activity, false);
  });
});

describe('CollabSync の上限', () => {
  test('大きさの上限を超えるメッセージは、CollabProtocolError を投げる。', () => {
    const sync = new CollabSync();

    assert.throws(
      () =>
        sync.receive('a', new Uint8Array(MAX_COLLAB_MESSAGE_BYTES + 1), {
          readOnly: false,
        }),
      CollabProtocolError,
    );
  });

  test('本文が上限を超える更新は、取り込む前に CollabProtocolError で断り、本文を変えない。', () => {
    const sync = new CollabSync();
    sync.seed('x'.repeat(MAX_COLLAB_TEXT_LENGTH - 10));
    const updates: Uint8Array[] = [];
    sync.onUpdate((update) => updates.push(update));
    const source = new Y.Doc();
    source.getText(COLLAB_TEXT_NAME).insert(0, 'a'.repeat(100));
    const message = encodeUpdateMessage(Y.encodeStateAsUpdate(source));

    assert.throws(
      () => sync.receive('a', message, { readOnly: false }),
      CollabProtocolError,
    );
    assert.equal(sync.getText().length, MAX_COLLAB_TEXT_LENGTH - 10);
    assert.deepEqual(updates, []);
  });

  test('上限の近くでも、収まる更新は取り込む。', () => {
    const sync = new CollabSync();
    sync.seed('x'.repeat(MAX_COLLAB_TEXT_LENGTH - 100));
    const source = new Y.Doc();
    source.getText(COLLAB_TEXT_NAME).insert(0, 'a'.repeat(100));
    const message = encodeUpdateMessage(Y.encodeStateAsUpdate(source));

    sync.receive('a', message, { readOnly: false });

    assert.equal(sync.getText().length, MAX_COLLAB_TEXT_LENGTH);
  });

  test('本文以外の型への書き込みは、CollabProtocolError を投げる。', () => {
    const sync = new CollabSync();
    const source = new Y.Doc();
    source.getMap('junk').set('k', 'v');
    const message = encodeUpdateMessage(Y.encodeStateAsUpdate(source));

    assert.throws(
      () => sync.receive('a', message, { readOnly: false }),
      CollabProtocolError,
    );
    assert.equal(sync.doc.share.size, 0);
  });

  test('文字列と削除の印以外の内容 (型の入れ子、埋め込み、任意の値) を含む更新は、CollabProtocolError を投げる。', () => {
    const sync = new CollabSync();
    const nested = new Y.Doc();
    nested.getText(COLLAB_TEXT_NAME).insertEmbed(0, { image: 'x' });
    const typed = new Y.Doc();
    typed
      .getText(COLLAB_TEXT_NAME)
      .applyDelta([{ insert: 'a', attributes: { bold: true } }]);

    for (const source of [nested, typed]) {
      assert.throws(
        () =>
          sync.receive(
            'a',
            encodeUpdateMessage(Y.encodeStateAsUpdate(source)),
            {
              readOnly: false,
            },
          ),
        CollabProtocolError,
      );
    }
    assert.equal(sync.getText(), '');
  });

  test('依存する更新が足りない更新は、CollabProtocolError を投げ、保留を捨てて、以後の更新を妨げない。', () => {
    const sync = new CollabSync();
    const source = new Y.Doc();
    const text = source.getText(COLLAB_TEXT_NAME);
    text.insert(0, 'a');
    const first = Y.encodeStateAsUpdate(source);
    const mark = Y.encodeStateVector(source);
    text.insert(1, 'b');
    const second = Y.encodeStateAsUpdate(source, mark);
    assert.ok(first.byteLength > 0);

    assert.throws(
      () => sync.receive('a', encodeUpdateMessage(second), { readOnly: false }),
      CollabProtocolError,
    );
    assert.equal(sync.doc.store.pendingStructs, null);
    sync.receive('a', encodeUpdateMessage(first), { readOnly: false });
    assert.equal(sync.getText(), 'a');
  });

  test('未知の種別と壊れたメッセージも、CollabProtocolError で揃える。', () => {
    const sync = new CollabSync();

    assert.throws(
      () => sync.receive('a', new Uint8Array([9]), { readOnly: false }),
      CollabProtocolError,
    );
    assert.throws(
      () => sync.receive('a', new Uint8Array([]), { readOnly: false }),
      CollabProtocolError,
    );
  });

  test('読み取り専用の接続の大きすぎる本文の更新は、取り込まずに無視する。', () => {
    const sync = new CollabSync();
    const source = new Y.Doc();
    source
      .getText(COLLAB_TEXT_NAME)
      .insert(0, 'a'.repeat(MAX_COLLAB_TEXT_LENGTH + 1));
    const message = encodeUpdateMessage(Y.encodeStateAsUpdate(source));

    sync.receive('v', message, { readOnly: true });

    assert.equal(sync.getText(), '');
  });
});

describe('AwarenessRelay の検査', () => {
  test('JSON として解釈できない状態と、オブジェクトでも null でもない状態は、中継しない。', () => {
    const relay = new AwarenessRelay();
    const encode = (state: string) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarUint(encoder, 1);
      encoding.writeVarString(encoder, state);
      return encoding.toUint8Array(encoder);
    };

    for (const state of ['{{{', '"文字列"', '12', '[1]', 'undefined']) {
      assert.equal(relay.apply(encode(state), 'a'), null, state);
    }
    assert.notEqual(relay.apply(encode('{"name":"A"}'), 'a'), null);
  });

  test('採用されなかった項目は、接続のクライアント数の枠を使わない。', () => {
    const relay = new AwarenessRelay();
    relay.apply(awarenessUpdate([{ clientId: 1, clock: 5, state: {} }]), 'a');
    const stale = Array.from({ length: 10 }, (_, index) => ({
      clientId: 1,
      clock: index,
      state: {},
    }));
    relay.apply(awarenessUpdate(stale), 'a');

    const next = relay.apply(
      awarenessUpdate([{ clientId: 2, clock: 1, state: {} }]),
      'a',
    );

    assert.notEqual(next, null);
  });

  test('退出済みの項目は、上限を超えた分を古い順に捨てる。', () => {
    const relay = new AwarenessRelay();
    for (let index = 0; index < 300; index += 1) {
      relay.apply(
        awarenessUpdate([{ clientId: 1000 + index, clock: 1, state: {} }]),
        `c${index}`,
      );
      relay.release(`c${index}`);
    }

    assert.equal(relay.snapshot(), null);
    assert.equal(relay.size() <= 256, true);
  });
});

describe('CollabSync の awareness の指紋の取り込み', () => {
  /** awareness のメッセージを作る。 */
  function message(
    items: Array<{ clientId: number; clock: number; state: unknown }>,
  ): Uint8Array {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(encoder, awarenessUpdate(items));
    return encoding.toUint8Array(encoder);
  }

  test('時計が古く取り込まれなかった項目は、指紋を持たず、操作にしない。', () => {
    const sync = new CollabSync();
    const options = { readOnly: false };
    sync.receive(
      'a',
      message([{ clientId: 7, clock: 5, state: { c: 1 } }]),
      options,
    );

    const stale = sync.receive(
      'a',
      message([{ clientId: 7, clock: 1, state: { c: 2 } }]),
      options,
    );

    assert.equal(stale.awarenessFingerprint, null);
  });

  test('項目の数が違う内容は、別の指紋になる。', () => {
    const options = { readOnly: false };
    const one = new CollabSync().receive(
      'a',
      message([{ clientId: 1, clock: 1, state: { k: 'a' } }]),
      options,
    );
    const two = new CollabSync().receive(
      'a',
      message([
        { clientId: 1, clock: 1, state: { k: 'a' } },
        { clientId: 2, clock: 1, state: { k: 'b' } },
      ]),
      options,
    );

    assert.notEqual(one.awarenessFingerprint, null);
    assert.notEqual(one.awarenessFingerprint, two.awarenessFingerprint);
  });
});
