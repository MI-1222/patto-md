/**
 * 文書ごとの同時編集の部屋を持つ Durable Object。
 *
 * WebSocket Hibernation を使う。接続が静かな間は、メモリから退いて実行時間を消費しない。
 * 復帰すると、保存済みの状態 (`room_state`) から部屋を復元し、続いている接続を戻す。
 * 認可は、この Object の前段 (API の Worker) が済ませる。この Object は、束縛 (`COLLAB_ROOM`) 経由でしか呼べない。
 *
 * `cloudflare:workers` の `DurableObject` を継承せず、グローバルの型 (`DurableObject`) を実装する。
 * 継承すると、Node.js の単体テストが `src/index.ts` を読み込めなくなるためである。
 *
 * @module
 */

import {
  COLLAB_CLOSE_DAILY_LIMIT,
  COLLAB_CLOSE_ROOM_FULL,
  COLLAB_CLOSE_ROOM_NOT_READY,
  COLLAB_COMMIT_INTERVAL_MS,
} from '@patto-md/shared';
import { commitCollabContent } from './collab-commit.ts';
import {
  COLLAB_LEASE_MS,
  readCollabLeaseUntil,
  releaseCollabLease,
  renewCollabLease,
  resolveLeaseRenewedAt,
} from './collab-lease.ts';
import {
  addCollabUsageSeconds,
  isCollabDailyLimitReached,
} from './collab-usage.ts';
import {
  CLOSE_CODE_ACCESS_CHANGED,
  CLOSE_CODE_DOCUMENT_CHANGED,
  CLOSE_CODE_DOCUMENT_GONE,
  CollabRoomCore,
  type RoomConnection,
} from './room.ts';
import {
  EXPIRY_CLOSE,
  findExpiredConnections,
  type ConnectionActivity,
} from './limits.ts';
import {
  COLLAB_CONTENT_KEY_HEADER,
  COLLAB_DOCUMENT_ID_HEADER,
  COLLAB_READ_ONLY_HEADER,
  COLLAB_REVOKE_PATH_PREFIX,
  type CollabRevocation,
} from './protocol.ts';
import { createSqlRoomStore } from './sql-store.ts';

/** 部屋の準備が済んでいない接続を閉じるときの Close Code。クライアントは、再接続する。 */
export const CLOSE_CODE_ROOM_NOT_READY = COLLAB_CLOSE_ROOM_NOT_READY;

/** 本文の更新を、保存先 (SQLite) へ書くまでの待ち時間 (ミリ秒)。この間だけ、休止が遅れる。 */
const FLUSH_DELAY_MS = 5_000;

/** 編集を文書へ確定するまでの待ち時間 (ミリ秒)。alarm で待つため、待機中は休止できる。 */
const COMMIT_INTERVAL_MS = COLLAB_COMMIT_INTERVAL_MS;

/** 接続が無い間に、確定をやり直す回数の上限。待機中に資源を使い続けないための上限である。 */
const MAX_IDLE_COMMIT_RETRIES = 3;

/** 休止の間も、接続ごとに保つ情報。`serializeAttachment` で WebSocket に結びつける。 */
interface ConnectionAttachment {
  id: string;
  readOnly: boolean;
  /** 接続を受け付けた時刻 (ミリ秒)。継続時間の上限の判定に使う。 */
  connectedAt: number;
  /** 最後に操作した時刻 (ミリ秒)。無操作の判定に使う。記録は `ACTIVITY_RECORD_INTERVAL_MS` ごとに間引く。 */
  lastActivityAt: number;
  /**
   * 直前に受け取った awareness の指紋。状態が変わったかを、休止をまたいで比べるために残す。
   * 部屋は休止すると、中継が持つ状態を失うため、比べる相手は、接続の添付に持たせる。
   */
  awarenessFingerprint?: string;
}

/** 操作の時刻を、接続の添付へ記録する間隔 (ミリ秒)。無操作の上限に比べて十分に短い。 */
const ACTIVITY_RECORD_INTERVAL_MS = 30_000;

/** 無操作と継続時間の上限を確かめる間隔 (ミリ秒)。メッセージのたびには確かめない。 */
const EXPIRY_CHECK_INTERVAL_MS = 10_000;

/** この Object が使う、環境のバインディング。 */
export interface CollabRoomEnv {
  BUCKET: R2Bucket;
  DB: D1Database;
}

/**
 * 文書ごとの同時編集の部屋。
 *
 * 編集を文書へ確定するきっかけと、結果ごとの扱いは次のとおり。
 *
 * ```mermaid
 * flowchart TD
 *   Message["メッセージの受信"] --> Save{"版を残す保存の要求を<br>新たに受けた"}
 *   Save -- "はい" --> Run["部屋の状態を保存して確定を開始<br>（1件ずつ順に実行）"]
 *   Save -- "いいえ" --> Schedule["未確定の編集があれば alarm を予約<br>（予約済みなら何もしない）"]
 *   Alarm["alarm（予約の60秒後）"] --> Run
 *   Last["最後の接続を部屋から外した<br>権限の変更で全員を切った"] --> Run
 *   Run --> Pending{"未確定の編集がある"}
 *   Pending -- "いいえ" --> Schedule
 *   Pending -- "はい" --> Commit["commitCollabContent"]
 *   Commit -- "committed" --> Done["確定を記録して saved を通知"]
 *   Commit -- "conflict（4409）<br>gone（4410）" --> Discard["部屋の状態を捨てて全員を切る"]
 *   Commit -- "quota<br>too-large" --> Block["error を通知<br>次の編集まで予約しない"]
 *   Commit -- "例外" --> Failed["error（failed）を通知"]
 *   Done --> Schedule
 *   Block --> Schedule
 *   Failed --> Schedule
 * ```
 *
 * 接続が無い間の alarm の予約は 3 回までで、残った編集は次の接続で確定する。
 */
export class CollabRoom implements DurableObject {
  private readonly ctx: DurableObjectState;
  private readonly env: CollabRoomEnv;
  private readonly core: CollabRoomCore;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** 確定の alarm を設定済みか。 */
  private commitAlarmSet = false;
  /** 同時編集中の貸出を最後に延ばした時刻 (ミリ秒)。 */
  private leaseRenewedAt = 0;
  /** 1 日の稼働時間の上限に達したことを、加算で知った。次の機会に、接続を閉じる。 */
  private dailyLimitReached = false;
  /** 貸出の記録を順に実行するための、直前の記録の完了を表す Promise。 */
  private leaseChain: Promise<void> = Promise.resolve();
  /** 再試行で成功しない失敗 (容量の超過など) で確定できなかった時点の、編集の通し番号。 */
  private blockedRevision: number | null = null;
  /** 接続が無い間に、確定をやり直した回数。 */
  private idleCommitRetries = 0;
  /** 文書への確定を 1 つずつ実行するための、直前の確定の完了を表す Promise。 */
  private commitChain: Promise<void> = Promise.resolve();
  /** 無操作と継続時間の上限を最後に確かめた時刻 (ミリ秒)。 */
  private expiryCheckedAt = 0;
  /** 上限に達して閉じ、部屋から外し済みの接続の識別子。閉じ切るまでの、二重の解放と再判定を避ける。 */
  private readonly closedByExpiry = new Set<string>();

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
      this.commitAlarmSet = (await ctx.storage.getAlarm()) !== null;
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
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair('ping', 'pong'),
    );
  }

  /**
   * WebSocket の接続と、API の Worker からの内部の通知を受ける。
   *
   * パスが `/internal/revoke/` で始まる `POST` は、内部の通知として、接続中の全員を切る。
   * それ以外は、API の Worker が認可の後に渡した、WebSocket の昇格の要求として扱う。
   *
   * @param request - 昇格の要求、または内部の通知。
   * @returns 次のいずれかの応答。
   * - 101: 接続の受け付け。接続の数が上限の場合も 101 を返し、直後に Close Code `COLLAB_CLOSE_ROOM_FULL` で閉じる。
   * - 204: 通知の処理の完了。
   * - 400: 不明な通知の理由、または文書の情報の不足。
   * - 426: 昇格の要求ではない。
   * - 500: 部屋の準備、貸出の記録、接続の作成の失敗。
   * @throws {Error} 接続を部屋へ加える途中で例外が起きた場合。
   */
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (
      request.method === 'POST' &&
      url.pathname.startsWith(COLLAB_REVOKE_PATH_PREFIX)
    ) {
      const kind = url.pathname.slice(COLLAB_REVOKE_PATH_PREFIX.length);
      if (kind !== 'access' && kind !== 'changed' && kind !== 'gone') {
        return new Response('不明な通知です。', { status: 400 });
      }
      await this.revoke(kind);
      return new Response(null, { status: 204 });
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('WebSocket の接続が必要です。', { status: 426 });
    }
    const documentId = request.headers.get(COLLAB_DOCUMENT_ID_HEADER);
    const contentKey = request.headers.get(COLLAB_CONTENT_KEY_HEADER);
    if (!documentId || !contentKey) {
      return new Response('文書の情報が不足しています。', { status: 400 });
    }

    // 接続の総数が上限に達している場合は、部屋の準備も貸出の記録もせずに、理由を示して閉じる。
    const requestedReadOnly =
      request.headers.get(COLLAB_READ_ONLY_HEADER) === '1';
    if (!this.core.admit(requestedReadOnly).accepted) {
      return this.rejectConnection();
    }

    // `blockConcurrencyWhile` の中で例外が起きると Object ごと再起動されるため、中で受け止めて外へ返す。
    const failure = await this.ctx.blockConcurrencyWhile(async () => {
      try {
        await this.core.prepare({
          documentId,
          contentKey,
          loadSeedText: () => this.readContent(contentKey),
        });
        return null;
      } catch (error) {
        return error;
      }
    });
    if (failure !== null) {
      console.error('同時編集の部屋の準備に失敗しました。', failure);
      return new Response('同時編集の準備に失敗しました。', { status: 500 });
    }

    // 準備の間に他の接続が加わった場合があるため、貸出を記録する前にも判定する。
    const earlyAdmission = this.core.admit(requestedReadOnly);
    if (!earlyAdmission.accepted) {
      return this.rejectConnection();
    }
    const readOnly = earlyAdmission.readOnly;
    // 本文を部屋に預けたことを、文書に記録する。記録できない間は、部屋の外から本文が書き換わる恐れがあるため、受け付けない。
    // 閲覧だけの接続は、貸出を延ばさない。
    if (!readOnly) {
      try {
        await this.renewLease(documentId, true);
      } catch (error) {
        console.error('同時編集の貸出の記録に失敗しました。', error);
        return new Response('同時編集の準備に失敗しました。', { status: 500 });
      }
    }

    // 貸出の記録の間にも他の接続が加わりうる。加える直前の判定を、最終とする。
    const admission = this.core.admit(requestedReadOnly);
    if (!admission.accepted) {
      await this.releaseLeaseIfIdle();
      return this.rejectConnection();
    }
    let client: WebSocket;
    try {
      const pair = new WebSocketPair();
      client = pair[0];
      const server = pair[1];
      const now = Date.now();
      const attachment: ConnectionAttachment = {
        id: crypto.randomUUID(),
        readOnly: admission.readOnly,
        connectedAt: now,
        lastActivityAt: now,
      };
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(attachment);
      const connection = this.toConnection(server);
      if (!connection) {
        server.close(CLOSE_CODE_ROOM_NOT_READY, '接続の情報がありません。');
        await this.releaseLeaseIfIdle();
        return new Response('接続の準備に失敗しました。', { status: 500 });
      }
      this.core.addConnection(connection, { fullReadOnly: admission.full });
    } catch (error) {
      // 接続が成り立たなかった場合に、記録した貸出を残さない。
      await this.releaseLeaseIfIdle();
      throw error;
    }
    this.idleCommitRetries = 0;
    // 準備での保存に失敗していた場合や、復元した未確定の編集に備え、保存と確定を予約する。
    this.scheduleFlush();
    await this.scheduleCommit();
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * 接続の総数が上限に達しているため、昇格はするが、理由を示してすぐに閉じる。
   * ブラウザは、昇格に失敗した理由 (HTTP のステータス) を読めない。Close Code なら、画面が理由を区別できる。
   *
   * @returns 昇格の応答。
   */
  private rejectConnection(): Response {
    const pair = new WebSocketPair();
    const server = pair[1];
    server.accept();
    server.close(
      COLLAB_CLOSE_ROOM_FULL,
      '部屋の接続の数が上限に達しています。',
    );
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /**
   * 権限の変更や文書の削除を受けて、接続中の全員を切る。
   *
   * - `access`: 全員を切った後に、未確定の編集を文書へ確定する。クライアントは、チケットを取り直して再接続する。
   *   権限を失った参加者の編集も、他の参加者の編集と区別できないため、捨てずに確定する。
   * - `changed`: 部屋の状態を捨てて、全員を切る。本文が部屋の外で置き換わり、基準の本文が失われたため。
   * - `gone`: 部屋の状態を捨てて、全員を切る。削除された文書へは確定できない。
   *
   * 部屋が無い (準備が済んでいない) 場合は、何もしない。
   */
  private async revoke(kind: CollabRevocation): Promise<void> {
    if (!this.core.isReady()) {
      return;
    }
    if (kind === 'gone' || kind === 'changed') {
      const documentId = this.core.getDocumentId();
      if (kind === 'gone') {
        this.core.discard(
          CLOSE_CODE_DOCUMENT_GONE,
          '文書が削除されたか、編集できない状態です。',
        );
      } else {
        this.core.discard(
          CLOSE_CODE_DOCUMENT_CHANGED,
          '文書が別の経路で更新されました。',
        );
      }
      await this.cancelCommitAlarm();
      await this.releaseLease(documentId);
      return;
    }
    this.core.disconnectAll(
      CLOSE_CODE_ACCESS_CHANGED,
      '権限が変わりました。再接続してください。',
    );
    this.flushNow();
    await this.commit({ sessionEnd: true });
    await this.releaseLeaseIfIdle();
  }

  /** 受信したメッセージを処理する。バイナリ以外は、接続を閉じる。 */
  async webSocketMessage(
    socket: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    if (typeof message === 'string') {
      socket.close(1003, 'バイナリのメッセージだけを受け付けます。');
      return;
    }
    if (!this.core.isReady()) {
      // 保存済みの状態が失われた部屋の接続。再接続で、準備からやり直させる。
      socket.close(CLOSE_CODE_ROOM_NOT_READY, '部屋の準備が済んでいません。');
      return;
    }
    const attachment =
      socket.deserializeAttachment() as ConnectionAttachment | null;
    if (!attachment) {
      socket.close(CLOSE_CODE_ROOM_NOT_READY, '接続の情報がありません。');
      return;
    }
    // 閲覧だけの接続が、所有者の更新を止め続けないように、書き込める接続のメッセージだけで延ばす。
    if (!attachment.readOnly) {
      await this.renewLeaseQuietly();
    }
    const hadSaveRequest = this.core.hasSaveRequest();
    const received = this.core.receive(attachment.id, new Uint8Array(message));
    this.recordActivity(
      socket,
      attachment,
      received.activity,
      received.awarenessFingerprint,
    );
    await this.closeExpiredConnectionsQuietly();
    this.scheduleFlush();
    if (!hadSaveRequest && this.core.hasSaveRequest()) {
      // 版を残す保存の要求を受けた時だけ、待たずに確定する。失敗後の再試行は、alarm に任せる。
      await this.commit({});
    } else {
      await this.scheduleCommit();
    }
  }

  /** 接続が閉じたときに、部屋から外す。最後の接続なら、すぐに保存し、文書へ確定する。 */
  async webSocketClose(
    socket: WebSocket,
    code: number,
    reason: string,
  ): Promise<void> {
    // 互換性日付の設定では、Close への応答が自動で返らない。閉じ切るために、応答する。
    try {
      socket.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // 既に閉じている接続への応答の失敗は、無視する。
    }
    const attachment =
      socket.deserializeAttachment() as ConnectionAttachment | null;
    if (attachment && this.closedByExpiry.delete(attachment.id)) {
      return;
    }
    await this.release(socket);
  }

  /** 接続にエラーが起きたときに、部屋から外す。 */
  async webSocketError(socket: WebSocket): Promise<void> {
    const attachment =
      socket.deserializeAttachment() as ConnectionAttachment | null;
    if (attachment && this.closedByExpiry.delete(attachment.id)) {
      return;
    }
    await this.release(socket);
  }

  /**
   * 確定の時刻になったときに、編集を文書へ確定する。
   * 確定していない編集が残り、接続が続いている場合は、次の確定を予約する。
   */
  async alarm(): Promise<void> {
    this.commitAlarmSet = false;
    await this.closeExpiredConnectionsQuietly();
    await this.commit({ sessionEnd: this.core.connectionCount() === 0 });
    if (this.core.connectionCount() > 0 || this.core.needsCommit()) {
      // 操作の無い接続だけが残る場合や、接続が無くても確定できていない編集が残る場合も、貸出を保つ。
      await this.renewLeaseQuietly();
    } else {
      await this.releaseLeaseIfIdle();
    }
  }

  /**
   * 操作の時刻と、awareness の指紋を、接続の添付へ記録する。
   * 時刻は、書き換えを減らすため、直前の記録から一定の間隔が空いたときだけ書く。指紋は、変わったときに書く。
   *
   * awareness は、指紋が前回と変わったときだけ操作とする。送り直し (生存の知らせ) は、操作にしない。
   *
   * @param isActivity - 本文の更新などの、利用者の操作か。
   * @param fingerprint - 取り込んだ awareness の指紋。awareness でなければ `null`。
   */
  private recordActivity(
    socket: WebSocket,
    attachment: ConnectionAttachment,
    isActivity: boolean,
    fingerprint: string | null,
  ): void {
    const now = Date.now();
    const fingerprintChanged =
      fingerprint !== null && fingerprint !== attachment.awarenessFingerprint;
    const timeDue =
      (isActivity || fingerprintChanged) &&
      now - attachment.lastActivityAt >= ACTIVITY_RECORD_INTERVAL_MS;
    if (!fingerprintChanged && !timeDue) {
      return;
    }
    socket.serializeAttachment({
      ...attachment,
      lastActivityAt: timeDue ? now : attachment.lastActivityAt,
      awarenessFingerprint: fingerprintChanged
        ? fingerprint
        : attachment.awarenessFingerprint,
    });
  }

  /**
   * 上限の確認を実行し、失敗しても、呼び出し元のメッセージの処理を妨げない。
   * 確認の失敗は、次の機会にやり直される。
   */
  private async closeExpiredConnectionsQuietly(): Promise<void> {
    try {
      await this.closeExpiredConnections();
    } catch (error) {
      console.error('同時編集の接続の上限の確認に失敗しました。', error);
    }
  }

  /**
   * 無操作や継続時間の上限に達した接続を閉じる。
   * 生存の知らせ (awareness) のたびに Object が起きるため、その機会に確かめ、専用の alarm は持たない。
   * 閉じた接続は、部屋から外す。最後の接続だった場合は、そのまま文書へ確定する。
   */
  private async closeExpiredConnections(): Promise<void> {
    const now = Date.now();
    if (now - this.expiryCheckedAt < EXPIRY_CHECK_INTERVAL_MS) {
      return;
    }
    this.expiryCheckedAt = now;
    const entries: Array<{
      socket: WebSocket;
      activity: ConnectionActivity;
    }> = [];
    for (const socket of this.ctx.getWebSockets()) {
      const attachment =
        socket.deserializeAttachment() as ConnectionAttachment | null;
      if (attachment && !this.closedByExpiry.has(attachment.id)) {
        entries.push({
          socket,
          activity: {
            id: attachment.id,
            readOnly: attachment.readOnly,
            connectedAt: attachment.connectedAt ?? now,
            lastActivityAt: attachment.lastActivityAt ?? now,
          },
        });
      }
    }
    const expired = findExpiredConnections(
      entries.map((entry) => entry.activity),
      now,
    );
    for (const { socket, activity } of entries) {
      const reason = expired.get(activity.id);
      if (!reason) {
        continue;
      }
      const { code, message } = EXPIRY_CLOSE[reason];
      await this.closeAndRelease(socket, code, message);
    }
  }

  /** 接続を部屋から外し、最後の接続だった場合は、すぐに保存し、文書へ確定する。 */
  private async release(socket: WebSocket): Promise<void> {
    const attachment =
      socket.deserializeAttachment() as ConnectionAttachment | null;
    if (!attachment) {
      return;
    }
    const remaining = this.core.removeConnection(attachment.id);
    if (remaining === 0) {
      this.flushNow();
      await this.commit({ sessionEnd: true });
      await this.releaseLeaseIfIdle();
    }
  }

  /**
   * 貸出の記録を、1 つずつ順に実行する。
   * 延長と解除の書き込みが重なって、後から届いた解除が、直前の延長を打ち消すのを防ぐ。
   */
  private enqueueLease<T>(task: () => Promise<T>): Promise<T> {
    const run = this.leaseChain.then(task);
    this.leaseChain = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  /**
   * 同時編集中の貸出を延ばす。直前に延ばしてから期間の半分が過ぎていなければ、何もしない。
   * 接続が開いている間の延長は、クライアントが定期的に送る awareness のメッセージに頼る。
   *
   * @param documentId - 文書の識別子。
   * @param force - 期間にかかわらず延ばす。接続の開始で使う。
   * @throws {Error} 記録に失敗した場合。
   */
  private renewLease(documentId: string, force = false): Promise<void> {
    return this.enqueueLease(async () => {
      const now = Date.now();
      if (!force && now - this.leaseRenewedAt < COLLAB_LEASE_MS / 2) {
        return;
      }
      // 休止から復帰すると、メモリの記録は無い。貸出の期限から、最後に延ばした時刻を求める。
      const previousRenewedAt = resolveLeaseRenewedAt(
        await readCollabLeaseUntil(this.env.DB, documentId),
        new Date(now),
      );
      if (
        !force &&
        previousRenewedAt !== null &&
        now - previousRenewedAt < COLLAB_LEASE_MS / 2
      ) {
        this.leaseRenewedAt = previousRenewedAt;
        return;
      }
      await renewCollabLease(this.env.DB, documentId, new Date(now));
      this.leaseRenewedAt = now;
      await this.accrueUsage(previousRenewedAt, now, true);
    });
  }

  /**
   * 貸出を最後に延ばした時刻を、貸出の期限から求める。参照に失敗した場合は、数えない。
   */
  private async readLeaseRenewedAt(
    documentId: string,
    now: number,
  ): Promise<number | null> {
    try {
      return resolveLeaseRenewedAt(
        await readCollabLeaseUntil(this.env.DB, documentId),
        new Date(now),
      );
    } catch (error) {
      console.error('同時編集の貸出の参照に失敗しました。', error);
      return null;
    }
  }

  /**
   * 部屋の稼働時間を、日次の記録へ加算する。失敗しても、接続中の編集は続ける。
   * 起点は貸出の期限から求めるため、貸出が有効な間は、休止をまたいでも数えられる。
   *
   * @param startedAt - 前回の加算に当たる時刻 (ミリ秒)。`null` なら、部屋が動き始めたため、数えない。
   * @param now - 現在の時刻 (ミリ秒)。
   * @param checkLimit - 1 日の上限への到達を確かめるか。部屋が動き終わるときは確かめない。
   */
  private async accrueUsage(
    startedAt: number | null,
    now: number,
    checkLimit: boolean,
  ): Promise<void> {
    if (startedAt === null || now <= startedAt) {
      return;
    }
    try {
      const total = await addCollabUsageSeconds(
        this.env.DB,
        Math.round((now - startedAt) / 1000),
        new Date(now),
      );
      if (checkLimit && isCollabDailyLimitReached(total)) {
        this.dailyLimitReached = true;
      }
    } catch (error) {
      console.error('同時編集の稼働時間の記録に失敗しました。', error);
    }
  }

  /**
   * 1 日の稼働時間の上限に達していれば、すべての接続を閉じる。
   * 閉じた最後の接続の解放で、編集は文書へ確定される。
   */
  private async closeAllForDailyLimit(): Promise<void> {
    if (!this.dailyLimitReached) {
      return;
    }
    this.dailyLimitReached = false;
    for (const socket of this.ctx.getWebSockets()) {
      await this.closeAndRelease(
        socket,
        COLLAB_CLOSE_DAILY_LIMIT,
        '本日の同時編集の枠を使い切ったため、切断しました。',
      );
    }
  }

  /**
   * 接続を理由つきで閉じ、部屋から外す。閉じ切るときの、二重の解放を避ける。
   * 1 つの接続の確定の失敗で、他の接続の処理を止めない。
   */
  private async closeAndRelease(
    socket: WebSocket,
    code: number,
    message: string,
  ): Promise<void> {
    const attachment =
      socket.deserializeAttachment() as ConnectionAttachment | null;
    if (attachment) {
      this.closedByExpiry.add(attachment.id);
    }
    try {
      socket.close(code, message);
    } catch {
      // 既に閉じている接続は、その接続の close で片付く。
    }
    try {
      await this.release(socket);
    } catch (error) {
      console.error('同時編集の接続の解放に失敗しました。', error);
    }
  }

  /** 貸出を延ばす。失敗しても、接続中の編集は続ける。次の活動で再び試す。 */
  private async renewLeaseQuietly(): Promise<void> {
    const documentId = this.core.getDocumentId();
    if (documentId === null) {
      return;
    }
    try {
      await this.renewLease(documentId);
    } catch (error) {
      console.error('同時編集の貸出の更新に失敗しました。', error);
    }
    await this.closeAllForDailyLimit();
  }

  /** 貸出を終える。失敗しても、期限が切れれば自然に解除される。 */
  private releaseLease(documentId?: string | null): Promise<void> {
    return this.enqueueLease(async () => {
      const id = documentId ?? this.core.getDocumentId();
      this.leaseRenewedAt = 0;
      if (id === null) {
        return;
      }
      // 加算は、解除に成功した後で行う。解除に失敗して貸出が残ると、同じ区間を再び数えるため。
      const now = Date.now();
      const renewedAt = await this.readLeaseRenewedAt(id, now);
      try {
        await releaseCollabLease(this.env.DB, id);
        await this.accrueUsage(renewedAt, now, false);
      } catch (error) {
        console.error('同時編集の貸出の解除に失敗しました。', error);
      }
    });
  }

  /**
   * 接続が無く、確定していない編集も無い場合に、貸出を解除する。
   * 確定の待ち中に別の接続が来た場合や、確定できなかった編集が残る場合は、解除せず、期限が切れるまで本文を預かったままにする。
   * 条件は、順番が回ってきた時点で確かめる。
   */
  private releaseLeaseIfIdle(): Promise<void> {
    return this.enqueueLease(async () => {
      if (
        !this.core.isReady() ||
        this.core.connectionCount() > 0 ||
        this.core.needsCommit()
      ) {
        return;
      }
      const id = this.core.getDocumentId();
      this.leaseRenewedAt = 0;
      if (id === null) {
        return;
      }
      // 加算は、解除に成功した後で行う。解除に失敗して貸出が残ると、同じ区間を再び数えるため。
      const now = Date.now();
      const renewedAt = await this.readLeaseRenewedAt(id, now);
      try {
        await releaseCollabLease(this.env.DB, id);
        await this.accrueUsage(renewedAt, now, false);
        // 書き込みの待ち中に、接続の開始が延長を済ませて、接続を加えていた場合は、解除を取り消す。
        if (this.core.connectionCount() > 0) {
          await renewCollabLease(this.env.DB, id);
          this.leaseRenewedAt = Date.now();
        }
      } catch (error) {
        console.error('同時編集の貸出の解除に失敗しました。', error);
      }
    });
  }

  /**
   * 確定していない編集があり、確定の alarm が無ければ、設定する。待機中は休止できる。
   * 失敗しても例外は送出せず、記録に留める。次の編集や接続で、再び予約する。
   */
  private async scheduleCommit(): Promise<void> {
    if (this.commitAlarmSet || !this.core.needsCommit()) {
      return;
    }
    // 容量の超過などは、再試行しても成功しない。新しい編集があるまで、確定を予約しない。
    if (this.blockedRevision === this.core.editRevision()) {
      return;
    }
    const isIdle = this.core.connectionCount() === 0;
    if (isIdle) {
      // 接続が無い間のやり直しは、回数を限る。残った編集は、次の接続で確定する。
      if (this.idleCommitRetries >= MAX_IDLE_COMMIT_RETRIES) {
        console.warn(
          '接続が無い間の確定のやり直しが上限に達しました。次の接続で確定します。',
        );
        return;
      }
    }
    try {
      await this.ctx.storage.setAlarm(Date.now() + COMMIT_INTERVAL_MS);
      this.commitAlarmSet = true;
      if (isIdle) {
        this.idleCommitRetries += 1;
      }
    } catch (error) {
      console.error('同時編集の確定の予約に失敗しました。', error);
    }
  }

  /**
   * 編集を文書へ確定する。確定は 1 つずつ実行し、並行して同じ版へ書き込まない。
   *
   * 文書が部屋の外で更新されていた場合や、編集できなくなった場合は、部屋を捨てて接続を閉じる。
   * 容量の超過など、再試行しても成功しない失敗は、接続へ知らせて編集を残す。
   */
  private commit(options: { sessionEnd?: boolean }): Promise<void> {
    this.commitChain = this.commitChain
      .then(() => this.runCommit(options))
      .then(() => this.scheduleCommit())
      .catch((error) => {
        // 後続の確定を止めないよう、失敗は記録して流す。
        console.error('同時編集の確定に失敗しました。', error);
      });
    return this.commitChain;
  }

  /** 部屋を捨てた後に、確定の予約とやり直しの回数を戻す。 */
  private async cancelCommitAlarm(): Promise<void> {
    this.idleCommitRetries = 0;
    this.commitAlarmSet = false;
    try {
      await this.ctx.storage.deleteAlarm();
    } catch (error) {
      console.error('同時編集の確定の予約の取り消しに失敗しました。', error);
    }
  }

  /** 確定の本体。確定の失敗は、記録して接続へ通知する。次の確定の予約は、呼び出し側が行う。 */
  private async runCommit(options: { sessionEnd?: boolean }): Promise<void> {
    this.flushNow();
    const request = this.core.beginCommit({
      now: new Date(),
      sessionEnd: options.sessionEnd,
    });
    if (!request) {
      return;
    }
    try {
      const result = await commitCollabContent(this.env, {
        documentId: request.documentId,
        baseContentKey: request.baseContentKey,
        markdown: request.markdown,
        title: request.title,
        description: request.description,
        createRevision: request.createRevision,
        actor: null,
      });
      switch (result.status) {
        case 'committed':
          this.idleCommitRetries = 0;
          this.blockedRevision = null;
          this.core.markCommitted(request, result);
          break;
        case 'conflict':
          this.core.discard(
            CLOSE_CODE_DOCUMENT_CHANGED,
            '文書が別の経路で更新されました。',
          );
          await this.cancelCommitAlarm();
          await this.releaseLease(request.documentId);
          break;
        case 'gone':
          this.core.discard(
            CLOSE_CODE_DOCUMENT_GONE,
            '文書が削除されたか、編集できない状態です。',
          );
          await this.cancelCommitAlarm();
          await this.releaseLease(request.documentId);
          break;
        case 'quota':
          this.blockedRevision = request.revision;
          this.core.reportCommitFailure(request, {
            type: 'error',
            reason: 'quota',
            message: result.message,
          });
          break;
        case 'too-large':
          this.blockedRevision = request.revision;
          this.core.reportCommitFailure(request, {
            type: 'error',
            reason: 'too-large',
            message: '本文が大きすぎるため、保存できません。',
          });
          break;
      }
    } catch (error) {
      console.error('同時編集の文書への保存に失敗しました。', error);
      this.core.reportCommitFailure(request, {
        type: 'error',
        reason: 'failed',
        message: '文書への保存に失敗しました。再試行します。',
      });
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
      console.error('同時編集の部屋の保存に失敗しました。', error);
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
    const attachment =
      socket.deserializeAttachment() as ConnectionAttachment | null;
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
