import {
  COLLAB_MESSAGE_AWARENESS,
  COLLAB_MESSAGE_META,
  COLLAB_MESSAGE_SAVE,
  COLLAB_MESSAGE_STATUS,
  COLLAB_MESSAGE_SYNC,
} from '@patto-md/shared';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import {
  decodeStatusMessage,
  encodeAwarenessMessage,
  encodeMetaMessage,
  encodeSaveMessage,
  encodeUpdateMessage,
} from '../messages';
import { peekMessageType } from '../../../test-utils/fakeRoom';

/** 保存の状態の通知のメッセージを作る。 */
function statusMessage(body: string): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_MESSAGE_STATUS);
  encoding.writeVarString(encoder, body);
  return encoding.toUint8Array(encoder);
}

describe('同時編集のメッセージ(`messages`)', () => {
  it('各メッセージの先頭は、共有の種別の番号になる。', () => {
    expect(peekMessageType(encodeUpdateMessage(new Uint8Array([0, 0])))).toBe(
      COLLAB_MESSAGE_SYNC,
    );
    expect(peekMessageType(encodeAwarenessMessage(new Uint8Array([0])))).toBe(
      COLLAB_MESSAGE_AWARENESS,
    );
    expect(peekMessageType(encodeMetaMessage({ title: '題名' }))).toBe(
      COLLAB_MESSAGE_META,
    );
    expect(peekMessageType(encodeSaveMessage())).toBe(COLLAB_MESSAGE_SAVE);
  });

  it('本文の更新のメッセージは、Yjs の文書へ取り込める。', () => {
    const source = new Y.Doc();
    source.getText('content').insert(0, 'こんにちは');
    const update = Y.encodeStateAsUpdate(source);

    const message = encodeUpdateMessage(update);
    const decoder = decoding.createDecoder(message);
    decoding.readVarUint(decoder);
    const syncType = decoding.readVarUint(decoder);
    const body = decoding.readVarUint8Array(decoder);

    expect(syncType).toBe(2);
    const target = new Y.Doc();
    Y.applyUpdate(target, body);
    expect(target.getText('content').toString()).toBe('こんにちは');
  });

  it('題名と概要のメッセージは、JSON の文字列を持つ。概要の `null` も保つ。', () => {
    const message = encodeMetaMessage({ title: '題名', description: null });
    const decoder = decoding.createDecoder(message);
    decoding.readVarUint(decoder);

    expect(JSON.parse(decoding.readVarString(decoder))).toEqual({
      title: '題名',
      description: null,
    });
  });

  it('版を残す保存の要求は、種別だけのメッセージになる。', () => {
    expect([...encodeSaveMessage()]).toEqual([COLLAB_MESSAGE_SAVE]);
  });

  describe('decodeStatusMessage', () => {
    it('保存の成功を読む。', () => {
      const payload = {
        type: 'saved',
        updatedAt: '2026-12-19T00:00:00.000Z',
        pending: true,
      };

      expect(
        decodeStatusMessage(statusMessage(JSON.stringify(payload))),
      ).toEqual(payload);
      expect(
        decodeStatusMessage(
          statusMessage(
            JSON.stringify({ type: 'saved', updatedAt: null, pending: false }),
          ),
        ),
      ).toEqual({ type: 'saved', updatedAt: null, pending: false });
    });

    it('保存の失敗を、理由と文言つきで読む。', () => {
      const payload = { type: 'error', reason: 'quota', message: '容量の超過' };

      expect(
        decodeStatusMessage(statusMessage(JSON.stringify(payload))),
      ).toEqual(payload);
    });

    it('読み取り専用での参加を、理由つきで読む。', () => {
      const payload = { type: 'readonly', reason: 'full' };

      expect(
        decodeStatusMessage(statusMessage(JSON.stringify(payload))),
      ).toEqual(payload);
    });

    it('未知の理由の読み取り専用の通知は、`null` を返す。', () => {
      expect(
        decodeStatusMessage(
          statusMessage(JSON.stringify({ type: 'readonly', reason: 'x' })),
        ),
      ).toBeNull();
    });

    it.each([
      ['JSON でない文字列', 'not json'],
      ['`null`', 'null'],
      ['未知の type', JSON.stringify({ type: 'other' })],
      [
        'pending が無い saved',
        JSON.stringify({ type: 'saved', updatedAt: null }),
      ],
      [
        '未知の理由の error',
        JSON.stringify({ type: 'error', reason: 'x', message: 'm' }),
      ],
      ['文言が無い error', JSON.stringify({ type: 'error', reason: 'failed' })],
    ])('形式が想定と違う通知 (%s) は、`null` を返す。', (_label, body) => {
      expect(decodeStatusMessage(statusMessage(body))).toBeNull();
    });

    it('種別が違うメッセージと、壊れたバイト列は、`null` を返す。', () => {
      expect(decodeStatusMessage(encodeSaveMessage())).toBeNull();
      expect(
        decodeStatusMessage(new Uint8Array([COLLAB_MESSAGE_STATUS, 99])),
      ).toBeNull();
    });
  });
});
