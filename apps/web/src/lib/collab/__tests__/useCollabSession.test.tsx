// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CollabPeer } from '../identity';
import type { CollabSession } from '../session';
import {
  useCollabPeers,
  useCollabSession,
  useCollabSnapshot,
  useSaveTracking,
} from '../useCollabSession';
import { FakeRoom } from './fakeRoom';

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'http://localhost:8787';

/** フックの結果の記録。 */
interface Captured {
  session: CollabSession | null;
  synced: boolean;
  peers: CollabPeer[];
  dirty: boolean;
}

/** フックを使うだけの画面。 */
function Probe(props: {
  name: string;
  documentId?: string;
  captured: Captured;
  seen?: Array<CollabSession | null>;
}) {
  const session = useCollabSession({
    documentId: props.documentId ?? 'abc',
    apiBaseUrl: BASE,
    getToken: () => 'edit_token_value',
    displayName: props.name,
  });
  const snapshot = useCollabSnapshot(session?.connection ?? null);
  const peers = useCollabPeers(session?.awareness ?? null);
  props.seen?.push(session);
  props.captured.session = session;
  props.captured.synced = snapshot.synced;
  props.captured.peers = peers;
  props.captured.dirty = useSaveTracking(session, snapshot).dirty;
  return null;
}

describe('同時編集の参加のフック(`useCollabSession`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  /** 疑似の部屋へつなぐよう、`fetch` と `WebSocket` を差し替える。 */
  function installRoom(room: FakeRoom) {
    globalThis.fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ticket: 't', expiresAt: 'x', role: 'edit' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    ) as unknown as typeof fetch;
    globalThis.WebSocket = class {
      constructor(url: string) {
        return room.createSocket(url) as unknown as WebSocket;
      }
    } as unknown as typeof WebSocket;
  }

  /** 非同期の処理が落ち着くまで待つ。 */
  async function settle() {
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        await Promise.resolve();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }

  it('画面を載せると接続し、同期が済むと本文を受け取り、自分が参加者に載る。', async () => {
    installRoom(new FakeRoom('初期の本文'));
    const captured: Captured = {
      session: null,
      synced: false,
      peers: [],
      dirty: false,
    };

    await act(async () => {
      root.render(<Probe name="山田" captured={captured} />);
    });
    await settle();

    expect(captured.synced).toBe(true);
    expect(captured.session?.ytext.toString()).toBe('初期の本文');
    expect(captured.peers).toEqual([
      expect.objectContaining({ name: '山田', isSelf: true }),
    ]);
  });

  it('同期の直後は未保存とせず、その後の編集で未保存にする。', async () => {
    installRoom(new FakeRoom('初期の本文'));
    const captured: Captured = {
      session: null,
      synced: false,
      peers: [],
      dirty: false,
    };
    await act(async () => {
      root.render(<Probe name="山田" captured={captured} />);
    });
    await settle();
    expect(captured.synced).toBe(true);
    expect(captured.dirty).toBe(false);

    await act(async () => {
      captured.session!.ytext.insert(0, '足した');
    });

    expect(captured.dirty).toBe(true);
  });

  it('同期の前の自分の編集も、未保存に数える。', async () => {
    // チケットの取得が終わらず、同期の前の状態が続くようにする。
    globalThis.fetch = vi.fn(
      () => new Promise<Response>(() => undefined),
    ) as unknown as typeof fetch;
    const captured: Captured = {
      session: null,
      synced: false,
      peers: [],
      dirty: false,
    };
    await act(async () => {
      root.render(<Probe name="山田" captured={captured} />);
    });
    expect(captured.synced).toBe(false);

    await act(async () => {
      captured.session!.ytext.insert(0, '先に打った');
    });

    expect(captured.dirty).toBe(true);
  });

  it('文書を切り替えると、前の文書の未保存の表示を引き継がない。', async () => {
    installRoom(new FakeRoom('初期の本文'));
    const captured: Captured = {
      session: null,
      synced: false,
      peers: [],
      dirty: false,
    };
    await act(async () => {
      root.render(<Probe name="山田" documentId="aaa" captured={captured} />);
    });
    await settle();
    await act(async () => {
      captured.session!.ytext.insert(0, '足した');
    });
    expect(captured.dirty).toBe(true);

    await act(async () => {
      root.render(<Probe name="山田" documentId="bbb" captured={captured} />);
    });
    await settle();

    expect(captured.synced).toBe(true);
    expect(captured.dirty).toBe(false);
  });

  it('表示名を変えても、参加は作り直さず、参加者の名前だけが変わる。', async () => {
    installRoom(new FakeRoom());
    const captured: Captured = {
      session: null,
      synced: false,
      peers: [],
      dirty: false,
    };
    await act(async () => {
      root.render(<Probe name="山田" captured={captured} />);
    });
    await settle();
    const first = captured.session;

    await act(async () => {
      root.render(<Probe name="山田太郎" captured={captured} />);
    });
    await settle();

    expect(captured.session).toBe(first);
    expect(captured.peers.map((peer) => peer.name)).toEqual(['山田太郎']);
  });

  it('文書を切り替えた直後の描画では、破棄される前の参加を返さない。', async () => {
    installRoom(new FakeRoom());
    const captured: Captured = {
      session: null,
      synced: false,
      peers: [],
      dirty: false,
    };
    await act(async () => {
      root.render(<Probe name="山田" documentId="aaa" captured={captured} />);
    });
    await settle();
    const first = captured.session;
    const seen: Array<CollabSession | null> = [];

    await act(async () => {
      root.render(
        <Probe name="山田" documentId="bbb" captured={captured} seen={seen} />,
      );
    });
    await settle();

    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain(first);
    expect(captured.session).not.toBe(first);
    expect(captured.session).not.toBeNull();
  });

  it('画面を外すと、接続を終了する。', async () => {
    installRoom(new FakeRoom());
    const captured: Captured = {
      session: null,
      synced: false,
      peers: [],
      dirty: false,
    };
    await act(async () => {
      root.render(<Probe name="山田" captured={captured} />);
    });
    await settle();
    const connection = captured.session!.connection;

    await act(async () => {
      root.unmount();
    });

    expect(connection.getSnapshot().state).toBe('closed');
    expect(connection.getSnapshot().closeReason).toBe('ended');
    root = createRoot(container);
  });
});
