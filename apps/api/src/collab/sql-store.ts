/**
 * 同時編集の部屋の状態を、Durable Objects の SQLite へ保存する `RoomStore`。
 *
 * SQLite の 1 行は 2 MB が上限のため、Yjs の状態は 1 MiB ごとに分けて保存する。
 *
 * Durable Objects の SQLite は、書き込んだ行数に日次の上限がある (Free プラン)。
 * 保存は編集中に数秒ごとに繰り返されるため、保存先の現在の中身と比べ、変わった行だけを書く。
 * 読み出しの行数にも上限はあるが、書き込みに比べて大きく余裕があるため、比較のために読む。
 *
 * @module
 */

import type { CommitMeta, RoomSnapshot, RoomStore } from './room.ts';

/** 状態を分けて保存するときの 1 行の大きさ (バイト)。 */
export const STATE_CHUNK_BYTES = 1024 * 1024;

/** `SqlStorage` のうち、この保存先が使う部分。 */
export interface SqlLike {
  exec(
    query: string,
    ...bindings: unknown[]
  ): { toArray(): Array<Record<string, unknown>> };
}

/** 保存先の作成に必要な、Durable Objects の保存の機能。 */
export interface SqlStoreOptions {
  /** `ctx.storage.sql`。 */
  sql: SqlLike;
  /** `ctx.storage.transactionSync`。同期的に、全体を 1 つの書き込みとして実行する。 */
  transaction: <T>(callback: () => T) => T;
}

/**
 * SQLite を保存先とする `RoomStore` を作る。表が無ければ作る。
 *
 * @param options - SQL と、トランザクションの機能。
 * @returns 保存先。
 */
export function createSqlRoomStore(options: SqlStoreOptions): RoomStore {
  const { sql, transaction } = options;
  sql.exec(
    'CREATE TABLE IF NOT EXISTS room_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS room_state (idx INTEGER PRIMARY KEY, data BLOB NOT NULL)',
  );

  return {
    load(): RoomSnapshot {
      const meta = new Map(
        sql
          .exec('SELECT key, value FROM room_meta')
          .toArray()
          .map((row) => [String(row.key), String(row.value)]),
      );
      const chunks = sql
        .exec('SELECT data FROM room_state ORDER BY idx')
        .toArray()
        .map((row) => new Uint8Array(row.data as ArrayBuffer));
      return {
        state: chunks.length > 0 ? concatenate(chunks) : null,
        seeded: meta.get('seeded') === '1',
        baseContentKey: meta.get('baseContentKey') ?? null,
        documentId: meta.get('documentId') ?? null,
        uncommitted: meta.get('uncommitted') === '1',
        pendingMeta: parsePendingMeta(meta.get('pendingMeta')),
        lastRevisionAt: meta.get('lastRevisionAt') ?? null,
        saveRequested: meta.get('saveRequested') === '1',
      };
    },

    save(snapshot: RoomSnapshot): void {
      transaction(() => {
        saveState(sql, snapshot.state);
        const current = new Map(
          sql
            .exec('SELECT key, value FROM room_meta')
            .toArray()
            .map((row) => [String(row.key), String(row.value)]),
        );
        const desired: Array<[string, string | null]> = [
          ['seeded', snapshot.seeded ? '1' : '0'],
          ['baseContentKey', snapshot.baseContentKey],
          ['documentId', snapshot.documentId ?? null],
          ['uncommitted', snapshot.uncommitted ? '1' : '0'],
          [
            'pendingMeta',
            snapshot.pendingMeta ? JSON.stringify(snapshot.pendingMeta) : null,
          ],
          ['lastRevisionAt', snapshot.lastRevisionAt ?? null],
          ['saveRequested', snapshot.saveRequested ? '1' : '0'],
        ];
        for (const [key, value] of desired) {
          syncMeta(sql, current, key, value);
        }
      });
    },

    clear(): void {
      transaction(() => {
        sql.exec('DELETE FROM room_state');
        sql.exec('DELETE FROM room_meta');
      });
    },
  };
}

/** メタ情報を 1 件書く。 */
function upsertMeta(sql: SqlLike, key: string, value: string): void {
  sql.exec(
    'INSERT INTO room_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    value,
  );
}

/**
 * Yjs の状態を、保存済みのチャンクと比べ、変わったチャンクだけを書く。
 * 新しい状態より後ろに残ったチャンクは消す。
 */
function saveState(sql: SqlLike, state: Uint8Array | null): void {
  const stored = new Map(
    sql
      .exec('SELECT idx, data FROM room_state')
      .toArray()
      .map((row) => [Number(row.idx), new Uint8Array(row.data as ArrayBuffer)]),
  );
  let count = 0;
  if (state) {
    for (
      let offset = 0;
      offset < state.byteLength;
      offset += STATE_CHUNK_BYTES, count += 1
    ) {
      const chunk = state.slice(offset, offset + STATE_CHUNK_BYTES);
      const previous = stored.get(count);
      if (previous && isSameBytes(previous, chunk)) {
        continue;
      }
      sql.exec(
        'INSERT INTO room_state (idx, data) VALUES (?, ?) ON CONFLICT(idx) DO UPDATE SET data = excluded.data',
        count,
        // `SqlStorage` は、`ArrayBuffer` を BLOB として受け取る (`slice` は複製のため、`buffer` は範囲の分だけになる)。
        chunk.buffer,
      );
    }
  }
  if ([...stored.keys()].some((idx) => idx >= count)) {
    sql.exec('DELETE FROM room_state WHERE idx >= ?', count);
  }
}

/** 2 つのバイト列の内容が等しいか。 */
function isSameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

/**
 * メタ情報 1 件を、保存済みの値と違う場合だけ書く。
 * `null` なら、記録があるときだけ消す。
 */
function syncMeta(
  sql: SqlLike,
  current: Map<string, string>,
  key: string,
  value: string | null,
): void {
  if (value === null) {
    if (current.has(key)) {
      sql.exec('DELETE FROM room_meta WHERE key = ?', key);
    }
  } else if (current.get(key) !== value) {
    upsertMeta(sql, key, value);
  }
}

/** 分けて保存した状態を、1 つにつなぐ。 */
function concatenate(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

/** 保存した題名と概要の JSON を読む。読めない場合は `null`。 */
function parsePendingMeta(value: string | undefined): CommitMeta | null {
  if (value === undefined) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as CommitMeta)
      : null;
  } catch {
    return null;
  }
}
