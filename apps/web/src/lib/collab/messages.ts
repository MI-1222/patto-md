/**
 * 同時編集のメッセージの符号化と復号。
 *
 * 形式は `y-protocols` と同じで、先頭の種別の番号に続けて内容を置く。
 * 種別と、保存の状態の通知の型は、API と共有する (`@patto-md/shared`)。
 *
 * @module
 */

import {
  COLLAB_MESSAGE_AWARENESS,
  COLLAB_MESSAGE_META,
  COLLAB_MESSAGE_SAVE,
  COLLAB_MESSAGE_STATUS,
  COLLAB_MESSAGE_SYNC,
  type CollabStatusPayload,
} from '@patto-md/shared';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as syncProtocol from 'y-protocols/sync';

/** 保存する題名と概要。指定しない項目は、現状を保つ。概要の `null` は、概要を外す。 */
export interface CollabMeta {
  title?: string;
  description?: string | null;
}

/**
 * 本文の更新を、同期のメッセージにする。
 *
 * @param update - Yjs の更新。
 * @returns 送信するバイト列。
 */
export function encodeUpdateMessage(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_MESSAGE_SYNC);
  syncProtocol.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

/**
 * awareness の更新を、メッセージにする。
 *
 * @param update - `y-protocols` の awareness の更新。
 * @returns 送信するバイト列。
 */
export function encodeAwarenessMessage(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_MESSAGE_AWARENESS);
  encoding.writeVarUint8Array(encoder, update);
  return encoding.toUint8Array(encoder);
}

/**
 * 題名と概要を保存する指定を、メッセージにする。
 *
 * @param meta - 保存する題名と概要。
 * @returns 送信するバイト列。
 */
export function encodeMetaMessage(meta: CollabMeta): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_MESSAGE_META);
  encoding.writeVarString(encoder, JSON.stringify(meta));
  return encoding.toUint8Array(encoder);
}

/**
 * 版を残す保存の要求を、メッセージにする。
 *
 * @returns 送信するバイト列。
 */
export function encodeSaveMessage(): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, COLLAB_MESSAGE_SAVE);
  return encoding.toUint8Array(encoder);
}

/**
 * 保存の状態の通知を読む。
 *
 * @param data - 種別が保存の状態の通知であるメッセージ。
 * @returns 通知の内容。形式が想定と違う場合は `null`。
 */
export function decodeStatusMessage(
  data: Uint8Array,
): CollabStatusPayload | null {
  try {
    const decoder = decoding.createDecoder(data);
    if (decoding.readVarUint(decoder) !== COLLAB_MESSAGE_STATUS) {
      return null;
    }
    const parsed = JSON.parse(decoding.readVarString(decoder)) as {
      type?: unknown;
      updatedAt?: unknown;
      pending?: unknown;
      reason?: unknown;
      message?: unknown;
    } | null;
    if (!parsed) {
      return null;
    }
    if (
      parsed.type === 'saved' &&
      (parsed.updatedAt === null || typeof parsed.updatedAt === 'string') &&
      typeof parsed.pending === 'boolean'
    ) {
      return {
        type: 'saved',
        updatedAt: parsed.updatedAt,
        pending: parsed.pending,
      };
    }
    if (parsed.type === 'readonly' && parsed.reason === 'full') {
      return { type: 'readonly', reason: 'full' };
    }
    if (
      parsed.type === 'error' &&
      (parsed.reason === 'quota' ||
        parsed.reason === 'too-large' ||
        parsed.reason === 'failed' ||
        parsed.reason === 'invalid') &&
      typeof parsed.message === 'string'
    ) {
      return {
        type: 'error',
        reason: parsed.reason,
        message: parsed.message,
      };
    }
    return null;
  } catch {
    return null;
  }
}
