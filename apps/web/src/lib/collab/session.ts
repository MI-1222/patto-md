/**
 * 同時編集の 1 回の参加に必要な部品 (文書、awareness、接続) を、まとめて作る。
 *
 * @module
 */

import { COLLAB_TEXT_NAME } from '@patto-md/shared';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { createAwarenessGate, type AwarenessGate } from './awarenessGate';
import { CollabConnection, type WebSocketLike } from './connection';
import { createCollabUser } from './identity';
import { buildCollabWebSocketUrl, requestCollabTicket } from './ticket';

/** 同時編集の参加の設定。 */
export interface CollabSessionOptions {
  /** 文書の ID。 */
  documentId: string;
  /** 接続先 API のベース URL。 */
  apiBaseUrl: string;
  /** チケットの取得に使うトークンを返す。所有者のセッションで認可する場合は `null`。接続のたびに呼ぶ。 */
  getToken: () => string | null;
  /** 自分の表示名。 */
  displayName: string;
  /** `WebSocket` を作る。テストで差し替える。 */
  createWebSocket?: (url: string) => WebSocketLike;
}

/** 同時編集の 1 回の参加。 */
export interface CollabSession {
  doc: Y.Doc;
  /** 本文。 */
  ytext: Y.Text;
  /** カーソルと参加者の表示。 */
  awareness: Awareness;
  /** エディタへ渡す、他の参加者のカーソルの更新を保留できる awareness の窓口。 */
  gate: AwarenessGate;
  connection: CollabConnection;
  /**
   * 自分の表示名を変える。
   *
   * @param name - 新しい表示名。
   */
  setDisplayName(name: string): void;
  /** 接続を終了し、部品を破棄する。 */
  destroy(): void;
}

/**
 * 同時編集の参加の部品を作る。接続は、`connection.connect()` を呼ぶまで始めない。
 *
 * @param options - 参加の設定。
 * @returns 参加の部品。
 */
export function createCollabSession(
  options: CollabSessionOptions,
): CollabSession {
  const doc = new Y.Doc();
  const ytext = doc.getText(COLLAB_TEXT_NAME);
  const awareness = new Awareness(doc);
  awareness.setLocalStateField(
    'user',
    createCollabUser(options.displayName, doc.clientID),
  );
  const gate = createAwarenessGate(awareness);
  const connection = new CollabConnection({
    doc,
    awareness,
    getTicket: () =>
      requestCollabTicket(options.documentId, {
        token: options.getToken(),
        baseUrl: options.apiBaseUrl,
      }),
    buildUrl: (ticket) =>
      buildCollabWebSocketUrl(options.apiBaseUrl, options.documentId, ticket),
    createWebSocket: options.createWebSocket,
  });

  return {
    doc,
    ytext,
    awareness,
    gate,
    connection,
    setDisplayName(name) {
      awareness.setLocalStateField(
        'user',
        createCollabUser(name, doc.clientID),
      );
    },
    destroy() {
      connection.destroy();
      awareness.destroy();
      doc.destroy();
    },
  };
}
