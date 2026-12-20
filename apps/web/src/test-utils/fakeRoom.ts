/**
 * 接続のテスト用の、疑似の部屋と `WebSocket`。
 *
 * 部屋の側も `y-protocols` で同期を行う。API の部屋と同じく、接続の直後に同期の開始 (step 1) を送り、
 * 受け取った更新と awareness を他の接続へ中継する。
 */

import {
  COLLAB_MESSAGE_AWARENESS,
  COLLAB_MESSAGE_SYNC,
} from '@patto-md/shared';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import type { WebSocketLike } from '../lib/collab/connection';
import {
  encodeAwarenessMessage,
  encodeUpdateMessage,
} from '../lib/collab/messages';

/** 疑似の `WebSocket`。送受信は、マイクロタスクで非同期にする。 */
export class FakeSocket implements WebSocketLike {
  binaryType = 'blob';
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason?: string }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  /** クライアントが送ったメッセージ (種別つき) の記録。 */
  readonly sent: Uint8Array[] = [];
  /** `close` で指定された Close Code。 */
  closedWith: number | null = null;

  constructor(
    readonly url: string,
    private readonly room: FakeRoom,
  ) {
    queueMicrotask(() => {
      if (this.readyState !== 0) {
        return;
      }
      this.readyState = 1;
      this.onopen?.({});
      this.room.attach(this);
    });
  }

  send(data: Uint8Array): void {
    this.sent.push(data);
    queueMicrotask(() => this.room.receive(this, data));
  }

  close(code?: number): void {
    if (this.readyState === 3) {
      return;
    }
    this.closedWith = code ?? 1000;
    this.readyState = 3;
    this.room.detach(this);
    // 本物の `WebSocket` と同じく、閉鎖の後に `onclose` が呼ばれる。
    queueMicrotask(() => this.onclose?.({ code: code ?? 1005 }));
  }

  /** 部屋からのメッセージを届ける。 */
  deliver(data: Uint8Array): void {
    queueMicrotask(() => {
      if (this.readyState === 1) {
        this.onmessage?.({ data: data.slice().buffer });
      }
    });
  }

  /** 部屋の側から接続を閉じる。 */
  closeFromServer(code: number): void {
    this.readyState = 3;
    this.room.detach(this);
    queueMicrotask(() => this.onclose?.({ code }));
  }
}

/** 疑似の部屋。 */
export class FakeRoom {
  readonly doc = new Y.Doc();
  readonly sockets = new Set<FakeSocket>();
  /** 作った接続の履歴。 */
  readonly created: FakeSocket[] = [];
  /** 部屋が持つ awareness。接続の直後に、全体を新しい接続へ渡す。 */
  private readonly awareness = new awarenessProtocol.Awareness(new Y.Doc());

  constructor(initialText = '') {
    this.awareness.setLocalState(null);
    if (initialText) {
      this.doc.getText('content').insert(0, initialText);
    }
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      for (const socket of this.sockets) {
        if (socket !== origin) {
          socket.deliver(encodeUpdateMessage(update));
        }
      }
    });
  }

  /** 接続を作る。 */
  createSocket = (url: string): FakeSocket => {
    const socket = new FakeSocket(url, this);
    this.created.push(socket);
    return socket;
  };

  /** 接続が開いた直後に、同期の開始を送る。 */
  attach(socket: FakeSocket): void {
    this.sockets.add(socket);
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, COLLAB_MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    socket.deliver(encoding.toUint8Array(encoder));
    const clients = [...this.awareness.getStates().keys()];
    if (clients.length > 0) {
      socket.deliver(
        encodeAwarenessMessage(
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, clients),
        ),
      );
    }
  }

  detach(socket: FakeSocket): void {
    this.sockets.delete(socket);
  }

  /** 接続からのメッセージを処理する。 */
  receive(socket: FakeSocket, data: Uint8Array): void {
    const decoder = decoding.createDecoder(data);
    const type = decoding.readVarUint(decoder);
    if (type === COLLAB_MESSAGE_SYNC) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, COLLAB_MESSAGE_SYNC);
      syncProtocol.readSyncMessage(decoder, encoder, this.doc, socket);
      if (encoding.length(encoder) > 1) {
        socket.deliver(encoding.toUint8Array(encoder));
      }
    } else if (type === COLLAB_MESSAGE_AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(
        this.awareness,
        decoding.readVarUint8Array(decoder),
        socket,
      );
      for (const other of this.sockets) {
        if (other !== socket) {
          other.deliver(data);
        }
      }
    }
  }

  /** 本文。 */
  get text(): string {
    return this.doc.getText('content').toString();
  }
}

/**
 * メッセージの種別を読む。
 *
 * @param data - メッセージのバイト列。
 * @returns 種別の番号。
 */
export function peekMessageType(data: Uint8Array): number {
  return decoding.readVarUint(decoding.createDecoder(data));
}
