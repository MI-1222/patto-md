import {
  createEncoder,
  toUint8Array,
  writeVarString,
  writeVarUint,
} from 'lib0/encoding';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import {
  CURSOR_COLORS,
  GUEST_NAME_STORAGE_KEY,
  createCollabUser,
  listPeers,
  loadGuestName,
  pickCursorColor,
  resolveDisplayName,
  sanitizeCollabUser,
  saveGuestName,
} from '../identity';

/** メモリ上の保存先。 */
function createStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe('同時編集の参加者の表示(`identity`)', () => {
  describe('色と、申告する表示', () => {
    it('色は、識別子が同じなら同じで、8 色のいずれかになる。', () => {
      for (const clientId of [0, 1, 7, 8, 123456789, 4294967295]) {
        expect(CURSOR_COLORS).toContain(pickCursorColor(clientId));
        expect(pickCursorColor(clientId)).toBe(pickCursorColor(clientId));
      }
      expect(
        new Set(CURSOR_COLORS.map((_, index) => pickCursorColor(index))).size,
      ).toBe(8);
    });

    it('申告する表示は、名前と色と、薄い選択範囲の色を持つ。', () => {
      const user = createCollabUser('山田', 3);

      expect(user).toEqual({
        name: '山田',
        color: CURSOR_COLORS[3],
        colorLight: `${CURSOR_COLORS[3]}33`,
      });
    });
  });

  describe('sanitizeCollabUser', () => {
    it('6 桁の 16 進数の色と、名前は、そのまま通す。', () => {
      expect(sanitizeCollabUser({ name: '山田', color: '#aabbcc' }, 1)).toEqual(
        {
          name: '山田',
          color: '#aabbcc',
          colorLight: '#aabbcc33',
        },
      );
    });

    it('`style` へ入り得る色は、識別子から決めた色に差し替える。', () => {
      for (const color of [
        'red; background-image:url(https://example.com/a)',
        '#abc',
        'rgb(0,0,0)',
        '#aabbcc; x:y',
        42,
        undefined,
      ]) {
        const user = sanitizeCollabUser({ name: 'a', color }, 5);
        expect(user?.color).toBe(pickCursorColor(5));
        expect(user?.colorLight).toBe(`${pickCursorColor(5)}33`);
      }
    });

    it('名前が文字列でない、または空の場合は `null` を返し、長い名前は 30 文字に切り詰める。', () => {
      expect(sanitizeCollabUser({ name: '' }, 1)).toBeNull();
      expect(sanitizeCollabUser({ name: '  \u3000 ' }, 1)).toBeNull();
      expect(sanitizeCollabUser({ name: 1 }, 1)).toBeNull();
      expect(sanitizeCollabUser('名前', 1)).toBeNull();
      expect(sanitizeCollabUser(null, 1)).toBeNull();
      expect(sanitizeCollabUser({ name: 'あ'.repeat(100) }, 1)?.name).toBe(
        'あ'.repeat(30),
      );
    });
  });

  describe('resolveDisplayName', () => {
    it('マイページの表示名、ログイン名、ゲストの名前の順に使う。', () => {
      expect(
        resolveDisplayName({
          profileName: '表示名',
          username: 'login',
          guestName: 'ゲスト 10',
        }),
      ).toBe('表示名');
      expect(
        resolveDisplayName({
          profileName: null,
          username: 'login',
          guestName: 'ゲスト 10',
        }),
      ).toBe('login');
      expect(
        resolveDisplayName({
          profileName: null,
          username: null,
          guestName: 'ゲスト 10',
        }),
      ).toBe('ゲスト 10');
    });

    it('空白だけの候補は飛ばし、すべて空なら `null` を返す。', () => {
      expect(
        resolveDisplayName({
          profileName: '  ',
          username: 'login',
          guestName: null,
        }),
      ).toBe('login');
      expect(
        resolveDisplayName({ profileName: '', username: null, guestName: ' ' }),
      ).toBeNull();
    });
  });

  describe('ゲストの名前', () => {
    it('保存が無ければ、「ゲスト」と 2 桁の番号で作って保存し、次からは同じ名前を返す。', () => {
      const storage = createStorage();

      const first = loadGuestName(storage);
      const second = loadGuestName(storage);

      expect(first).toMatch(/^ゲスト [1-9][0-9]$/);
      expect(second).toBe(first);
      expect(storage.data.get(GUEST_NAME_STORAGE_KEY)).toBe(first);
    });

    it('保存済みの名前は、そのまま返す。', () => {
      const storage = createStorage({ [GUEST_NAME_STORAGE_KEY]: '花子' });

      expect(loadGuestName(storage)).toBe('花子');
    });

    it('保存に失敗する環境でも、例外にならず、呼び出しのたびに名前が変わらない。', () => {
      const storage = {
        getItem: () => {
          throw new Error('使えません');
        },
        setItem: () => {
          throw new Error('使えません');
        },
      };

      const name = loadGuestName(storage);
      expect(name).toMatch(/^ゲスト /);
      expect(loadGuestName(storage)).toBe(name);
      expect(loadGuestName(null)).toBe(name);
      expect(() => saveGuestName('名前', storage)).not.toThrow();
    });

    it('保存した名前は、次の読み出しで返る。', () => {
      const storage = createStorage();

      saveGuestName('保存した名前', storage);

      expect(loadGuestName(storage)).toBe('保存した名前');
    });
  });

  describe('listPeers', () => {
    /** 状態を持つ awareness を作る。 */
    function createAwareness() {
      const doc = new Y.Doc();
      return new awarenessProtocol.Awareness(doc);
    }

    it('自分を先頭に、他の参加者を名前順に並べる。', () => {
      const awareness = createAwareness();
      awareness.setLocalStateField(
        'user',
        createCollabUser('ゆ', awareness.doc.clientID),
      );
      awarenessProtocol.applyAwarenessUpdate(
        awareness,
        encodeStates([
          [1001, 1, { user: createCollabUser('さくら', 1001) }],
          [1002, 1, { user: createCollabUser('あきら', 1002) }],
        ]),
        'remote',
      );

      const peers = listPeers(awareness);

      expect(peers.map((peer) => peer.name)).toEqual([
        'ゆ',
        'あきら',
        'さくら',
      ]);
      expect(peers.map((peer) => peer.isSelf)).toEqual([true, false, false]);
    });

    it('名前の無い参加者と、`user` の無い参加者は含めない。色が無ければ、識別子から決める。', () => {
      const awareness = createAwareness();
      awarenessProtocol.applyAwarenessUpdate(
        awareness,
        encodeStates([
          [2001, 1, { user: { name: '' } }],
          [2002, 1, {}],
          [2003, 1, { user: { name: '色なし' } }],
        ]),
        'remote',
      );

      const peers = listPeers(awareness);

      expect(peers).toEqual([
        {
          clientId: 2003,
          name: '色なし',
          color: pickCursorColor(2003),
          isSelf: false,
        },
      ]);
    });
  });
});

/** awareness の更新のバイト列を作る (クライアント数、続く各項目の形式)。 */
function encodeStates(entries: Array<[number, number, unknown]>): Uint8Array {
  const encoder = createEncoder();
  writeVarUint(encoder, entries.length);
  for (const [clientId, clock, state] of entries) {
    writeVarUint(encoder, clientId);
    writeVarUint(encoder, clock);
    writeVarString(encoder, JSON.stringify(state));
  }
  return toUint8Array(encoder);
}
