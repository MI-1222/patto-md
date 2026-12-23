/**
 * 同時編集の部屋への接続を管理するクライアント。
 *
 * 文書 (`Y.Doc`) と awareness (カーソルや参加者の表示) を、`y-protocols` の形式で部屋と同期する。
 * 接続が切れたときは、チケットを取り直して再接続する。再接続の後は、同期の手順 (step 1 と step 2) が、
 * 切断中の編集を自動で合流させる。
 *
 * チケットは、取得の直後に使う (有効期限は短い)。接続のたびに取り直す。
 *
 * 部屋の負荷を抑えるため、本文の更新は短い間隔で束ね、カーソルの更新は間引いて送る。
 * 状態は、`useSyncExternalStore` で購読できる不変のスナップショットで公開する。
 *
 * @module
 */

import {
  COLLAB_CLOSE_ACCESS_CHANGED,
  COLLAB_CLOSE_DOCUMENT_CHANGED,
  COLLAB_CLOSE_DOCUMENT_GONE,
  COLLAB_CLOSE_PROTOCOL_VIOLATION,
  COLLAB_CLOSE_DAILY_LIMIT,
  COLLAB_CLOSE_IDLE,
  COLLAB_CLOSE_ROOM_FULL,
  COLLAB_CLOSE_SESSION_LIMIT,
  COLLAB_ERROR_DAILY_LIMIT,
  COLLAB_ERROR_ROOMS_FULL,
  COLLAB_CLOSE_ROOM_NOT_READY,
  COLLAB_MESSAGE_AWARENESS,
  COLLAB_MESSAGE_STATUS,
  COLLAB_MESSAGE_SYNC,
  type CollabRole,
  type CollabSaveStatusPayload,
  type CollabTicketResponse,
} from '@patto-md/shared';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import {
  decodeStatusMessage,
  encodeAwarenessMessage,
  encodeMetaMessage,
  encodeSaveMessage,
  encodeUpdateMessage,
  type CollabMeta,
} from './messages';
import { getCollabTicketErrorCode } from './ticket';

/** 本文の更新を束ねる時間 (ミリ秒)。この間の入力は、1 つのメッセージにまとめて送る。 */
export const UPDATE_BATCH_MS = 50;

/** カーソルなどの awareness の更新を間引く時間 (ミリ秒)。 */
export const AWARENESS_THROTTLE_MS = 150;

/** 再接続の待ち時間の初期値 (ミリ秒)。失敗のたびに 2 倍にする。 */
export const RECONNECT_BASE_MS = 1_000;

/** 再接続の待ち時間の上限 (ミリ秒)。 */
export const RECONNECT_MAX_MS = 30_000;

/** 権限が変わった (4401) 後と、部屋の準備が済んでいない (4500) ときの、再接続までの待ち時間 (ミリ秒)。 */
export const QUICK_RECONNECT_MS = 500;

/**
 * メッセージの処理の失敗がこの回数に達したら、再接続せずに終了する。
 * 失敗の回数は、`RAPID_CLOSE_MS` 以上続いた接続が閉じたときに 0 に戻る。
 */
export const MAX_HANDLER_FAILURES = 3;

/** 接続してからこの時間 (ミリ秒) より早く閉じられた場合は、すぐ閉じられる接続の繰り返しとして数える。 */
export const RAPID_CLOSE_MS = 10_000;

/** すぐ閉じられる接続が続いても、短い待ち時間で再接続する回数の上限。超えると、待ち時間を延ばす。 */
export const QUICK_RECONNECT_LIMIT = 3;

/** `WebSocket.OPEN` の値。 */
const SOCKET_OPEN = 1;

/** この連携が使う `WebSocket` の最小の形。テストで差し替えられる。 */
export interface WebSocketLike {
  binaryType: string;
  readyState: number;
  send(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

/** 接続の状態。`closed` は、これ以上再接続しない終了の状態。 */
export type CollabConnectionState =
  'connecting' | 'connected' | 'reconnecting' | 'closed';

/**
 * 接続が終了した理由。
 *
 * - `ended`: 自分で終了した。
 * - `unauthorized`: チケットを取得できず、権限が無い、または文書が見つからない。
 * - `document-changed`: 文書が別の経路で更新され、部屋の状態が古くなった。
 * - `document-gone`: 文書が削除、凍結、期限切れになった。
 * - `protocol`: 形式の不正や上限の超過で、部屋が接続を閉じた。
 * - `room-full`: 部屋の接続の数が上限に達していて、入れない。
 * - `idle`: 操作が無い状態が続き、部屋が接続を閉じた。
 * - `session-limit`: 接続の継続時間の上限に達し、部屋が接続を閉じた。
 * - `rooms-full`: 同時に動く部屋の数が上限に達していて、新しい部屋を始められない。
 * - `daily-limit`: 1 日の稼働時間の上限に達していて、入れない。
 * - `daily-limit-closed`: 1 日の稼働時間の上限に達し、部屋が接続を閉じた。
 * - `connect-failed`: 接続先の URL が不正などで、接続を作れない。再試行しても成功しない。
 */
export type CollabCloseReason =
  | 'ended'
  | 'unauthorized'
  | 'document-changed'
  | 'document-gone'
  | 'protocol'
  | 'room-full'
  | 'idle'
  | 'session-limit'
  | 'rooms-full'
  | 'daily-limit'
  | 'daily-limit-closed'
  | 'connect-failed';

/** 公開する状態のスナップショット。値が変わるたびに、新しいオブジェクトに置き換わる。 */
export interface CollabSnapshot {
  /** 接続の状態。 */
  state: CollabConnectionState;
  /** 部屋との同期が済み、編集できる状態か。再接続のたびに、いったん `false` に戻る。 */
  synced: boolean;
  /** 連続した再接続の失敗の回数。同期が済むと 0 に戻る。 */
  attempt: number;
  /** 終了した理由。終了していない間は `null`。 */
  closeReason: CollabCloseReason | null;
  /** 取得したチケットが示す権限。取得前は `null`。 */
  role: CollabRole | null;
  /** 部屋から最後に受け取った、保存の状態の通知。読み取り専用で参加した通知は含めない。 */
  status: CollabSaveStatusPayload | null;
  /** 読み取り専用で参加した理由。`full` は、編集できる人数の上限に達していたため。編集できる接続や、再接続の間は `null`。 */
  readOnlyReason: 'full' | null;
  /** 保存の状態の通知を受け取った回数。同じ内容の通知も、受け取りを区別できる。 */
  statusCount: number;
}

/** 接続の設定。 */
export interface CollabConnectionOptions {
  /** 同期する文書。 */
  doc: Y.Doc;
  /** カーソルや参加者の表示。 */
  awareness: awarenessProtocol.Awareness;
  /** チケットを取得する。接続のたびに呼ぶ。 */
  getTicket: () => Promise<CollabTicketResponse>;
  /** チケットから、接続先の URL を組み立てる。 */
  buildUrl: (ticket: string) => string;
  /** `WebSocket` を作る。省略時はブラウザの `WebSocket`。 */
  createWebSocket?: (url: string) => WebSocketLike;
}

/**
 * チケットの取得の失敗が、再試行しても成功しない種類か。
 *
 * 権限が無い (401、403) と、文書が見つからない (404) は、待っても結果が変わらない。
 */
function isFatalTicketError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 401 || status === 403 || status === 404;
}

/**
 * チケットの取得の失敗が、部屋の枠の上限による断りなら、その終了の理由を返す。
 * 枠が空くまで待つ必要があるため、自動では再試行しない。
 */
function resolveCapacityReason(
  error: unknown,
): 'rooms-full' | 'daily-limit' | null {
  const status = (error as { status?: unknown } | null)?.status;
  if (status !== 503) {
    return null;
  }
  const code = getCollabTicketErrorCode(error);
  if (code === COLLAB_ERROR_ROOMS_FULL) {
    return 'rooms-full';
  }
  return code === COLLAB_ERROR_DAILY_LIMIT ? 'daily-limit' : null;
}

/**
 * 部屋への接続。
 *
 * 接続の状態 (`CollabSnapshot.state`) の遷移を次の図に示す。`closed` になった接続は、再び使えない。
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> connecting
 *   connecting --> connecting : 失敗して再試行
 *   connecting --> connected : WebSocket が開く
 *   connecting --> closed : 再試行しない失敗、<br>または disconnect
 *   connected --> reconnecting : 再試行できる切断
 *   connected --> closed : 終了する切断、<br>または disconnect
 *   reconnecting --> reconnecting : 失敗して再試行
 *   reconnecting --> connected : WebSocket が開く
 *   reconnecting --> closed : 再試行しない失敗、<br>または disconnect
 *   closed --> [*]
 * ```
 *
 * チケットの取得の失敗と、接続の切断の扱いを次の図に示す。終了の理由は `CollabCloseReason` である。
 *
 * ```mermaid
 * flowchart TD
 *   Ticket["チケットの取得の失敗"] --> Status{{"応答の状態"}}
 *   Status -->|"401・403・404"| Unauthorized["終了（unauthorized）"]
 *   Status -->|"503 で枠の上限のコード"| Capacity["終了<br>rooms-full<br>daily-limit"]
 *   Status -->|"その他"| Backoff["間隔を倍にして<br>再接続"]
 *   Close["接続の切断"] --> Code{{"close code"}}
 *   Code -->|"4409・4410"| Document["終了<br>document-changed<br>document-gone"]
 *   Code -->|"4400"| Protocol["終了（protocol）"]
 *   Code -->|"4503・4504・4505・4506"| Limit["終了<br>room-full・idle<br>session-limit<br>daily-limit-closed"]
 *   Code -->|"4401・4500"| Rapid{{"短時間の切断が<br>連続 3 回以下"}}
 *   Rapid -->|"はい"| Quick["500 ミリ秒後に再接続"]
 *   Rapid -->|"いいえ"| Backoff
 *   Code -->|"その他"| Backoff
 * ```
 *
 * チケットの取得が 429 の場合は、`Retry-After` が示す時間より早くは再接続しない。
 * 接続先の URL が不正などで `WebSocket` を作れない場合は `connect-failed`、
 * 受信したメッセージの処理の失敗が `MAX_HANDLER_FAILURES` 回に達した場合は `protocol` で終了する。
 */
export class CollabConnection {
  private snapshot: CollabSnapshot = {
    state: 'connecting',
    synced: false,
    attempt: 0,
    closeReason: null,
    role: null,
    status: null,
    readOnlyReason: null,
    statusCount: 0,
  };
  private readonly listeners = new Set<() => void>();
  private socket: WebSocketLike | null = null;
  /** 接続の試行の世代。終了や再試行の後に届いた、古い非同期の結果を捨てるために使う。 */
  private generation = 0;
  private hasConnected = false;
  private started = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private updateTimer: ReturnType<typeof setTimeout> | null = null;
  private awarenessTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingUpdates: Uint8Array[] = [];
  /** メッセージの処理に失敗し、閉じている途中の接続。閉じ終わるまでの後続のメッセージは処理しない。 */
  private readonly brokenSockets = new WeakSet<WebSocketLike>();
  /** 部屋へまだ送れていない題名と概要。送れた分は、再接続のときに送り直さない。 */
  private unsentMeta: CollabMeta | null = null;
  /** 現在の接続が開いた時刻。開いていない間は `null`。 */
  private openedAt: number | null = null;
  /** すぐ閉じられた接続の、連続した回数。 */
  private rapidCloses = 0;
  /** メッセージの処理に失敗して接続を閉じた、連続した回数。 */
  private handlerFailures = 0;

  constructor(private readonly options: CollabConnectionOptions) {
    options.doc.on('update', this.handleDocUpdate);
    options.awareness.on('update', this.handleAwarenessUpdate);
  }

  /** 現在の状態のスナップショット。`useSyncExternalStore` の `getSnapshot` に使う。 */
  getSnapshot = (): CollabSnapshot => this.snapshot;

  /**
   * 状態の変化を購読する。`useSyncExternalStore` の `subscribe` に使う。
   *
   * @param listener - 変化のたびに呼ぶ関数。
   * @returns 購読を解除する関数。
   */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** 接続を始める。2 回目以降の呼び出しは、何もしない。 */
  connect(): void {
    if (this.started || this.snapshot.state === 'closed') {
      return;
    }
    this.started = true;
    void this.openSocket();
  }

  /**
   * 接続を終了する。送っていない編集とカーソルの退出を送ってから、接続を閉じる。
   * 終了した接続は、再び使えない。
   */
  disconnect(): void {
    if (this.snapshot.state === 'closed') {
      return;
    }
    const socket = this.socket;
    if (socket && socket.readyState === SOCKET_OPEN) {
      this.flushUpdates();
      awarenessProtocol.removeAwarenessStates(
        this.options.awareness,
        [this.options.doc.clientID],
        this,
      );
      this.safeSend(
        socket,
        encodeAwarenessMessage(
          awarenessProtocol.encodeAwarenessUpdate(this.options.awareness, [
            this.options.doc.clientID,
          ]),
        ),
      );
    }
    this.finish('ended', 1000);
  }

  /** 接続を終了し、文書と awareness へのリスナーも外す。画面を離れるときに呼ぶ。 */
  destroy(): void {
    this.disconnect();
    this.options.doc.off('update', this.handleDocUpdate);
    this.options.awareness.off('update', this.handleAwarenessUpdate);
    this.listeners.clear();
  }

  /**
   * 題名と概要を、文書へ保存する内容として部屋へ送る。
   * 接続していない間の指定は、接続した直後にまとめて送る。送った内容は、再接続のときに送り直さない。
   *
   * @param meta - 送る題名と概要。指定しない項目は、現状を保つ。
   */
  sendMeta(meta: CollabMeta): void {
    // 送れていない古い指定は、新しい指定の下に合わせる。後から送る古い値が、新しい値を上書きしないようにする。
    const merged = { ...this.unsentMeta, ...meta };
    const socket = this.socket;
    if (
      socket &&
      socket.readyState === SOCKET_OPEN &&
      this.safeSend(socket, encodeMetaMessage(merged))
    ) {
      this.unsentMeta = null;
      return;
    }
    this.unsentMeta = merged;
  }

  /**
   * 版を残す保存を、部屋へ要求する。同期が済んでいない間は、送らない。
   *
   * @returns 送った場合は `true`。
   */
  requestSave(): boolean {
    const socket = this.socket;
    if (!socket || socket.readyState !== SOCKET_OPEN || !this.snapshot.synced) {
      return false;
    }
    this.flushUpdates();
    return this.safeSend(socket, encodeSaveMessage());
  }

  /** スナップショットを一部置き換え、購読者へ知らせる。 */
  private setSnapshot(patch: Partial<CollabSnapshot>): void {
    const changed = (Object.keys(patch) as Array<keyof CollabSnapshot>).some(
      (key) => this.snapshot[key] !== patch[key],
    );
    if (!changed) {
      return;
    }
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of [...this.listeners]) {
      listener();
    }
  }

  /** チケットを取得し、接続を開く。 */
  private async openSocket(): Promise<void> {
    const generation = ++this.generation;
    this.setSnapshot({
      state: this.hasConnected ? 'reconnecting' : 'connecting',
    });

    let ticket: CollabTicketResponse;
    try {
      ticket = await this.options.getTicket();
    } catch (error) {
      if (generation !== this.generation) {
        return;
      }
      const capacityReason = resolveCapacityReason(error);
      if (isFatalTicketError(error)) {
        this.finish('unauthorized');
      } else if (capacityReason !== null) {
        this.finish(capacityReason);
      } else {
        // 回数の上限 (429) の場合は、`Retry-After` が示す時間より早く、取得をやり直さない。
        const retryAfterSeconds = (
          error as { retryAfterSeconds?: unknown } | null
        )?.retryAfterSeconds;
        this.scheduleReconnect(
          undefined,
          typeof retryAfterSeconds === 'number' ? retryAfterSeconds * 1000 : 0,
        );
      }
      return;
    }
    if (generation !== this.generation) {
      return;
    }

    let socket: WebSocketLike;
    try {
      // ブラウザの `WebSocket` は、この連携が使う範囲で `WebSocketLike` を満たす (イベントの引数の型だけが異なる)。
      socket = (
        this.options.createWebSocket ??
        ((url) => new WebSocket(url) as unknown as WebSocketLike)
      )(this.options.buildUrl(ticket.ticket));
    } catch (error) {
      console.error('同時編集の接続を作れませんでした。', error);
      this.finish('connect-failed');
      return;
    }
    socket.binaryType = 'arraybuffer';
    this.socket = socket;
    this.setSnapshot({ role: ticket.role });

    socket.onopen = () => {
      if (socket !== this.socket) {
        return;
      }
      this.hasConnected = true;
      this.openedAt = Date.now();
      this.setSnapshot({ state: 'connected' });
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, COLLAB_MESSAGE_SYNC);
      syncProtocol.writeSyncStep1(encoder, this.options.doc);
      this.safeSend(socket, encoding.toUint8Array(encoder));
      if (this.options.awareness.getLocalState() !== null) {
        this.safeSend(
          socket,
          encodeAwarenessMessage(
            awarenessProtocol.encodeAwarenessUpdate(this.options.awareness, [
              this.options.doc.clientID,
            ]),
          ),
        );
      }
      if (
        this.unsentMeta &&
        this.safeSend(socket, encodeMetaMessage(this.unsentMeta))
      ) {
        this.unsentMeta = null;
      }
    };
    socket.onmessage = (event) => {
      if (socket !== this.socket || this.brokenSockets.has(socket)) {
        return;
      }
      // 部屋はバイナリのフレームだけを送る。それ以外 (診断用の文字列など) は、同期に関わらないため無視する。
      if (
        Object.prototype.toString.call(event.data) !== '[object ArrayBuffer]'
      ) {
        return;
      }
      try {
        this.handleMessage(socket, new Uint8Array(event.data as ArrayBuffer));
      } catch (error) {
        // 同期の状態が壊れた可能性があるため、接続を閉じ、再接続で同期をやり直す。
        // 同じ失敗が続く場合は、再接続しても直らないため、終了する。
        console.error('同時編集のメッセージの処理に失敗。', error);
        this.handlerFailures += 1;
        if (this.handlerFailures >= MAX_HANDLER_FAILURES) {
          this.finish('protocol');
          return;
        }
        this.brokenSockets.add(socket);
        try {
          socket.close(1002, 'メッセージを処理できません。');
        } catch {
          /* すでに閉じている接続の閉鎖は、無視する。 */
        }
      }
    };
    socket.onclose = (event) => {
      if (socket !== this.socket) {
        return;
      }
      this.handleClose(event.code);
    };
    socket.onerror = () => {
      // 切断は、続く `onclose` で扱う。
    };
  }

  /** 受信したメッセージを処理する。 */
  private handleMessage(socket: WebSocketLike, data: Uint8Array): void {
    const decoder = decoding.createDecoder(data);
    const messageType = decoding.readVarUint(decoder);
    if (messageType === COLLAB_MESSAGE_SYNC) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, COLLAB_MESSAGE_SYNC);
      const syncType = syncProtocol.readSyncMessage(
        decoder,
        encoder,
        this.options.doc,
        this,
      );
      if (encoding.length(encoder) > 1) {
        this.safeSend(socket, encoding.toUint8Array(encoder));
      }
      if (
        syncType === syncProtocol.messageYjsSyncStep2 &&
        !this.snapshot.synced
      ) {
        this.setSnapshot({ synced: true, attempt: 0 });
      }
    } else if (messageType === COLLAB_MESSAGE_AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(
        this.options.awareness,
        decoding.readVarUint8Array(decoder),
        this,
      );
    } else if (messageType === COLLAB_MESSAGE_STATUS) {
      const status = decodeStatusMessage(data);
      if (status?.type === 'readonly') {
        this.setSnapshot({ readOnlyReason: status.reason });
      } else if (status) {
        this.setSnapshot({
          status,
          statusCount: this.snapshot.statusCount + 1,
        });
      }
    }
  }

  /** 接続が閉じたときの処理。Close Code で、再接続するか終了するかを決める。 */
  private handleClose(code: number): void {
    this.socket = null;
    this.clearSendTimers();
    this.pendingUpdates = [];
    // 開けなかった接続 (`openedAt` が `null`) は、繰り返しの回数を変えない。
    if (this.openedAt !== null) {
      const isRapid = Date.now() - this.openedAt < RAPID_CLOSE_MS;
      this.rapidCloses = isRapid ? this.rapidCloses + 1 : 0;
      if (!isRapid) {
        this.handlerFailures = 0;
      }
    }
    this.openedAt = null;
    this.clearRemoteAwareness();
    // 役割は接続ごとに決まる。再接続で、編集できる枠が空いていれば、編集できる。
    this.setSnapshot({ synced: false, readOnlyReason: null });

    if (code === COLLAB_CLOSE_DOCUMENT_CHANGED) {
      this.finish('document-changed');
    } else if (code === COLLAB_CLOSE_DOCUMENT_GONE) {
      this.finish('document-gone');
    } else if (code === COLLAB_CLOSE_PROTOCOL_VIOLATION) {
      this.finish('protocol');
    } else if (code === COLLAB_CLOSE_ROOM_FULL) {
      this.finish('room-full');
    } else if (code === COLLAB_CLOSE_IDLE) {
      this.finish('idle');
    } else if (code === COLLAB_CLOSE_SESSION_LIMIT) {
      this.finish('session-limit');
    } else if (code === COLLAB_CLOSE_DAILY_LIMIT) {
      this.finish('daily-limit-closed');
    } else if (
      code === COLLAB_CLOSE_ACCESS_CHANGED ||
      code === COLLAB_CLOSE_ROOM_NOT_READY
    ) {
      // 閉じられる接続が続く場合 (権限の取り消しの直後や、部屋の障害) は、待ち時間を延ばして負荷を抑える。
      this.scheduleReconnect(
        this.rapidCloses <= QUICK_RECONNECT_LIMIT
          ? QUICK_RECONNECT_MS
          : undefined,
      );
    } else {
      this.scheduleReconnect();
    }
  }

  /**
   * 再接続を予約する。
   *
   * @param delayMs - 待ち時間。省略時は、失敗の回数に応じて 2 倍に延ばす (ゆらぎを含む)。
   * @param minDelayMs - 待ち時間の下限。サーバーが再試行までの時間を示した場合に使う。
   */
  private scheduleReconnect(delayMs?: number, minDelayMs = 0): void {
    const attempt = this.snapshot.attempt + 1;
    // すぐ閉じられる接続の繰り返しも、失敗の回数として数える (同期が済むと失敗の回数は 0 に戻るため)。
    const exponent = Math.max(attempt, this.rapidCloses);
    const delay = Math.max(
      minDelayMs,
      delayMs ??
        Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** (exponent - 1)) *
          (0.5 + Math.random() * 0.5),
    );
    this.setSnapshot({
      state: this.hasConnected ? 'reconnecting' : 'connecting',
      attempt,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openSocket();
    }, delay);
  }

  /** 再接続せずに終了する。 */
  private finish(reason: CollabCloseReason, code?: number): void {
    this.generation += 1;
    this.clearSendTimers();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
      try {
        socket.close(code ?? 1000);
      } catch {
        /* すでに閉じている接続の閉鎖は、無視する。 */
      }
    }
    this.pendingUpdates = [];
    this.clearRemoteAwareness();
    this.setSnapshot({ state: 'closed', synced: false, closeReason: reason });
  }

  /** 本文の更新を、短い間隔で束ねてから送る。 */
  private readonly handleDocUpdate = (
    update: Uint8Array,
    origin: unknown,
  ): void => {
    if (origin === this) {
      return;
    }
    const socket = this.socket;
    // 接続していない間の編集は送らない。再接続の同期の手順が、差分を合流させる。
    if (!socket || socket.readyState !== SOCKET_OPEN) {
      return;
    }
    this.pendingUpdates.push(update);
    this.updateTimer ??= setTimeout(() => {
      this.updateTimer = null;
      this.flushUpdates();
    }, UPDATE_BATCH_MS);
  };

  /** 束ねた本文の更新を、1 つのメッセージで送る。 */
  private flushUpdates(): void {
    if (this.updateTimer) {
      clearTimeout(this.updateTimer);
      this.updateTimer = null;
    }
    const socket = this.socket;
    const updates = this.pendingUpdates;
    this.pendingUpdates = [];
    if (updates.length === 0 || !socket || socket.readyState !== SOCKET_OPEN) {
      return;
    }
    const merged = updates.length === 1 ? updates[0] : Y.mergeUpdates(updates);
    this.safeSend(socket, encodeUpdateMessage(merged));
  }

  /** 自分の awareness の更新を、間引いて送る。他の参加者の項目は、部屋が受け付けないため送らない。 */
  private readonly handleAwarenessUpdate = (
    changes: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ): void => {
    if (origin === this) {
      return;
    }
    const { clientID } = this.options.doc;
    if (
      ![...changes.added, ...changes.updated, ...changes.removed].includes(
        clientID,
      )
    ) {
      return;
    }
    this.awarenessTimer ??= setTimeout(() => {
      this.awarenessTimer = null;
      const socket = this.socket;
      if (!socket || socket.readyState !== SOCKET_OPEN) {
        return;
      }
      this.safeSend(
        socket,
        encodeAwarenessMessage(
          awarenessProtocol.encodeAwarenessUpdate(this.options.awareness, [
            clientID,
          ]),
        ),
      );
    }, AWARENESS_THROTTLE_MS);
  };

  /**
   * 他の参加者の表示を消す。切断中は古くなるため、再接続のときに部屋から全体を受け取り直す。
   *
   * 消した参加者の時計の記録も消す。残すと、部屋が再送する同じ時計の状態が「新しくない」と判断され、
   * 参加者が次に更新するまで、表示が戻らない。
   */
  private clearRemoteAwareness(): void {
    const { awareness, doc } = this.options;
    const remoteIds = [...awareness.getStates().keys()].filter(
      (clientId) => clientId !== doc.clientID,
    );
    awarenessProtocol.removeAwarenessStates(awareness, remoteIds, this);
    for (const clientId of remoteIds) {
      awareness.meta.delete(clientId);
    }
  }

  /** 送信用のタイマーを止め、束ねていた内容を捨てる。 */
  private clearSendTimers(): void {
    if (this.updateTimer) {
      clearTimeout(this.updateTimer);
      this.updateTimer = null;
    }
    if (this.awarenessTimer) {
      clearTimeout(this.awarenessTimer);
      this.awarenessTimer = null;
    }
  }

  /**
   * メッセージを送る。送信が例外になった場合は、接続の切断として扱われるため、記録に留める。
   *
   * @returns 送れた場合は `true`。
   */
  private safeSend(socket: WebSocketLike, data: Uint8Array): boolean {
    try {
      socket.send(data);
      return true;
    } catch (error) {
      console.error('同時編集のメッセージの送信に失敗。', error);
      return false;
    }
  }
}
