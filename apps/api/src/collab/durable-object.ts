/**
 * 文書ごとの同時編集の部屋を持つ Durable Object。
 *
 * WebSocket Hibernation を使う。接続が静かな間は、メモリから退いて実行時間を消費しない。
 * 復帰すると、保存済みの状態 (`room_state`) から部屋を復元し、続いている接続を戻す。
 * 認可は、この Object の前段 (API の Worker) が済ませる。この Object は、束縛 (`COLLAB_ROOM`) 経由でしか呼べない。
 *
 * `cloudflare:workers` の `DurableObject` を継承せず、グローバルの型 (`DurableObject`) を実装する。
 * 継承すると、Node.js の単体テストが `src/index.ts` を読み込めなくなるためである。
 */

import { CollabRoomCore, type RoomConnection } from './room.ts';
import { createSqlRoomStore } from './sql-store.ts';

/** API の Worker が付ける、文書の識別子のヘッダー。 */
export const COLLAB_DOCUMENT_ID_HEADER = 'x-collab-document-id';

/** API の Worker が付ける、文書の現在の `updated_at` のヘッダー。 */
export const COLLAB_BASE_UPDATED_AT_HEADER = 'x-collab-base-updated-at';

/** API の Worker が付ける、初期の本文を読む R2 のキーのヘッダー。 */
export const COLLAB_CONTENT_KEY_HEADER = 'x-collab-content-key';

/** API の Worker が付ける、読み取り専用の接続かを表すヘッダー。値が `1` なら読み取り専用。 */
export const COLLAB_READ_ONLY_HEADER = 'x-collab-read-only';

/** 部屋の準備が済んでいない接続を閉じるときの Close Code。クライアントは、再接続する。 */
export const CLOSE_CODE_ROOM_NOT_READY = 4500;

/** 本文の更新を、保存先 (SQLite) へ書くまでの待ち時間 (ミリ秒)。この間だけ、休止が遅れる。 */
const FLUSH_DELAY_MS = 5_000;

/** 休止の間も、接続ごとに保つ情報。`serializeAttachment` で WebSocket に結びつける。 */
interface ConnectionAttachment {
  id: string;
  readOnly: boolean;
}

/** この Object が使う、環境のバインディング。 */
interface CollabRoomEnv {
  BUCKET: R2Bucket;
}

/** 文書ごとの同時編集の部屋。 */
export class CollabRoom implements DurableObject {
  private readonly ctx: DurableObjectState;
  private readonly env: CollabRoomEnv;
  private readonly core: CollabRoomCore;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * 保存済みの状態の復元と、休止前から続く接続の復帰を行う。
   *
   * @param ctx - Durable Object の状態。
   * @param env - 環境のバインディング。
   */
  constructor(ctx: DurableObjectState, env: CollabRoomEnv) {
    this.ctx = ctx;
    this.env = env;
    this.core = new CollabRoomCore(
      createSqlRoomStore({
        sql: ctx.storage.sql,
        transaction: (callback) => ctx.storage.transactionSync(callback),
      }),
    );
    ctx.blockConcurrencyWhile(async () => {
      this.core.restore();
      for (const socket of ctx.getWebSockets()) {
        const connection = this.toConnection(socket);
        if (connection) {
          this.core.attachExisting(connection);
        } else {
          socket.close(CLOSE_CODE_ROOM_NOT_READY, '接続の情報がありません。');
        }
      }
    });
    // クライアントの生存確認を、Object を起こさずに返す。
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  /**
   * WebSocket の接続を受ける。
   *
   * @param request - API の Worker が認可の後に渡した、昇格の要求。
   * @returns 昇格の応答。昇格の要求でない場合は 426、文書の情報が不足している場合は 400、準備に失敗した場合は 500。
   */
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('WebSocket の接続が必要です。', { status: 426 });
    }
    const documentId = request.headers.get(COLLAB_DOCUMENT_ID_HEADER);
    const baseUpdatedAt = request.headers.get(COLLAB_BASE_UPDATED_AT_HEADER);
    const contentKey = request.headers.get(COLLAB_CONTENT_KEY_HEADER);
    if (!documentId || !baseUpdatedAt || !contentKey) {
      return new Response('文書の情報が不足しています。', { status: 400 });
    }

    // `blockConcurrencyWhile` の中で例外が起きると Object ごと再起動されるため、中で受け止めて外へ返す。
    const failure = await this.ctx.blockConcurrencyWhile(async () => {
      try {
        await this.core.prepare({
          documentId,
          baseUpdatedAt,
          loadSeedText: () => this.readContent(contentKey),
        });
        return null;
      } catch (error) {
        return error;
      }
    });
    if (failure !== null) {
      console.error('同時編集の部屋の準備に失敗:', failure);
      return new Response('同時編集の準備に失敗しました。', { status: 500 });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    const attachment: ConnectionAttachment = {
      id: crypto.randomUUID(),
      readOnly: request.headers.get(COLLAB_READ_ONLY_HEADER) === '1',
    };
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(attachment);
    const connection = this.toConnection(server);
    if (!connection) {
      server.close(CLOSE_CODE_ROOM_NOT_READY, '接続の情報がありません。');
      return new Response('接続の準備に失敗しました。', { status: 500 });
    }
    this.core.addConnection(connection);
    // 準備での保存に失敗していた場合に備え、未保存なら保存を予約する。
    this.scheduleFlush();
    return new Response(null, { status: 101, webSocket: client });
  }

  /** 受信したメッセージを処理する。バイナリ以外は、接続を閉じる。 */
  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message === 'string') {
      socket.close(1003, 'バイナリのメッセージだけを受け付けます。');
      return;
    }
    if (!this.core.isReady()) {
      // 保存済みの状態が失われた部屋の接続。再接続で、準備からやり直させる。
      socket.close(CLOSE_CODE_ROOM_NOT_READY, '部屋の準備が済んでいません。');
      return;
    }
    const attachment = socket.deserializeAttachment() as ConnectionAttachment | null;
    if (!attachment) {
      socket.close(CLOSE_CODE_ROOM_NOT_READY, '接続の情報がありません。');
      return;
    }
    this.core.receive(attachment.id, new Uint8Array(message));
    this.scheduleFlush();
  }

  /** 接続が閉じたときに、部屋から外す。最後の接続なら、すぐに保存する。 */
  webSocketClose(socket: WebSocket, code: number, reason: string): void {
    this.release(socket);
    // 互換性日付の設定では、Close への応答が自動で返らない。閉じ切るために、応答する。
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // 既に閉じている接続への応答の失敗は、無視する。
    }
  }

  /** 接続にエラーが起きたときに、部屋から外す。 */
  webSocketError(socket: WebSocket): void {
    this.release(socket);
  }

  /** 接続を部屋から外し、最後の接続だった場合は、すぐに保存する。 */
  private release(socket: WebSocket): void {
    const attachment = socket.deserializeAttachment() as ConnectionAttachment | null;
    if (!attachment) {
      return;
    }
    const remaining = this.core.removeConnection(attachment.id);
    if (remaining === 0) {
      this.flushNow();
    }
  }

  /** 未保存の更新があれば、一定の時間の後に保存する。タイマーは 1 つだけで、定期の実行ではない。 */
  private scheduleFlush(): void {
    if (this.flushTimer !== null || !this.core.isDirty()) {
      return;
    }
    this.flushTimer = setTimeout(() => this.flushNow(), FLUSH_DELAY_MS);
  }

  /** 待たずに保存する。失敗した場合は、記録して、一定の時間の後にやり直す。 */
  private flushNow(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      this.core.flush();
    } catch (error) {
      console.error('同時編集の部屋の保存に失敗:', error);
      this.scheduleFlush();
    }
  }

  /** R2 から文書の本文を読む。 */
  private async readContent(key: string): Promise<string> {
    const object = await this.env.BUCKET.get(key);
    if (!object) {
      throw new Error('文書の本文がストレージに存在しません。');
    }
    return object.text();
  }

  /** WebSocket を、部屋の接続として包む。接続の情報が無い場合は `null`。 */
  private toConnection(socket: WebSocket): RoomConnection | null {
    const attachment = socket.deserializeAttachment() as ConnectionAttachment | null;
    if (!attachment) {
      return null;
    }
    return {
      id: attachment.id,
      readOnly: attachment.readOnly,
      send: (data) => {
        try {
          socket.send(data);
        } catch {
          // 閉じかけの接続への送信の失敗は、その接続の close で片付く。
        }
      },
      close: (code, reason) => socket.close(code, reason),
    };
  }
}
