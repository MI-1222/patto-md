import {
  COLLAB_CLOSE_ACCESS_CHANGED,
  COLLAB_CLOSE_DOCUMENT_CHANGED,
  COLLAB_CLOSE_DOCUMENT_GONE,
  COLLAB_CLOSE_IDLE,
  COLLAB_CLOSE_PROTOCOL_VIOLATION,
  COLLAB_CLOSE_ROOM_FULL,
  COLLAB_CLOSE_ROOM_NOT_READY,
  COLLAB_CLOSE_SESSION_LIMIT,
  COLLAB_CLOSE_DAILY_LIMIT,
  COLLAB_ERROR_DAILY_LIMIT,
  COLLAB_ERROR_ROOMS_FULL,
  COLLAB_MESSAGE_AWARENESS,
  COLLAB_MESSAGE_META,
  COLLAB_MESSAGE_SAVE,
  COLLAB_MESSAGE_STATUS,
  COLLAB_MESSAGE_SYNC,
  type CollabStatusPayload,
} from '@patto-md/shared';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as Y from 'yjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AWARENESS_THROTTLE_MS,
  CollabConnection,
  MAX_HANDLER_FAILURES,
  QUICK_RECONNECT_LIMIT,
  QUICK_RECONNECT_MS,
  RAPID_CLOSE_MS,
  RECONNECT_BASE_MS,
  UPDATE_BATCH_MS,
} from '../connection';
import {
  FakeRoom,
  peekMessageType,
  type FakeSocket,
} from '../../../test-utils/fakeRoom';

/** 1 つのクライアントとその部品。 */
function createClient(
  room: FakeRoom,
  getTicket: () => Promise<{
    ticket: string;
    expiresAt: string;
    role: 'edit' | 'modify';
  }> = async () => ({
    ticket: 'ticket-1',
    expiresAt: '2030-01-01T00:00:00.000Z',
    role: 'edit',
  }),
) {
  const doc = new Y.Doc();
  const awareness = new awarenessProtocol.Awareness(doc);
  const connection = new CollabConnection({
    doc,
    awareness,
    getTicket,
    buildUrl: (ticket) => `ws://room.test/collab?ticket=${ticket}`,
    createWebSocket: room.createSocket,
  });
  return {
    doc,
    awareness,
    connection,
    text: () => doc.getText('content').toString(),
    snapshot: () => connection.getSnapshot(),
  };
}

/** タイマーとマイクロタスクを進める。 */
const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

/** 送ったメッセージのうち、指定の種別の数。 */
const countSent = (socket: FakeSocket, type: number) =>
  socket.sent.filter((data) => peekMessageType(data) === type).length;

describe('同時編集の接続(`CollabConnection`)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(1);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('接続と同期', () => {
    it('接続して同期が済むと、部屋の本文を受け取り、編集できる状態になる。', async () => {
      const room = new FakeRoom('初期の本文');
      const client = createClient(room);

      expect(client.snapshot().state).toBe('connecting');
      client.connection.connect();
      await advance();

      expect(client.snapshot()).toMatchObject({
        state: 'connected',
        synced: true,
        role: 'edit',
        attempt: 0,
        closeReason: null,
      });
      expect(client.text()).toBe('初期の本文');
      expect(room.created[0].url).toBe('ws://room.test/collab?ticket=ticket-1');
      expect(room.created[0].binaryType).toBe('arraybuffer');
    });

    it('接続を 2 回始めても、接続は 1 つだけ作る。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);

      client.connection.connect();
      client.connection.connect();
      await advance();

      expect(room.created).toHaveLength(1);
    });

    it('2 つのクライアントの編集が、お互いに届く。', async () => {
      const room = new FakeRoom('あ');
      const a = createClient(room);
      const b = createClient(room);
      a.connection.connect();
      b.connection.connect();
      await advance();

      a.doc.getText('content').insert(1, 'い');
      await advance(UPDATE_BATCH_MS + 10);
      b.doc.getText('content').insert(0, 'う');
      await advance(UPDATE_BATCH_MS + 10);

      expect(room.text).toBe('うあい');
      expect(a.text()).toBe('うあい');
      expect(b.text()).toBe('うあい');
    });

    it('短い間の複数の入力は、1 つのメッセージに束ねて送る。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      const socket = room.created[0];
      const before = countSent(socket, COLLAB_MESSAGE_SYNC);

      const text = client.doc.getText('content');
      text.insert(0, 'a');
      await advance(10);
      text.insert(1, 'b');
      await advance(10);
      text.insert(2, 'c');
      await advance(UPDATE_BATCH_MS);

      expect(countSent(socket, COLLAB_MESSAGE_SYNC) - before).toBe(1);
      expect(room.text).toBe('abc');
    });

    it('部屋から受け取った更新は、送り返さない。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      const socket = room.created[0];
      const before = countSent(socket, COLLAB_MESSAGE_SYNC);

      room.doc.getText('content').insert(0, 'サーバーの編集');
      await advance(UPDATE_BATCH_MS + 10);

      expect(client.text()).toBe('サーバーの編集');
      expect(countSent(socket, COLLAB_MESSAGE_SYNC)).toBe(before);
    });
  });

  describe('awareness', () => {
    it('カーソルの更新は、間引いて他の参加者へ届く。', async () => {
      const room = new FakeRoom();
      const a = createClient(room);
      const b = createClient(room);
      a.connection.connect();
      b.connection.connect();
      await advance();
      const socket = room.created[0];
      const before = countSent(socket, COLLAB_MESSAGE_AWARENESS);

      for (let index = 0; index < 5; index += 1) {
        a.awareness.setLocalStateField('cursor', { index });
        await advance(10);
      }
      await advance(AWARENESS_THROTTLE_MS);

      expect(
        countSent(socket, COLLAB_MESSAGE_AWARENESS) - before,
      ).toBeLessThanOrEqual(2);
      expect(b.awareness.getStates().get(a.doc.clientID)).toMatchObject({
        cursor: { index: 4 },
      });
    });

    it('他の参加者の項目は、部屋へ送り返さない。', async () => {
      const room = new FakeRoom();
      const a = createClient(room);
      const b = createClient(room);
      a.connection.connect();
      b.connection.connect();
      await advance();
      a.awareness.setLocalStateField('user', { name: 'A' });
      await advance(AWARENESS_THROTTLE_MS + 10);
      const socket = room.created[1];
      const before = countSent(socket, COLLAB_MESSAGE_AWARENESS);

      await advance(AWARENESS_THROTTLE_MS * 3);

      expect(countSent(socket, COLLAB_MESSAGE_AWARENESS)).toBe(before);
    });

    it('切断すると、他の参加者の表示を消す。', async () => {
      const room = new FakeRoom();
      const a = createClient(room);
      const b = createClient(room);
      a.connection.connect();
      b.connection.connect();
      await advance();
      a.awareness.setLocalStateField('user', { name: 'A' });
      await advance(AWARENESS_THROTTLE_MS + 10);
      expect(b.awareness.getStates().has(a.doc.clientID)).toBe(true);

      room.created[1].closeFromServer(1006);
      await advance();

      expect(b.awareness.getStates().has(a.doc.clientID)).toBe(false);
    });
  });

  describe('再接続', () => {
    it('再接続すると、切断中に消した他の参加者のカーソルが、部屋から戻る。', async () => {
      const room = new FakeRoom();
      const a = createClient(room);
      const b = createClient(room);
      a.connection.connect();
      b.connection.connect();
      await advance();
      b.awareness.setLocalStateField('user', { name: 'B' });
      await advance(AWARENESS_THROTTLE_MS + 10);
      expect(a.awareness.getStates().get(b.doc.clientID)).toMatchObject({
        user: { name: 'B' },
      });

      room.created[0].closeFromServer(1006);
      await advance();
      expect(a.awareness.getStates().has(b.doc.clientID)).toBe(false);
      await advance(RECONNECT_BASE_MS);

      expect(a.awareness.getStates().get(b.doc.clientID)).toMatchObject({
        user: { name: 'B' },
      });
    });

    it('メッセージの処理の失敗が続く場合は、再接続を繰り返さずに終了する。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      const broken = new Uint8Array([COLLAB_MESSAGE_SYNC, 0]);

      for (let failure = 1; failure < MAX_HANDLER_FAILURES; failure += 1) {
        room.created.at(-1)!.deliver(broken);
        // すぐ閉じられる接続の繰り返しとして、待ち時間が 2 倍ずつ延びる。
        await advance(RECONNECT_BASE_MS * 2 ** (failure - 1));
        expect(client.snapshot().state).toBe('connected');
      }
      room.created.at(-1)!.deliver(broken);
      await advance();

      expect(client.snapshot()).toMatchObject({
        state: 'closed',
        closeReason: 'protocol',
      });
      const count = room.created.length;
      await advance(RECONNECT_BASE_MS * 10);
      expect(room.created).toHaveLength(count);
    });

    it('処理に失敗して閉じている途中の接続の、後続のメッセージは処理しない。', async () => {
      const room = new FakeRoom('本文');
      const client = createClient(room);
      client.connection.connect();
      await advance();
      const socket = room.created[0];

      // 壊れたメッセージの直後に、本物の更新が続く (閉鎖の完了前に届く)。
      socket.deliver(new Uint8Array([COLLAB_MESSAGE_SYNC, 0]));
      room.doc.getText('content').insert(2, '追記');
      await advance();

      expect(client.text()).toBe('本文');
    });

    it('バイナリでないフレームは、無視して接続を保つ。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();

      room.created[0].onmessage?.({ data: '診断用のテキスト' });
      await advance();

      expect(room.created[0].closedWith).toBeNull();
      expect(client.snapshot()).toMatchObject({
        state: 'connected',
        synced: true,
      });
    });

    it('値が変わらない更新では、購読者へ知らせない。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      const listener = vi.fn();
      client.connection.subscribe(listener);

      // 同期が済んだ後の、同じ内容の同期の完了 (step 2) を再び受け取っても、状態は変わらない。
      room.doc.getText('content').insert(0, 'x');
      await advance(UPDATE_BATCH_MS + 10);

      expect(listener).not.toHaveBeenCalled();
    });

    it('異常な切断の後は、待ち時間を置いてチケットを取り直し、切断中の編集も合流する。', async () => {
      const room = new FakeRoom('元');
      let issued = 0;
      const client = createClient(room, async () => {
        issued += 1;
        return {
          ticket: `ticket-${issued}`,
          expiresAt: '2030-01-01T00:00:00.000Z',
          role: 'modify',
        };
      });
      client.connection.connect();
      await advance();

      room.created[0].closeFromServer(1006);
      await advance();
      expect(client.snapshot()).toMatchObject({
        state: 'reconnecting',
        synced: false,
        attempt: 1,
      });
      client.doc.getText('content').insert(1, '(切断中)');

      await advance(RECONNECT_BASE_MS);

      expect(client.snapshot()).toMatchObject({
        state: 'connected',
        synced: true,
        attempt: 0,
        role: 'modify',
      });
      expect(room.created[1].url).toContain('ticket-2');
      expect(room.text).toBe('元(切断中)');
    });

    it('失敗が続くと、待ち時間を 2 倍ずつ延ばす。', async () => {
      const room = new FakeRoom();
      const getTicket = vi.fn().mockRejectedValue(new Error('network'));
      const client = createClient(room, getTicket);
      client.connection.connect();
      await advance();
      expect(getTicket).toHaveBeenCalledTimes(1);

      await advance(RECONNECT_BASE_MS);
      expect(getTicket).toHaveBeenCalledTimes(2);
      await advance(RECONNECT_BASE_MS * 2 - 1);
      expect(getTicket).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(getTicket).toHaveBeenCalledTimes(3);
      expect(client.snapshot()).toMatchObject({
        state: 'connecting',
        attempt: 3,
      });
    });

    it('チケットの取得が `Retry-After` を示した場合は、その時間より早く再試行しない。', async () => {
      const room = new FakeRoom();
      const getTicket = vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('上限'), {
            status: 429,
            retryAfterSeconds: 20,
          }),
        )
        .mockResolvedValue({ ticket: 't', expiresAt: '', role: 'edit' });
      const client = createClient(room, getTicket);

      client.connection.connect();
      await advance();
      await advance(RECONNECT_BASE_MS * 19);
      expect(getTicket).toHaveBeenCalledTimes(1);
      await advance(RECONNECT_BASE_MS);

      expect(getTicket).toHaveBeenCalledTimes(2);
      expect(client.snapshot().state).toBe('connected');
    });

    it('権限が変わった切断 (4401) の後は、短い待ち時間で再接続する。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();

      room.created[0].closeFromServer(COLLAB_CLOSE_ACCESS_CHANGED);
      await advance(QUICK_RECONNECT_MS);

      expect(room.created).toHaveLength(2);
      expect(client.snapshot().state).toBe('connected');
    });

    it('4401 の後にチケットを取得できなければ、権限なしとして終了する。', async () => {
      const room = new FakeRoom();
      let first = true;
      const client = createClient(room, async () => {
        if (first) {
          first = false;
          return { ticket: 't', expiresAt: '', role: 'edit' as const };
        }
        throw Object.assign(new Error('閲覧の認証が必要です。'), {
          status: 403,
        });
      });
      client.connection.connect();
      await advance();

      room.created[0].closeFromServer(COLLAB_CLOSE_ACCESS_CHANGED);
      await advance(QUICK_RECONNECT_MS);

      expect(client.snapshot()).toMatchObject({
        state: 'closed',
        closeReason: 'unauthorized',
      });
    });

    it('部屋の準備が済んでいない切断 (4500) の後は、短い待ち時間で再接続する。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();

      room.created[0].closeFromServer(COLLAB_CLOSE_ROOM_NOT_READY);
      await advance(QUICK_RECONNECT_MS);

      expect(room.created).toHaveLength(2);
    });

    it('閉じられる接続が続く場合は、短い待ち時間での再接続を回数で打ち切り、待ち時間を延ばす。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();

      for (let cycle = 1; cycle <= QUICK_RECONNECT_LIMIT; cycle += 1) {
        room.created.at(-1)!.closeFromServer(COLLAB_CLOSE_ACCESS_CHANGED);
        await advance(QUICK_RECONNECT_MS);
        expect(room.created).toHaveLength(cycle + 1);
      }
      room.created.at(-1)!.closeFromServer(COLLAB_CLOSE_ACCESS_CHANGED);
      await advance(QUICK_RECONNECT_MS);

      expect(room.created).toHaveLength(QUICK_RECONNECT_LIMIT + 1);
      await advance(RECONNECT_BASE_MS * 8);
      expect(room.created).toHaveLength(QUICK_RECONNECT_LIMIT + 2);
    });

    it('十分に長く続いた接続が閉じられた場合は、閉じられる接続の繰り返しに数えない。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      for (let cycle = 0; cycle < QUICK_RECONNECT_LIMIT; cycle += 1) {
        room.created.at(-1)!.closeFromServer(COLLAB_CLOSE_ACCESS_CHANGED);
        await advance(QUICK_RECONNECT_MS);
      }

      await advance(RAPID_CLOSE_MS + 1);
      room.created.at(-1)!.closeFromServer(COLLAB_CLOSE_ACCESS_CHANGED);
      await advance(QUICK_RECONNECT_MS);

      expect(room.created).toHaveLength(QUICK_RECONNECT_LIMIT + 2);
    });

    it('メッセージを処理できなかった場合は、接続を閉じて再接続し、同期をやり直す。', async () => {
      const room = new FakeRoom('本文');
      const client = createClient(room);
      client.connection.connect();
      await advance();

      // 同期の開始 (step 1) で、状態ベクトルが欠けた壊れたメッセージ。
      room.created[0].deliver(new Uint8Array([COLLAB_MESSAGE_SYNC, 0]));
      await advance();
      expect(room.created[0].closedWith).toBe(1002);
      expect(client.snapshot().state).toBe('reconnecting');

      await advance(RECONNECT_BASE_MS);

      expect(room.created).toHaveLength(2);
      expect(client.snapshot()).toMatchObject({
        state: 'connected',
        synced: true,
      });
    });
  });

  describe('終了', () => {
    it.each([
      [COLLAB_CLOSE_DOCUMENT_CHANGED, 'document-changed'],
      [COLLAB_CLOSE_DOCUMENT_GONE, 'document-gone'],
      [COLLAB_CLOSE_PROTOCOL_VIOLATION, 'protocol'],
      [COLLAB_CLOSE_ROOM_FULL, 'room-full'],
      [COLLAB_CLOSE_IDLE, 'idle'],
      [COLLAB_CLOSE_SESSION_LIMIT, 'session-limit'],
      [COLLAB_CLOSE_DAILY_LIMIT, 'daily-limit-closed'],
    ])(
      'Close Code %i は、再接続せずに「%s」で終了する。',
      async (code, reason) => {
        const room = new FakeRoom();
        const client = createClient(room);
        client.connection.connect();
        await advance();

        room.created[0].closeFromServer(code);
        await advance(RECONNECT_BASE_MS * 5);

        expect(client.snapshot()).toMatchObject({
          state: 'closed',
          synced: false,
          closeReason: reason,
        });
        expect(room.created).toHaveLength(1);
      },
    );

    it.each([401, 403, 404])(
      'チケットの取得が %i の場合は、再試行せずに権限なしとして終了する。',
      async (status) => {
        const room = new FakeRoom();
        const getTicket = vi
          .fn()
          .mockRejectedValue(Object.assign(new Error('拒否'), { status }));
        const client = createClient(room, getTicket);

        client.connection.connect();
        await advance(RECONNECT_BASE_MS * 5);

        expect(client.snapshot()).toMatchObject({
          state: 'closed',
          closeReason: 'unauthorized',
        });
        expect(getTicket).toHaveBeenCalledTimes(1);
      },
    );

    it.each([
      [COLLAB_ERROR_ROOMS_FULL, 'rooms-full'],
      [COLLAB_ERROR_DAILY_LIMIT, 'daily-limit'],
    ])(
      'チケットの取得が 503 で、種別が %s の場合は、再試行せずに「%s」で終了する。',
      async (code, reason) => {
        const room = new FakeRoom();
        const getTicket = vi.fn().mockRejectedValue(
          Object.assign(new Error('混雑'), {
            status: 503,
            details: { code },
          }),
        );
        const client = createClient(room, getTicket);

        client.connection.connect();
        await advance(RECONNECT_BASE_MS * 5);

        expect(client.snapshot()).toMatchObject({
          state: 'closed',
          closeReason: reason,
        });
        expect(getTicket).toHaveBeenCalledTimes(1);
      },
    );

    it('種別の無い 503 は、一時的な失敗として再試行する。', async () => {
      const room = new FakeRoom();
      const getTicket = vi
        .fn()
        .mockRejectedValue(Object.assign(new Error('停止'), { status: 503 }));
      const client = createClient(room, getTicket);

      client.connection.connect();
      await advance(RECONNECT_BASE_MS * 5);

      expect(client.snapshot().state).not.toBe('closed');
      expect(getTicket.mock.calls.length).toBeGreaterThan(1);
    });

    it('終了すると、他の参加者のカーソルの表示を消す。', async () => {
      const room = new FakeRoom();
      const a = createClient(room);
      const b = createClient(room);
      a.connection.connect();
      b.connection.connect();
      await advance();
      b.awareness.setLocalStateField('user', { name: 'B' });
      await advance(AWARENESS_THROTTLE_MS + 10);
      expect(a.awareness.getStates().has(b.doc.clientID)).toBe(true);

      a.connection.disconnect();

      expect(a.awareness.getStates().has(b.doc.clientID)).toBe(false);
    });

    it('自分で終了すると、束ねていた編集と退出を送ってから、接続を閉じる。', async () => {
      const room = new FakeRoom();
      const a = createClient(room);
      const b = createClient(room);
      a.connection.connect();
      b.connection.connect();
      await advance();
      a.awareness.setLocalStateField('user', { name: 'A' });
      await advance(AWARENESS_THROTTLE_MS + 10);
      a.doc.getText('content').insert(0, '最後の入力');

      a.connection.disconnect();
      await advance();

      expect(room.text).toBe('最後の入力');
      expect(b.awareness.getStates().has(a.doc.clientID)).toBe(false);
      expect(room.created[0].closedWith).toBe(1000);
      expect(a.snapshot()).toMatchObject({
        state: 'closed',
        closeReason: 'ended',
      });
    });

    it('終了した後は再接続せず、終了を重ねて呼んでも問題がない。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();

      client.connection.disconnect();
      client.connection.disconnect();
      await advance(RECONNECT_MAX_MS_FOR_TEST);

      expect(room.created).toHaveLength(1);
    });

    it('接続先の URL を組み立てられない場合は、再試行せずに終了する。', async () => {
      const room = new FakeRoom();
      const doc = new Y.Doc();
      const connection = new CollabConnection({
        doc,
        awareness: new awarenessProtocol.Awareness(doc),
        getTicket: async () => ({
          ticket: 't',
          expiresAt: '',
          role: 'edit',
        }),
        buildUrl: () => {
          throw new TypeError('Invalid URL');
        },
        createWebSocket: room.createSocket,
      });

      connection.connect();
      await advance(RECONNECT_BASE_MS * 5);

      expect(connection.getSnapshot()).toMatchObject({
        state: 'closed',
        closeReason: 'connect-failed',
      });
      expect(room.created).toHaveLength(0);
    });

    it('接続を始める前に終了した場合は、あとから接続を始めても、再開しない。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);

      client.connection.destroy();
      client.connection.connect();
      await advance();

      expect(room.created).toHaveLength(0);
      expect(client.snapshot().state).toBe('closed');
    });

    it('チケットの取得中に終了した場合は、接続を作らない。', async () => {
      const room = new FakeRoom();
      let resolveTicket: (value: {
        ticket: string;
        expiresAt: string;
        role: 'edit';
      }) => void = () => {};
      const client = createClient(
        room,
        () =>
          new Promise((resolve) => {
            resolveTicket = resolve;
          }),
      );
      client.connection.connect();
      client.connection.disconnect();

      resolveTicket({ ticket: 't', expiresAt: '', role: 'edit' });
      await advance();

      expect(room.created).toHaveLength(0);
    });
  });

  describe('題名と概要、保存', () => {
    /** 送ったメッセージのうち、題名と概要のもの。 */
    const metaMessages = (socket: FakeSocket) =>
      socket.sent.filter(
        (data) => peekMessageType(data) === COLLAB_MESSAGE_META,
      );
    /** 題名と概要のメッセージの、JSON を読む。 */
    const readMeta = (data: Uint8Array) => {
      const decoder = decoding.createDecoder(data);
      decoding.readVarUint(decoder);
      return JSON.parse(decoding.readVarString(decoder));
    };

    it('接続前に指定した題名と概要は、接続の直後にまとめて 1 回だけ送る。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.sendMeta({ title: '題名' });
      client.connection.sendMeta({ description: '概要' });

      client.connection.connect();
      await advance();

      const messages = metaMessages(room.created[0]);
      expect(messages).toHaveLength(1);
      expect(readMeta(messages[0])).toEqual({
        title: '題名',
        description: '概要',
      });
    });

    it('接続中の指定は、その場で送る。送った内容は、再接続のときに送り直さない。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();

      client.connection.sendMeta({ title: '新しい題名' });
      expect(metaMessages(room.created[0])).toHaveLength(1);
      room.created[0].closeFromServer(1006);
      await advance(RECONNECT_BASE_MS);

      expect(room.created).toHaveLength(2);
      expect(metaMessages(room.created[1])).toHaveLength(0);
    });

    it('送信に失敗した古い指定は、あとの指定と合わせて送り、再接続のときに古い値で上書きしない。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      const socket = room.created[0];
      const send = socket.send.bind(socket);

      socket.send = () => {
        throw new Error('送信に失敗');
      };
      client.connection.sendMeta({ title: '古い題名' });
      socket.send = send;
      client.connection.sendMeta({ title: '新しい題名', description: '概要' });

      const messages = metaMessages(socket);
      expect(messages).toHaveLength(1);
      expect(readMeta(messages[0])).toEqual({
        title: '新しい題名',
        description: '概要',
      });
      socket.closeFromServer(1006);
      await advance(RECONNECT_BASE_MS);
      expect(metaMessages(room.created[1])).toHaveLength(0);
    });

    it('切断中の指定は、再接続の直後に送る。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      room.created[0].closeFromServer(1006);
      await advance();

      client.connection.sendMeta({ title: '切断中の題名' });
      await advance(RECONNECT_BASE_MS);

      const messages = metaMessages(room.created[1]);
      expect(messages).toHaveLength(1);
      expect(readMeta(messages[0])).toEqual({ title: '切断中の題名' });
    });

    it('版を残す保存は、同期が済んでいる間だけ送れる。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      expect(client.connection.requestSave()).toBe(false);

      client.connection.connect();
      await advance();

      expect(client.connection.requestSave()).toBe(true);
      expect(countSent(room.created[0], COLLAB_MESSAGE_SAVE)).toBe(1);
    });

    it('保存の状態の通知を、スナップショットへ反映する。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      const payload: CollabStatusPayload = {
        type: 'saved',
        updatedAt: '2026-12-19T00:00:00.000Z',
        pending: false,
      };
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, COLLAB_MESSAGE_STATUS);
      encoding.writeVarString(encoder, JSON.stringify(payload));

      room.created[0].deliver(encoding.toUint8Array(encoder));
      await advance();
      room.created[0].deliver(encoding.toUint8Array(encoder));
      await advance();

      expect(client.snapshot().status).toEqual(payload);
      expect(client.snapshot().statusCount).toBe(2);
    });
  });

  describe('読み取り専用の参加の通知', () => {
    /** 状態の通知のメッセージを作る。 */
    function statusMessage(payload: CollabStatusPayload): Uint8Array {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, COLLAB_MESSAGE_STATUS);
      encoding.writeVarString(encoder, JSON.stringify(payload));
      return encoding.toUint8Array(encoder);
    }

    it('読み取り専用の通知は、理由を保ち、保存の状態を置き換えない。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();

      room.created[0].deliver(
        statusMessage({ type: 'saved', updatedAt: null, pending: false }),
      );
      room.created[0].deliver(
        statusMessage({ type: 'readonly', reason: 'full' }),
      );
      await advance();

      expect(client.snapshot().readOnlyReason).toBe('full');
      expect(client.snapshot().status).toEqual({
        type: 'saved',
        updatedAt: null,
        pending: false,
      });
      expect(client.snapshot().statusCount).toBe(1);
    });

    it('切断すると、読み取り専用の理由を外す。再接続で、役割をやり直す。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      room.created[0].deliver(
        statusMessage({ type: 'readonly', reason: 'full' }),
      );
      await advance();

      room.created[0].closeFromServer(1006);
      await advance();

      expect(client.snapshot().readOnlyReason).toBeNull();
    });
  });

  describe('状態の購読', () => {
    it('状態が変わるたびに購読者へ知らせ、スナップショットは新しいオブジェクトになる。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      const listener = vi.fn();
      const unsubscribe = client.connection.subscribe(listener);
      const first = client.snapshot();

      client.connection.connect();
      await advance();

      expect(listener).toHaveBeenCalled();
      expect(client.snapshot()).not.toBe(first);

      unsubscribe();
      listener.mockClear();
      client.connection.disconnect();
      expect(listener).not.toHaveBeenCalled();
    });

    it('破棄すると、文書と awareness の更新を送らなくなる。', async () => {
      const room = new FakeRoom();
      const client = createClient(room);
      client.connection.connect();
      await advance();
      const socket = room.created[0];

      client.connection.destroy();
      const before = socket.sent.length;
      client.doc.getText('content').insert(0, 'x');
      client.awareness.setLocalStateField('user', { name: 'x' });
      await advance(AWARENESS_THROTTLE_MS * 2);

      expect(socket.sent.length).toBe(before);
    });
  });
});

/** 再接続の待ち時間の上限を、十分に超える時間。 */
const RECONNECT_MAX_MS_FOR_TEST = 60_000;
