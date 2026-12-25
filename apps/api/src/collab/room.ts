/**
 * 同時編集の部屋 (文書ごとに 1 つ) の中核。
 *
 * Durable Objects の API (`cloudflare:workers`) に依存せず、保存先と接続を引数の形で受け取る。
 * そのため、Node.js の単体テストで、接続、同期、保存、復元を検査できる。
 *
 * @module
 */

import {
  COLLAB_CLOSE_ACCESS_CHANGED,
  COLLAB_CLOSE_DOCUMENT_CHANGED,
  COLLAB_CLOSE_DOCUMENT_GONE,
  COLLAB_CLOSE_PROTOCOL_VIOLATION,
  COLLAB_MAX_CONNECTIONS,
  COLLAB_MAX_EDITORS,
  COLLAB_REVISION_INTERVAL_MS,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
} from '@patto-md/shared';
import * as decoding from 'lib0/decoding';
import {
  CollabProtocolError,
  CollabSync,
  MAX_META_MESSAGE_BYTES,
  MESSAGE_META,
  MESSAGE_SAVE,
  encodeStatusMessage,
  encodeUpdateMessage,
  type StatusPayload,
} from './sync.ts';

/** 接続を閉じるときの Close Code: 形式の不正や上限の超過。 */
export const CLOSE_CODE_PROTOCOL_VIOLATION = COLLAB_CLOSE_PROTOCOL_VIOLATION;

/** 接続を閉じるときの Close Code: 文書が部屋の外で更新され、部屋の状態が古くなった。 */
export const CLOSE_CODE_DOCUMENT_CHANGED = COLLAB_CLOSE_DOCUMENT_CHANGED;

/** 接続を閉じるときの Close Code: 文書が削除、凍結、期限切れで、編集できなくなった。 */
export const CLOSE_CODE_DOCUMENT_GONE = COLLAB_CLOSE_DOCUMENT_GONE;

/** 閲覧や編集の権限が変わったため、接続を閉じるときの Close Code。クライアントは、チケットを取り直して再接続する。 */
export const CLOSE_CODE_ACCESS_CHANGED = COLLAB_CLOSE_ACCESS_CHANGED;

/** 前回のリビジョンから、次のリビジョンを残すまでの最短の間隔 (ミリ秒)。 */
export const REVISION_INTERVAL_MS = COLLAB_REVISION_INTERVAL_MS;

/** 文書へ保存する、題名と概要。 */
export interface CommitMeta {
  /** 新しい題名。未指定なら現在の題名を保つ。 */
  title?: string;
  /** 新しい概要。未指定なら現在の概要を保ち、`null` なら外す。 */
  description?: string | null;
}

/** 保存する部屋の状態。 */
export interface RoomSnapshot {
  /** Yjs の状態 (更新の形式)。まだ何も無い場合は `null`。 */
  state: Uint8Array | null;
  /** 初期の本文を投入済みか。 */
  seeded: boolean;
  /**
   * 部屋の状態の元になった文書の本文の R2 キー。
   * 本文を書き換えるたびに新しいキーになるため、文書の本文が部屋の外 (CLI や MCP) で更新されたかの判定に使う。
   * 題名やフォルダなど、本文を変えない更新では変わらない。不明なら `null`。
   */
  baseContentKey: string | null;
  /** 部屋が対応する文書の識別子。休止から復帰した後の確定保存で使う。省略時は `null`。 */
  documentId?: string | null;
  /** 文書へ確定していない編集があるか。省略時は `false`。 */
  uncommitted?: boolean;
  /** 次の確定で文書へ保存する、題名と概要。省略時は `null`。 */
  pendingMeta?: CommitMeta | null;
  /** 最後にリビジョンを残した日時 (ISO 8601)。省略時は `null`。 */
  lastRevisionAt?: string | null;
  /** 版を残す保存の要求が、確定に成功するまで残っているか。省略時は `false`。 */
  saveRequested?: boolean;
}

/** 部屋の状態の保存先。Durable Objects の SQLite で実装する。 */
export interface RoomStore {
  /** 保存済みの状態を読む。 */
  load(): RoomSnapshot;
  /** 状態を保存する。 */
  save(snapshot: RoomSnapshot): void;
  /** 保存済みの状態を消す。 */
  clear(): void;
}

/** 接続を受け付けるかの判定の結果。 */
export type Admission =
  | { accepted: false }
  | {
      accepted: true;
      /** 読み取り専用で受け付けるか。 */
      readOnly: boolean;
      /** 読み取り専用の理由が、編集できる人数の上限か。 */
      full: boolean;
    };

/** メッセージを受けた結果。 */
export interface ReceiveOutcome {
  /**
   * 利用者の操作とみなせるか。
   * 読み取り専用でない接続の、同期のメッセージ (同期の開始を含む)、題名と概要、保存の要求が当たる。
   */
  readonly activity: boolean;
  /** 取り込んだ awareness の内容の指紋。awareness でない、または取り込んだ項目が無ければ `null`。 */
  readonly awarenessFingerprint: string | null;
}

/** 操作が無く、awareness でもない結果。 */
const NO_ACTIVITY: ReceiveOutcome = Object.freeze({
  activity: false,
  awarenessFingerprint: null,
});

/** 部屋が扱う接続。 */
export interface RoomConnection {
  /** 接続の識別子。 */
  readonly id: string;
  /** 読み取り専用か。 */
  readonly readOnly: boolean;
  /** メッセージを送る。 */
  send(data: Uint8Array): void;
  /** 接続を閉じる。 */
  close(code: number, reason: string): void;
}

/** 部屋を使い始めるときの情報。 */
export interface RoomPreparation {
  /** 文書の識別子。 */
  documentId: string;
  /** 文書の現在の本文の R2 キー。部屋の基準の版を兼ねる。 */
  contentKey: string;
  /** 初期の本文を読む関数。部屋が空のときだけ呼ぶ。 */
  loadSeedText: () => Promise<string>;
}

/** 文書へ確定する内容。`CollabRoomCore.beginCommit` が作る。 */
export interface CommitRequest {
  /** 文書の識別子。 */
  documentId: string;
  /** 部屋が基準にした、文書の本文の R2 キー。 */
  baseContentKey: string;
  /** 確定する Markdown の本文。 */
  markdown: string;
  /** 新しい題名。未指定なら `null`。 */
  title: string | null;
  /** 新しい概要。未指定なら `undefined`。 */
  description: string | null | undefined;
  /** 置き換えられる版を、リビジョンとして残すか。 */
  createRevision: boolean;
  /** 最後の接続が閉じた後の確定か。 */
  sessionEnd: boolean;
  /** 確定の準備をした時点の、編集の通し番号。確定後の編集の有無の判定に使う。 */
  revision: number;
  /** 確定の準備をした時点の、部屋の世代。部屋が捨てられた後の記録を見分ける。 */
  epoch: number;
}

/**
 * 同時編集の部屋。
 *
 * 部屋の状態は次のように移る。「未確定」は、文書へ確定していない編集があることを指す。
 *
 * ```mermaid
 * stateDiagram-v2
 *   state "準備前" as Unready
 *   state "準備済み" as Ready {
 *     state "確定済み" as Committed
 *     state "未確定の編集あり" as Uncommitted
 *     Committed --> Uncommitted : 本文、題名、概要の変更
 *     Uncommitted --> Committed : markCommitted（確定中の編集なし）
 *     Uncommitted --> Uncommitted : markCommitted（確定中に編集あり）
 *   }
 *   [*] --> Unready
 *   Unready --> Committed : prepare / restore
 *   Unready --> Uncommitted : prepare / restore（未確定の編集を復元）
 *   Ready --> Unready : discard / prepare での作り直し
 * ```
 *
 * `disconnectAll` は接続だけを閉じ、状態を変えない。
 * 部屋の状態の保存の要否は、未確定とは別に管理する (`isDirty` と `flush`)。
 */
export class CollabRoomCore {
  private sync: CollabSync | null = null;
  private baseContentKey: string | null = null;
  private dirty = false;
  private documentId: string | null = null;
  private uncommitted = false;
  private pendingMeta: CommitMeta | null = null;
  private lastRevisionAt: string | null = null;
  private saveRequested = false;
  /** 本文、題名と概要の変更のたびに増える通し番号。 */
  private revision = 0;
  /** 部屋を捨てるたびに増える通し番号。確定の最中に捨てられた部屋への、遅れた記録を見分ける。 */
  private epoch = 0;
  private readonly connections = new Map<string, RoomConnection>();
  private readonly store: RoomStore;

  /**
   * @param store - 状態の保存先。
   */
  constructor(store: RoomStore) {
    this.store = store;
  }

  /**
   * 部屋を使える状態にする。接続を受ける前に呼ぶ。
   *
   * 保存済みの状態を復元する。ただし、接続が 1 つも無く、文書が部屋の外で更新されていた場合、
   * (基準の本文のキーが保存した値と違う場合) は、メモリと保存済みの状態を捨てて、文書から作り直す。
   * 準備済みで、接続があるか、文書が更新されていなければ、何もしない。
   * 空の部屋には、初期の本文を投入する。
   *
   * @param preparation - 文書の現在の版と、初期の本文を読む関数。
   */
  async prepare(preparation: RoomPreparation): Promise<void> {
    if (this.sync) {
      // 使用中、または文書が部屋の外で更新されていなければ、メモリの状態をそのまま使う。
      if (this.baseContentKey === null) {
        // 基準の版が未記録の状態は、与えられた版を基準にする。
        this.baseContentKey = preparation.contentKey;
      }
      if (
        this.connections.size > 0 ||
        this.baseContentKey === preparation.contentKey
      ) {
        return;
      }
      // 接続が無く、文書が部屋の外で更新された。文書側の更新を正とし、メモリの状態は未保存の分も含めて捨てる。
      this.sync = null;
      this.dirty = false;
      this.epoch += 1;
      this.resetPending();
    }
    const stored = this.store.load();
    const isStale =
      stored.baseContentKey !== null &&
      stored.baseContentKey !== preparation.contentKey;
    // 古い状態の保存先は、新しい本文の投入の保存で置き換わる。投入に失敗した場合は、残して次の準備で再び古いと判定する。
    const snapshot: RoomSnapshot = isStale
      ? { state: null, seeded: false, baseContentKey: null }
      : stored;

    // 投入に失敗したときに、空の部屋が残らないよう、成功してから公開する。
    const sync = new CollabSync(snapshot.state ?? undefined, snapshot.seeded);
    const needsSeed = sync.isEmpty();
    if (needsSeed) {
      sync.seed(await preparation.loadSeedText());
    }
    this.adopt(snapshot);
    this.documentId = preparation.documentId;
    this.sync = sync;
    this.baseContentKey = snapshot.baseContentKey ?? preparation.contentKey;
    this.dirty = this.documentId !== snapshot.documentId;
    // 保存に失敗しても、更新の中継と未保存の印が働くよう、先に結びつける。
    this.watchUpdates(sync);
    this.dirty = this.dirty || needsSeed;
    if (this.dirty) {
      try {
        this.flush();
      } catch {
        // 投入は済んでいるため、保存の失敗は準備の失敗にしない。未保存の印が残り、呼び出し側が保存をやり直す。
      }
    }
  }

  /** 本文の更新を、未保存の印と、他の接続への中継に結びつける。 */
  private watchUpdates(sync: CollabSync): void {
    sync.onUpdate((update, origin) => {
      this.markEdited();
      const message = encodeUpdateMessage(update);
      for (const [id, connection] of this.connections) {
        if (id !== origin) {
          connection.send(message);
        }
      }
    });
  }

  /**
   * 休止から復帰したときに、保存済みの状態から部屋を復元する。
   *
   * 初期の本文は投入しない。保存済みの状態が無ければ、準備前のままにする。
   * 復帰前から続く接続は、`attachExisting` で戻す。
   */
  restore(): void {
    if (this.sync) {
      return;
    }
    const stored = this.store.load();
    if (stored.state === null && !stored.seeded) {
      return;
    }
    let sync: CollabSync;
    try {
      sync = new CollabSync(stored.state ?? undefined, stored.seeded);
    } catch {
      // 壊れた保存済みの状態は捨てる。次の準備で、文書の本文から作り直す。
      this.store.clear();
      return;
    }
    this.adopt(stored);
    this.sync = sync;
    this.baseContentKey = stored.baseContentKey;
    this.watchUpdates(sync);
  }

  /** 保存済みの、確定に関わる状態をメモリへ取り込む。 */
  private adopt(snapshot: RoomSnapshot): void {
    this.documentId = snapshot.documentId ?? null;
    this.uncommitted = snapshot.uncommitted ?? false;
    this.pendingMeta = snapshot.pendingMeta ?? null;
    this.lastRevisionAt = snapshot.lastRevisionAt ?? null;
    this.saveRequested = snapshot.saveRequested ?? false;
  }

  /** 確定に関わる状態を、初期に戻す。 */
  private resetPending(): void {
    this.documentId = null;
    this.uncommitted = false;
    this.pendingMeta = null;
    this.lastRevisionAt = null;
    this.saveRequested = false;
  }

  /** 文書へ確定していない編集があることを記録する。 */
  private markEdited(): void {
    this.dirty = true;
    this.uncommitted = true;
    this.revision += 1;
  }

  /** 準備 (`prepare` か `restore`) が済んでいるか。 */
  isReady(): boolean {
    return this.sync !== null;
  }

  /**
   * 休止から復帰したときに、続いている接続を戻す。同期の開始のメッセージは送らない。
   *
   * @param connection - 戻す接続。
   */
  attachExisting(connection: RoomConnection): void {
    this.connections.set(connection.id, connection);
  }

  /** 接続の数。 */
  connectionCount(): number {
    return this.connections.size;
  }

  /** 未保存の更新があるか。 */
  isDirty(): boolean {
    return this.dirty;
  }

  /** 本文の全体。準備前は空文字。 */
  getText(): string {
    return this.sync?.getText() ?? '';
  }

  /**
   * 新しい接続を受け付けるかと、受け付ける場合の役割を判定する。
   *
   * 接続の総数が上限 (`COLLAB_MAX_CONNECTIONS`) に達していれば、受け付けない。
   * 編集できる接続が上限 (`COLLAB_MAX_EDITORS`) に達していれば、読み取り専用で受け付ける (`full`)。
   *
   * @param requestedReadOnly - 認可の側が、読み取り専用と指定したか。
   * @returns 判定の結果。
   */
  admit(requestedReadOnly: boolean): Admission {
    if (this.connections.size >= COLLAB_MAX_CONNECTIONS) {
      return { accepted: false };
    }
    let editors = 0;
    for (const connection of this.connections.values()) {
      if (!connection.readOnly) {
        editors++;
      }
    }
    const full = !requestedReadOnly && editors >= COLLAB_MAX_EDITORS;
    return { accepted: true, readOnly: requestedReadOnly || full, full };
  }

  /**
   * 接続を加え、同期の開始のメッセージを送る。
   *
   * @param connection - 加える接続。
   * @param options - `fullReadOnly`: 編集できる人数の上限のために、読み取り専用で加えたことを、接続へ知らせる。
   */
  addConnection(
    connection: RoomConnection,
    options: { fullReadOnly?: boolean } = {},
  ): void {
    const sync = this.requireSync();
    this.connections.set(connection.id, connection);
    // 役割の通知は、同期の開始より先に送る。同期が済んだ時点で、画面が編集を許さないようにするため。
    if (options.fullReadOnly) {
      connection.send(
        encodeStatusMessage({ type: 'readonly', reason: 'full' }),
      );
    }
    for (const message of sync.greeting()) {
      connection.send(message);
    }
  }

  /**
   * 接続からのメッセージを処理する。形式が不正な場合は、接続を閉じる。
   *
   * @param connectionId - 送信元の接続の識別子。
   * @param data - 受信したバイト列。
   * @returns 操作とみなせるか (`activity`。同期、題名と概要、保存の要求のメッセージ) と、awareness の指紋。
   *   読み取り専用の接続のメッセージは、操作にならない。awareness の状態が変わったかは、
   *   呼び出し側が指紋を、接続ごとの直前の値と比べて判断する。
   */
  receive(connectionId: string, data: Uint8Array): ReceiveOutcome {
    const connection = this.connections.get(connectionId);
    if (!connection) {
      return NO_ACTIVITY;
    }
    const sync = this.requireSync();
    try {
      const messageType = peekMessageType(data);
      if (messageType === MESSAGE_META || messageType === MESSAGE_SAVE) {
        if (!connection.readOnly) {
          if (messageType === MESSAGE_META) {
            this.receiveMeta(connection, data);
          } else if (this.uncommitted) {
            this.saveRequested = true;
            this.dirty = true;
          } else {
            // 確定する編集が無いことを返す。
            connection.send(
              encodeStatusMessage({
                type: 'saved',
                updatedAt: null,
                pending: false,
              }),
            );
          }
        }
        return { activity: !connection.readOnly, awarenessFingerprint: null };
      }
      const result = sync.receive(connectionId, data, {
        readOnly: connection.readOnly,
      });
      for (const reply of result.replies) {
        connection.send(reply);
      }
      for (const broadcast of result.broadcasts) {
        this.broadcastExcept(connectionId, broadcast);
      }
      return {
        activity: result.activity,
        awarenessFingerprint: result.awarenessFingerprint,
      };
    } catch (error) {
      if (!(error instanceof CollabProtocolError)) {
        throw error;
      }
      connection.close(CLOSE_CODE_PROTOCOL_VIOLATION, error.message);
      this.removeConnection(connectionId);
      return NO_ACTIVITY;
    }
  }

  /**
   * 接続を外し、退出を他の接続へ知らせる。
   *
   * @param connectionId - 外す接続の識別子。
   * @returns 残りの接続の数。
   */
  removeConnection(connectionId: string): number {
    if (this.connections.delete(connectionId) && this.sync) {
      for (const message of this.sync.disconnect(connectionId)) {
        this.broadcastExcept(connectionId, message);
      }
    }
    return this.connections.size;
  }

  /**
   * 状態を保存する。未保存の更新が無ければ何もしない。
   */
  flush(): void {
    if (!this.sync || !this.dirty) {
      return;
    }
    this.store.save({
      state: this.sync.encodeState(),
      seeded: this.sync.hasSeeded(),
      baseContentKey: this.baseContentKey,
      documentId: this.documentId,
      uncommitted: this.uncommitted,
      pendingMeta: this.pendingMeta,
      lastRevisionAt: this.lastRevisionAt,
      saveRequested: this.saveRequested,
    });
    this.dirty = false;
  }

  /** 部屋が対応する文書の識別子。準備前は `null`。 */
  getDocumentId(): string | null {
    return this.documentId;
  }

  /** 本文、題名と概要の編集の通し番号。再試行で成功しない失敗の後に、新しい編集の有無を調べるために使う。 */
  editRevision(): number {
    return this.revision;
  }

  /** 文書へ確定していない編集があるか。 */
  needsCommit(): boolean {
    return this.sync !== null && this.uncommitted;
  }

  /**
   * 版を残す保存の要求を受けていて、未確定の編集があるか。
   *
   * 要求は、確定に成功するまで消えない。失敗した場合は、次の確定でもリビジョンを残す。
   */
  hasSaveRequest(): boolean {
    return this.saveRequested && this.uncommitted;
  }

  /**
   * 文書へ確定する内容を作る。確定していない編集が無い場合は、何もしない。
   *
   * @param options.now - 現在の日時。リビジョンの間隔の判定に使う。
   * @param options.sessionEnd - 最後の接続が閉じた後の確定か。
   * @param options.forceRevision - リビジョンを必ず残すか。明示の保存の要求を受けている場合も残す。
   * @returns 確定する内容。確定するものが無い場合は `null`。
   */
  beginCommit(options: {
    now: Date;
    sessionEnd?: boolean;
    forceRevision?: boolean;
  }): CommitRequest | null {
    if (
      !this.sync ||
      !this.uncommitted ||
      this.documentId === null ||
      this.baseContentKey === null
    ) {
      return null;
    }
    const sessionEnd = options.sessionEnd ?? false;
    const lastRevision =
      this.lastRevisionAt === null ? null : Date.parse(this.lastRevisionAt);
    return {
      documentId: this.documentId,
      baseContentKey: this.baseContentKey,
      markdown: this.sync.getText(),
      title: this.pendingMeta?.title ?? null,
      description: this.pendingMeta?.description,
      createRevision:
        (options.forceRevision ?? false) ||
        this.saveRequested ||
        sessionEnd ||
        lastRevision === null ||
        Number.isNaN(lastRevision) ||
        options.now.getTime() - lastRevision >= REVISION_INTERVAL_MS,
      sessionEnd,
      revision: this.revision,
      epoch: this.epoch,
    };
  }

  /**
   * 文書へ確定した版を記録し、保存の成功を接続へ知らせる。確定した Markdown を書き込んだ後に呼ぶ。
   *
   * 確定の準備の後に編集があった場合は、未確定のままにする。
   *
   * @param request - 確定した内容 (`beginCommit` の戻り値)。
   * @param committed - 確定後の文書の `updated_at` と、本文の R2 キー。
   */
  markCommitted(
    request: CommitRequest,
    committed: { updatedAt: string; contentKey: string },
  ): void {
    const { updatedAt, contentKey } = committed;
    // 確定の最中に部屋が捨てられた場合は、新しい部屋の状態を触らない。
    if (!this.sync || request.epoch !== this.epoch) {
      return;
    }
    this.baseContentKey = contentKey;
    if (this.revision === request.revision) {
      this.uncommitted = false;
      this.pendingMeta = null;
      this.saveRequested = false;
    }
    if (request.createRevision) {
      // 最後の接続が閉じた後は、次の接続の最初の確定で、その接続の開始時の版を残す。
      this.lastRevisionAt = request.sessionEnd ? null : updatedAt;
    }
    this.dirty = true;
    try {
      this.flush();
    } catch {
      // 文書への保存は済んでいる。部屋の状態の保存の失敗は、未保存の印を残し、呼び出し側が再試行する。
    }
    this.broadcast(
      encodeStatusMessage({
        type: 'saved',
        updatedAt,
        pending: this.uncommitted,
      }),
    );
  }

  /**
   * 文書への保存の失敗を接続へ知らせる。編集は部屋に残る。
   *
   * @param request - 失敗した確定の内容。確定の最中に部屋が捨てられていた場合は、何もしない。
   * @param status - 失敗の内容。
   */
  reportCommitFailure(
    request: CommitRequest,
    status: Extract<StatusPayload, { type: 'error' }>,
  ): void {
    if (this.sync && request.epoch === this.epoch) {
      this.broadcast(encodeStatusMessage(status));
    }
  }

  /**
   * 部屋の状態を捨てる。文書が部屋の外で更新された場合や、編集できなくなった場合に使う。
   *
   * すべての接続を閉じ、メモリと保存済みの状態を消す。次の接続で、文書から作り直す。
   *
   * @param code - 接続を閉じる Close Code。
   * @param reason - 接続を閉じる理由。
   */
  discard(code: number, reason: string): void {
    this.closeAll(code, reason);
    this.sync = null;
    this.baseContentKey = null;
    this.dirty = false;
    this.epoch += 1;
    this.resetPending();
    this.store.clear();
  }

  /**
   * 状態と未確定の編集を残したまま、すべての接続を閉じる。
   * 権限が変わった場合に、接続中の全員へチケットの取り直しを求めるために使う。
   *
   * @param code - 接続を閉じる Close Code。
   * @param reason - 接続を閉じる理由。
   */
  disconnectAll(code: number, reason: string): void {
    this.closeAll(code, reason);
  }

  /** すべての接続を閉じて、一覧を空にする。閉じ済みの接続で例外が起きても、残りの接続を閉じる。 */
  private closeAll(code: number, reason: string): void {
    for (const connection of this.connections.values()) {
      try {
        connection.close(code, reason);
      } catch {
        // 既に閉じている接続は、その接続の close で片付く。
      }
    }
    this.connections.clear();
  }

  /**
   * 題名と概要のメッセージを取り込む。
   *
   * 大きさや JSON の形式が不正な場合は、`CollabProtocolError` を投げる。
   * 入力の途中で起こり得る値 (空の題名、長すぎる題名や概要) は、取り込まずに、送信元へ通知する。
   */
  private receiveMeta(connection: RoomConnection, data: Uint8Array): void {
    if (data.byteLength > MAX_META_MESSAGE_BYTES) {
      throw new CollabProtocolError(
        'タイトルと概要のメッセージが大きすぎます。',
      );
    }
    let parsed: unknown;
    try {
      const decoder = decoding.createDecoder(data);
      decoding.readVarUint(decoder);
      parsed = JSON.parse(decoding.readVarString(decoder));
    } catch {
      throw new CollabProtocolError('タイトルと概要を解釈できません。');
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new CollabProtocolError('タイトルと概要の形式が不正です。');
    }
    const { title, description } = parsed as Record<string, unknown>;
    const next: CommitMeta = { ...this.pendingMeta };
    if (title !== undefined) {
      const trimmed = typeof title === 'string' ? title.trim() : '';
      if (trimmed.length === 0 || trimmed.length > MAX_TITLE_LENGTH) {
        connection.send(
          encodeStatusMessage({
            type: 'error',
            reason: 'invalid',
            message: `タイトルは 1〜${MAX_TITLE_LENGTH} 文字で指定してください。`,
          }),
        );
        return;
      }
      next.title = trimmed;
    }
    if (description !== undefined) {
      // 空の概要は、概要なしとして扱う。
      const trimmed =
        typeof description === 'string' ? description.trim() : null;
      if (
        (description !== null && typeof description !== 'string') ||
        (trimmed !== null && trimmed.length > MAX_DESCRIPTION_LENGTH)
      ) {
        connection.send(
          encodeStatusMessage({
            type: 'error',
            reason: 'invalid',
            message: `概要は ${MAX_DESCRIPTION_LENGTH} 文字以内で指定してください。`,
          }),
        );
        return;
      }
      next.description = trimmed === '' ? null : trimmed;
    }
    // 未指定 (`undefined`) は現状を保つ指定で、`null` は概要を外す指定のため、別の値として比べる。
    if (
      next.title !== this.pendingMeta?.title ||
      next.description !== this.pendingMeta?.description
    ) {
      this.pendingMeta = next;
      this.markEdited();
    }
  }

  /** 準備の済んだ同期の状態を返す。 */
  private requireSync(): CollabSync {
    if (!this.sync) {
      throw new Error('部屋の準備が済んでいません。');
    }
    return this.sync;
  }

  /** すべての接続へ送る。 */
  private broadcast(message: Uint8Array): void {
    for (const connection of this.connections.values()) {
      connection.send(message);
    }
  }

  /** 送信元を除く、すべての接続へ送る。 */
  private broadcastExcept(exceptId: string, message: Uint8Array): void {
    for (const [id, connection] of this.connections) {
      if (id !== exceptId) {
        connection.send(message);
      }
    }
  }
}

/**
 * メッセージの先頭の種別を読む。読めない場合は `-1`。
 *
 * @param data - 受信したバイト列。
 */
function peekMessageType(data: Uint8Array): number {
  try {
    return decoding.readVarUint(decoding.createDecoder(data));
  } catch {
    return -1;
  }
}
