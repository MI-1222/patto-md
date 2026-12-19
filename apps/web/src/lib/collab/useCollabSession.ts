/**
 * 同時編集の参加を、React の画面から使うためのフック。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Awareness } from 'y-protocols/awareness';
import type { CollabConnection, CollabSnapshot } from './connection';
import { listPeers, type CollabPeer } from './identity';
import { createCollabSession, type CollabSession } from './session';

/**
 * 接続を持たない間の、既定のスナップショット。
 * 接続が無い間 (`useCollabSnapshot` に `null` を渡した間) だけに返す。接続を始めたという意味ではない。
 */
const IDLE_SNAPSHOT: CollabSnapshot = {
  state: 'connecting',
  synced: false,
  attempt: 0,
  closeReason: null,
  role: null,
  status: null,
  statusCount: 0,
};

/** 何もしない購読。 */
const NOOP_SUBSCRIBE = () => () => undefined;

/**
 * 同時編集に参加し、画面を離れるときに終了する。
 *
 * 参加の部品は、画面へ載せた後に作る (開発時の再実行で、破棄済みの部品を使い回さないため)。
 * 作るまでの間は `null` を返す。参加は、表示名の変更では作り直さない。
 *
 * @param options - 文書、接続先、認可に使うトークン、表示名。
 * @returns 参加の部品。作る前は `null`。
 */
export function useCollabSession(options: {
  documentId: string;
  apiBaseUrl: string;
  getToken: () => string | null;
  displayName: string;
}): CollabSession | null {
  const [entry, setEntry] = useState<{
    session: CollabSession;
    documentId: string;
    apiBaseUrl: string;
  } | null>(null);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const created = createCollabSession({
      documentId: options.documentId,
      apiBaseUrl: options.apiBaseUrl,
      getToken: () => latest.current.getToken(),
      displayName: latest.current.displayName,
    });
    created.connection.connect();
    setEntry({
      session: created,
      documentId: options.documentId,
      apiBaseUrl: options.apiBaseUrl,
    });
    return () => {
      created.destroy();
      setEntry(null);
    };
  }, [options.documentId, options.apiBaseUrl]);

  // 文書や接続先を切り替えた直後の描画では、破棄される前の参加を返さない。
  const session =
    entry &&
    entry.documentId === options.documentId &&
    entry.apiBaseUrl === options.apiBaseUrl
      ? entry.session
      : null;

  useEffect(() => {
    session?.setDisplayName(options.displayName);
  }, [session, options.displayName]);

  return session;
}

/**
 * 接続の状態を購読する。
 *
 * @param connection - 接続。まだ無い場合は `null`。
 * @returns 接続の状態のスナップショット。
 */
export function useCollabSnapshot(
  connection: CollabConnection | null,
): CollabSnapshot {
  return useSyncExternalStore(
    connection ? connection.subscribe : NOOP_SUBSCRIBE,
    connection ? connection.getSnapshot : () => IDLE_SNAPSHOT,
    () => IDLE_SNAPSHOT,
  );
}

/**
 * 参加者の一覧を購読する。
 *
 * @param awareness - 同時編集の awareness。まだ無い場合は `null`。
 * @returns 参加者の一覧。内容が変わらない間は、同じ配列を返す。
 */
export function useCollabPeers(awareness: Awareness | null): CollabPeer[] {
  const [peers, setPeers] = useState<CollabPeer[]>([]);

  useEffect(() => {
    if (!awareness) {
      setPeers([]);
      return;
    }
    const update = () => {
      const next = listPeers(awareness);
      setPeers((current) => (isSamePeers(current, next) ? current : next));
    };
    update();
    awareness.on('change', update);
    return () => {
      awareness.off('change', update);
    };
  }, [awareness]);

  return peers;
}

/** 2 つの参加者の一覧が、同じ内容か。 */
function isSamePeers(left: CollabPeer[], right: CollabPeer[]): boolean {
  return (
    left.length === right.length &&
    left.every((peer, index) => {
      const other = right[index];
      return (
        peer.clientId === other.clientId &&
        peer.name === other.name &&
        peer.color === other.color &&
        peer.isSelf === other.isSelf
      );
    })
  );
}
