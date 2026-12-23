/**
 * 同時編集の同期の中核 (Durable Objects の外に出せる純粋なロジック)。
 *
 * `y-protocols` の sync と、awareness (カーソルや参加者の表示) の中継を扱う。
 * `y-protocols` の `Awareness` は、期限切れの検査にタイマー (`setInterval`) を持つ。
 * タイマーがあると Durable Objects が休止できないため、awareness は自前の最小の中継で実装する。
 * メッセージの形式は `y-protocols` と同じで、`y-codemirror.next` などの既存のクライアントがそのまま使える。
 *
 * @module
 */

import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';
import {
  COLLAB_MESSAGE_AWARENESS,
  COLLAB_MESSAGE_META,
  COLLAB_MESSAGE_SAVE,
  COLLAB_MESSAGE_STATUS,
  COLLAB_MESSAGE_SYNC,
  COLLAB_TEXT_NAME as SHARED_COLLAB_TEXT_NAME,
  type CollabStatusPayload,
} from '@patto-md/shared';
import * as Y from 'yjs';

/** メッセージの種別: 文書の同期。 */
export const MESSAGE_SYNC = COLLAB_MESSAGE_SYNC;

/** メッセージの種別: awareness (カーソルや参加者の表示)。 */
export const MESSAGE_AWARENESS = COLLAB_MESSAGE_AWARENESS;

/** メッセージの種別: 保存する題名と概要 (クライアントから)。内容は JSON の文字列。 */
export const MESSAGE_META = COLLAB_MESSAGE_META;

/** メッセージの種別: 版を残す保存の要求 (クライアントから)。内容は無い。 */
export const MESSAGE_SAVE = COLLAB_MESSAGE_SAVE;

/** メッセージの種別: 保存の状態の通知 (サーバーから)。内容は JSON の文字列。 */
export const MESSAGE_STATUS = COLLAB_MESSAGE_STATUS;

/** 題名と概要のメッセージの大きさの上限 (バイト)。 */
export const MAX_META_MESSAGE_BYTES = 8 * 1024;

/** 本文を持つ `Y.Text` の名前。クライアントも同じ名前で開く。 */
export const COLLAB_TEXT_NAME = SHARED_COLLAB_TEXT_NAME;

/** 1 件の awareness の更新のうち、受け付ける状態の JSON の最大の長さ。 */
const MAX_AWARENESS_STATE_LENGTH = 4096;

/** 1 つの接続が持てる awareness のクライアントの数の上限。 */
const MAX_AWARENESS_CLIENTS_PER_CONNECTION = 8;

/** 1 件のメッセージの大きさの上限 (バイト)。これを超えるメッセージは受け付けず、接続を閉じる。 */
export const MAX_COLLAB_MESSAGE_BYTES = 1024 * 1024;

/** 本文の大きさの上限 (UTF-16 の文字数)。取り込み後にこれを超える文書は、受け付けない。 */
export const MAX_COLLAB_TEXT_LENGTH = 1_000_000;

/** 本文の更新に許す、項目の内容の種別 (Yjs の内部の番号)。削除の印 (1) と文字列 (4)。 */
const ALLOWED_CONTENT_REFS: ReadonlySet<number> = new Set([1, 4]);

/** 保持する退出済みの awareness の項目の数の上限。超えたら、古いものから捨てる。 */
const MAX_RELEASED_AWARENESS_ENTRIES = 256;

/** 受信したメッセージが、上限や形式の検査に反した場合に投げる例外。呼び出し側は、その接続を閉じる。 */
export class CollabProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CollabProtocolError';
  }
}

/** 受信したメッセージを処理した結果。 */
export interface ReceiveResult {
  /** 送信元の接続へだけ返すメッセージ。 */
  replies: Uint8Array[];
  /** 送信元を除く、すべての接続へ送るメッセージ。 */
  broadcasts: Uint8Array[];
  /** 本文の更新を取り込んだか。 */
  changedDocument: boolean;
  /** 読み取り専用の接続からの、本文を変える更新を捨てたか。呼び出し側が、接続の閉鎖などで知らせられる。 */
  rejectedWrite: boolean;
  /**
   * 利用者の操作とみなせるか。同期のメッセージ。読み取り専用の接続は、常に `false`。
   * awareness は含めない。状態が変わったかは、呼び出し側が `awarenessFingerprint` を、直前の値と比べて判断する。
   */
  activity: boolean;
  /**
   * 受け取った awareness の内容 (クライアントと状態。時計は除く) の指紋。awareness でなければ `null`。
   * 状態が同じ送り直し (生存の知らせ) は、同じ指紋になる。
   * 部屋は休止すると、中継が持つ状態を失うため、接続ごとの比較は、休止をまたいで残る場所に持たせる。
   */
  awarenessFingerprint: string | null;
}

/** 受信の設定。 */
export interface ReceiveOptions {
  /** `true` の接続からは、本文を変える更新を取り込まず、awareness も受け付けない。 */
  readOnly: boolean;
}

/** awareness の 1 クライアント分の状態。 */
interface AwarenessEntry {
  clock: number;
  /** 状態の JSON 文字列。退出は `null` の JSON (`"null"`)。 */
  state: string;
}

/**
 * awareness の内容の指紋を作る。時計は含めないため、状態が同じ送り直しは、同じ指紋になる。
 * 暗号の強度は要らない。操作の有無の判定に使うだけで、衝突しても、操作を 1 回数え損なう程度である (FNV-1a の 32 ビット)。
 */
function fingerprintAwareness(
  items: ReadonlyArray<{ clientId: number; state: string }>,
): string {
  let hash = 0x811c9dc5;
  // 状態は任意の文字列のため、区切り文字ではなく JSON で連結し、項目の境目を曖昧にしない。
  const text = JSON.stringify(items.map((item) => [item.clientId, item.state]));
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

/**
 * awareness の更新を、中継するための最小の実装。
 *
 * クライアントごとの最新の状態を保ち、新しい接続へ全体を渡す。
 * 接続が閉じたときは、その接続が持つクライアントの退出を、他の接続へ知らせる。
 */
export class AwarenessRelay {
  private readonly entries = new Map<number, AwarenessEntry>();
  private readonly owners = new Map<string, Set<number>>();

  /**
   * awareness の更新を取り込み、他の接続へ中継する更新を返す。
   *
   * 時計 (`clock`) が古い項目と、他の接続が持つクライアントの項目、大きすぎる状態は捨てる。
   *
   * @param update - `y-protocols` の awareness の更新 (クライアント数、続く各項目)。
   * @param connectionId - 送信元の接続の識別子。
   * @param outcome - 指定すると、取り込んだ内容 (クライアントと状態。時計は除く) の指紋を `fingerprint` へ書く。取り込んだ項目が無ければ、書かない。
   * @returns 中継する更新。取り込む項目が無い場合は `null`。
   */
  apply(
    update: Uint8Array,
    connectionId: string,
    outcome?: { fingerprint: string },
  ): Uint8Array | null {
    // 途中で壊れた更新が、一部だけ反映されないよう、全体を読み取ってから反映する。
    const decoder = decoding.createDecoder(update);
    const count = decoding.readVarUint(decoder);
    const items: Array<{ clientId: number; clock: number; state: string }> = [];
    for (let index = 0; index < count; index += 1) {
      items.push({
        clientId: decoding.readVarUint(decoder),
        clock: decoding.readVarUint(decoder),
        state: decoding.readVarString(decoder),
      });
    }

    const accepted: Array<{ clientId: number; entry: AwarenessEntry }> = [];
    const owned = this.owners.get(connectionId) ?? new Set<number>();

    for (const { clientId, clock, state } of items) {
      if (!isAcceptableAwarenessState(state)) {
        continue;
      }
      const current = this.entries.get(clientId);
      // 再接続した接続が、旧い接続の close より先に届いても、同じクライアントとして引き継げるようにする。
      // 他の接続の持ち分は、旧い接続の退出の通知で退出させないよう、持ち主を付け替える。
      const ownerId = this.findOwner(clientId);
      // 退出済みの項目は、同じクライアントの再接続を迎えるため、時計に関わらず置き換える。
      if (current && current.state !== 'null' && current.clock >= clock) {
        continue;
      }
      if (!owned.has(clientId)) {
        if (owned.size >= MAX_AWARENESS_CLIENTS_PER_CONNECTION) {
          continue;
        }
        owned.add(clientId);
      }
      if (ownerId !== null && ownerId !== connectionId) {
        this.owners.get(ownerId)?.delete(clientId);
      }
      // 退出を知らせたクライアントは、接続の持ち分の数に数えない。
      if (state === 'null') {
        owned.delete(clientId);
      }
      const entry = { clock, state };
      this.entries.set(clientId, entry);
      accepted.push({ clientId, entry });
    }

    if (owned.size > 0) {
      this.owners.set(connectionId, owned);
    }
    // 指紋は、取り込んだ項目だけから作る。時計が古い項目や、他の接続が持つ項目は、操作にしない。
    if (outcome && accepted.length > 0) {
      outcome.fingerprint = fingerprintAwareness(
        accepted.map(({ clientId, entry }) => ({
          clientId,
          state: entry.state,
        })),
      );
    }
    return accepted.length > 0 ? encodeAwareness(accepted) : null;
  }

  /** 保持している項目の数 (退出済みを含む)。検査に使う。 */
  size(): number {
    return this.entries.size;
  }

  /**
   * 退出していない全クライアントの状態を、1 つの更新にして返す。
   *
   * @returns 全体の更新。状態が無い場合は `null`。
   */
  snapshot(): Uint8Array | null {
    const live = [...this.entries.entries()]
      .filter(([, entry]) => entry.state !== 'null')
      .map(([clientId, entry]) => ({ clientId, entry }));
    return live.length > 0 ? encodeAwareness(live) : null;
  }

  /**
   * 接続が閉じたときに、その接続のクライアントを退出させ、他の接続へ知らせる更新を返す。
   *
   * @param connectionId - 閉じた接続の識別子。
   * @returns 退出の更新。持っていたクライアントが無い場合は `null`。
   */
  release(connectionId: string): Uint8Array | null {
    const owned = this.owners.get(connectionId);
    this.owners.delete(connectionId);
    if (!owned || owned.size === 0) {
      return null;
    }
    const removed: Array<{ clientId: number; entry: AwarenessEntry }> = [];
    for (const clientId of owned) {
      const current = this.entries.get(clientId);
      if (!current) {
        continue;
      }
      const entry = { clock: current.clock + 1, state: 'null' };
      // 挿入の順を「退出した順」にするため、いったん消して入れ直す。
      this.entries.delete(clientId);
      this.entries.set(clientId, entry);
      removed.push({ clientId, entry });
    }
    this.pruneReleased();
    return removed.length > 0 ? encodeAwareness(removed) : null;
  }

  /** 退出済みの項目が上限を超えたら、古いものから捨てる (`Map` は挿入の順を保つ)。 */
  private pruneReleased(): void {
    const released = [...this.entries.entries()].filter(
      ([, entry]) => entry.state === 'null',
    );
    for (const [clientId] of released.slice(
      0,
      Math.max(0, released.length - MAX_RELEASED_AWARENESS_ENTRIES),
    )) {
      this.entries.delete(clientId);
    }
  }

  /** クライアントを持つ接続を探す。 */
  private findOwner(clientId: number): string | null {
    for (const [connectionId, owned] of this.owners) {
      if (owned.has(clientId)) {
        return connectionId;
      }
    }
    return null;
  }
}

/**
 * 更新が、本文 (`COLLAB_TEXT_NAME`) 以外のルートの型へ書き込まないかを、取り込む前に判定する。
 *
 * 更新を復号し (文書へは取り込まない)、ルートの型の名前を持つ項目が、本文の名前だけであることを確かめる。
 *
 * @param update - Yjs の更新。
 * @returns 受け付ける場合は `true`。復号できない更新は `false`。
 */
function isAcceptableUpdateShape(update: Uint8Array): boolean {
  try {
    return Y.decodeUpdate(update).structs.every((struct) => {
      const item = struct as {
        parent?: unknown;
        content?: { getRef(): number };
      };
      const isTextRoot =
        typeof item.parent !== 'string' || item.parent === COLLAB_TEXT_NAME;
      // 本文は、文字列と削除の印だけで足りる。型の入れ子や埋め込みなどは、本文を意図しない形にするため断る。
      const isPlainContent =
        item.content === undefined ||
        ALLOWED_CONTENT_REFS.has(item.content.getRef());
      return isTextRoot && isPlainContent;
    });
  } catch {
    return false;
  }
}

/**
 * awareness の状態として中継してよいかを判定する。
 *
 * 長さが上限以内で、JSON として解釈でき、オブジェクトか `null` のものだけを受け付ける。
 * 壊れた JSON を中継すると、受け取った側の `y-protocols` が例外を投げ、全員の表示が壊れる。
 *
 * @param state - 状態の JSON 文字列。
 * @returns 受け付ける場合は `true`。
 */
function isAcceptableAwarenessState(state: string): boolean {
  if (state.length > MAX_AWARENESS_STATE_LENGTH) {
    return false;
  }
  try {
    const parsed: unknown = JSON.parse(state);
    return (
      parsed === null || (typeof parsed === 'object' && !Array.isArray(parsed))
    );
  } catch {
    return false;
  }
}

/**
 * awareness の項目を、`y-protocols` の更新の形式へ符号化する。
 *
 * @param items - クライアントの識別子と状態。
 * @returns 更新のバイト列。
 */
function encodeAwareness(
  items: Array<{ clientId: number; entry: AwarenessEntry }>,
): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, items.length);
  for (const { clientId, entry } of items) {
    encoding.writeVarUint(encoder, clientId);
    encoding.writeVarUint(encoder, entry.clock);
    encoding.writeVarString(encoder, entry.state);
  }
  return encoding.toUint8Array(encoder);
}

/**
 * awareness のメッセージ (種別つき) を作る。
 *
 * @param update - awareness の更新。
 * @returns 送信するバイト列。
 */
function wrapAwareness(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(encoder, update);
  return encoding.toUint8Array(encoder);
}

/** 保存の状態の通知の内容。 */
export type StatusPayload = CollabStatusPayload;

/**
 * 保存の状態の通知を、メッセージ (種別つき) にする。
 *
 * @param payload - 通知の内容。
 * @returns 送信するバイト列。
 */
export function encodeStatusMessage(payload: StatusPayload): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_STATUS);
  encoding.writeVarString(encoder, JSON.stringify(payload));
  return encoding.toUint8Array(encoder);
}

/**
 * 本文の更新を、同期のメッセージ (種別つき) にする。
 *
 * @param update - Yjs の更新。
 * @returns 送信するバイト列。
 */
export function encodeUpdateMessage(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

/**
 * 1 つの文書の同期の状態。Durable Objects の中で、文書ごとに 1 つ持つ。
 */
export class CollabSync {
  /** 同期の対象の Yjs の文書。 */
  readonly doc: Y.Doc;

  private readonly awareness = new AwarenessRelay();
  /** 初期の本文を投入済みか。空の本文を投入しても、再投入を防ぐ。 */
  private seeded: boolean;
  private readonly updateListeners = new Set<
    (update: Uint8Array, origin: unknown) => void
  >();

  /**
   * @param initialUpdate - 保存済みの Yjs の状態 (更新の形式)。無ければ空の文書から始める。
   * @param seeded - 初期の本文を投入済みか。空の本文を投入した文書は、Yjs の状態が空のままのため、別に覚える。
   */
  constructor(initialUpdate?: Uint8Array, seeded = false) {
    this.seeded = seeded;
    this.doc = new Y.Doc();
    if (initialUpdate) {
      Y.applyUpdate(this.doc, initialUpdate, 'restore');
    }
    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      for (const listener of this.updateListeners) {
        listener(update, origin);
      }
    });
  }

  /**
   * 文書の更新を購読する。接続から取り込んだ更新は、`origin` に接続の識別子が入る。
   * 初期の本文の投入の更新は、`origin` が文字列の `seed` になる。
   * 保存済みの状態の復元はコンストラクターで行うため、購読者へは通知しない。
   *
   * @param listener - 更新のたびに呼ぶ関数。
   * @returns 購読を解除する関数。
   */
  onUpdate(
    listener: (update: Uint8Array, origin: unknown) => void,
  ): () => void {
    this.updateListeners.add(listener);
    return () => this.updateListeners.delete(listener);
  }

  /** 本文の全体を返す。 */
  getText(): string {
    return this.doc.getText(COLLAB_TEXT_NAME).toString();
  }

  /** 初期の本文を投入済みか。保存して、復元時に `CollabSync` の引数へ渡す。 */
  hasSeeded(): boolean {
    return this.seeded;
  }

  /** 文書が空の (一度も更新を取り込んでおらず、初期の本文も投入していない) 状態か。 */
  isEmpty(): boolean {
    return !this.seeded && this.doc.store.clients.size === 0;
  }

  /**
   * 初期の本文を投入する。文書が空の場合だけ行う。
   *
   * @param text - 投入する本文。改行は LF に揃える。
   * @returns 投入した場合は `true`。
   * @throws {CollabProtocolError} 本文が上限 (`MAX_COLLAB_TEXT_LENGTH`) を超える場合。
   */
  seed(text: string): boolean {
    if (!this.isEmpty()) {
      return false;
    }
    const normalized = text.replace(/\r\n?/g, '\n');
    if (normalized.length > MAX_COLLAB_TEXT_LENGTH) {
      throw new CollabProtocolError('本文が大きすぎます。');
    }
    this.seeded = true;
    this.doc.transact(() => {
      this.doc.getText(COLLAB_TEXT_NAME).insert(0, normalized);
    }, 'seed');
    return true;
  }

  /**
   * 文書の全体を、Yjs の更新として返す。保存に使う。
   *
   * @returns 全体の更新。
   */
  encodeState(): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc);
  }

  /**
   * 接続の直後に、その接続へ送るメッセージを返す。
   *
   * 同期の開始 (step 1) と、いまの awareness の全体である。
   *
   * @returns 送信するメッセージ。
   */
  greeting(): Uint8Array[] {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    const messages: Uint8Array[] = [encoding.toUint8Array(encoder)];
    const snapshot = this.awareness.snapshot();
    if (snapshot) {
      messages.push(wrapAwareness(snapshot));
    }
    return messages;
  }

  /**
   * 接続から受信したメッセージを処理する。
   *
   * 形式が壊れたメッセージ、大きさの上限を超えるメッセージと本文は、`CollabProtocolError` を投げる。
   * 呼び出し側は、その接続を閉じる。
   *
   * @param connectionId - 送信元の接続の識別子。
   * @param data - 受信したバイト列。
   * @param options - 受信の設定。
   * @returns 返信と中継するメッセージ。
   */
  receive(
    connectionId: string,
    data: Uint8Array,
    options: ReceiveOptions,
  ): ReceiveResult {
    try {
      return this.receiveUnchecked(connectionId, data, options);
    } catch (error) {
      throw error instanceof CollabProtocolError
        ? error
        : new CollabProtocolError(
            `メッセージを解釈できません: ${error instanceof Error ? error.message : String(error)}。`,
          );
    }
  }

  /** 例外の種別を揃える前の、受信の処理の本体。 */
  private receiveUnchecked(
    connectionId: string,
    data: Uint8Array,
    options: ReceiveOptions,
  ): ReceiveResult {
    if (data.byteLength > MAX_COLLAB_MESSAGE_BYTES) {
      throw new CollabProtocolError('メッセージが大きすぎます。');
    }
    const result: ReceiveResult = {
      replies: [],
      broadcasts: [],
      changedDocument: false,
      rejectedWrite: false,
      activity: false,
      awarenessFingerprint: null,
    };
    const decoder = decoding.createDecoder(data);
    const messageType = decoding.readVarUint(decoder);

    if (messageType === MESSAGE_SYNC) {
      this.receiveSync(connectionId, decoder, options, result);
      result.activity = !options.readOnly;
    } else if (messageType === MESSAGE_AWARENESS) {
      if (options.readOnly) {
        return result;
      }
      const outcome = { fingerprint: '' };
      const relayed = this.awareness.apply(
        decoding.readVarUint8Array(decoder),
        connectionId,
        outcome,
      );
      // 取り込んだ項目が無ければ、指紋は空で、操作にしない。
      result.awarenessFingerprint = outcome.fingerprint || null;
      if (relayed) {
        result.broadcasts.push(wrapAwareness(relayed));
      }
    } else {
      throw new Error(`未知のメッセージの種別です: ${messageType}。`);
    }
    return result;
  }

  /**
   * 接続が閉じたときの後始末をし、他の接続へ送るメッセージを返す。
   *
   * @param connectionId - 閉じた接続の識別子。
   * @returns 退出を知らせるメッセージ。
   */
  disconnect(connectionId: string): Uint8Array[] {
    const removal = this.awareness.release(connectionId);
    return removal ? [wrapAwareness(removal)] : [];
  }

  /**
   * 更新を取り込むと、本文が上限を超えるかを判定する。
   *
   * 挿入される文字数は更新のバイト数を超えないため、上限に届き得ない場合は、取り込みの前に即座に通す。
   * 届き得る場合だけ、現在の状態の複製に取り込んで、正確な長さを確かめる (上限の近くでだけ重くなる)。
   */
  private wouldExceedTextLimit(update: Uint8Array): boolean {
    const currentLength = this.doc.getText(COLLAB_TEXT_NAME).length;
    if (currentLength + update.byteLength <= MAX_COLLAB_TEXT_LENGTH) {
      return false;
    }
    const scratch = new Y.Doc();
    try {
      Y.applyUpdate(scratch, this.encodeState());
      Y.applyUpdate(scratch, update);
      return scratch.getText(COLLAB_TEXT_NAME).length > MAX_COLLAB_TEXT_LENGTH;
    } finally {
      scratch.destroy();
    }
  }

  /** 同期のメッセージを処理する。読み取り専用の接続からは、本文を変える更新を取り込まない。 */
  private receiveSync(
    connectionId: string,
    decoder: decoding.Decoder,
    options: ReceiveOptions,
    result: ReceiveResult,
  ): void {
    const syncType = decoding.readVarUint(decoder);
    if (syncType === syncProtocol.messageYjsSyncStep1) {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeSyncStep2(
        encoder,
        this.doc,
        decoding.readVarUint8Array(decoder),
      );
      result.replies.push(encoding.toUint8Array(encoder));
      return;
    }
    if (
      syncType !== syncProtocol.messageYjsSyncStep2 &&
      syncType !== syncProtocol.messageYjsUpdate
    ) {
      throw new Error(`未知の同期メッセージの種別です: ${syncType}。`);
    }
    const update = decoding.readVarUint8Array(decoder);
    if (options.readOnly) {
      result.rejectedWrite = true;
      return;
    }
    if (!isAcceptableUpdateShape(update)) {
      throw new CollabProtocolError('不正な更新です。');
    }
    if (this.wouldExceedTextLimit(update)) {
      throw new CollabProtocolError('本文が大きすぎます。');
    }
    Y.applyUpdate(this.doc, update, connectionId);
    result.changedDocument = true;
    // 依存する更新が足りない更新は、文書へ統合されず、保留として残る。残すと以後の更新の判定を妨げるため、捨てる。
    // 送信元は接続を閉じられ、再接続の同期で、足りない状態を取り直す。
    if (
      this.doc.store.pendingStructs !== null ||
      this.doc.store.pendingDs !== null
    ) {
      this.doc.store.pendingStructs = null;
      this.doc.store.pendingDs = null;
      throw new CollabProtocolError('依存する更新が足りません。');
    }
  }
}
