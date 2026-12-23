/**
 * 他の参加者のカーソルの更新を、保留できる awareness の窓口。
 *
 * 日本語などの入力で、文字の変換中 (IME の構成中) に、他の参加者のカーソルの装飾を更新すると、
 * 変換の表示を乱すことがある。構成中は、変更の通知を保留し、構成が終わった時点で 1 回にまとめて通知する。
 * 通知の保留だけを行い、awareness の状態そのもの (自分の状態の更新と、他の参加者の状態の受信) は止めない。
 *
 * また、他の参加者が申告した `user` 項目は、読み出すときに無害化する。
 * `y-codemirror.next` は申告された色を `style` 属性へそのまま入れるため、検証していない値を渡さない。
 *
 * @module
 */

import type { Awareness } from 'y-protocols/awareness';
import { sanitizeCollabUser } from './identity';

/** awareness の変更の通知の内容。 */
export interface AwarenessChange {
  added: number[];
  updated: number[];
  removed: number[];
}

/** 変更の通知を受け取る関数。 */
export type AwarenessChangeListener = (
  change: AwarenessChange,
  origin: unknown,
) => void;

/** `y-codemirror.next` が使う範囲の awareness の窓口。 */
export interface GatedAwareness {
  readonly doc: Awareness['doc'];
  getLocalState: Awareness['getLocalState'];
  setLocalStateField: Awareness['setLocalStateField'];
  getStates: Awareness['getStates'];
  on(event: 'change', listener: AwarenessChangeListener): void;
  off(event: 'change', listener: AwarenessChangeListener): void;
}

/** 窓口と、保留の切り替え。 */
export interface AwarenessGate {
  /** 変更の通知を保留できる窓口。 */
  awareness: GatedAwareness;
  /**
   * 通知の保留を切り替える。保留をやめた時点で、保留していた通知を、1 回にまとめて届ける。
   * まとめて届ける通知の起点 (`origin`) は、文字列 `'gate'` である。
   *
   * @param blocked - `true` で保留し、`false` で保留をやめる。
   */
  setBlocked(blocked: boolean): void;
}

/**
 * 変更の通知を保留できる、awareness の窓口を作る。
 *
 * @param awareness - 元の awareness。
 * @returns 窓口と、保留の切り替え。
 */
export function createAwarenessGate(awareness: Awareness): AwarenessGate {
  const wrapped = new Map<
    AwarenessChangeListener,
    (change: AwarenessChange, origin: unknown) => void
  >();
  let blocked = false;
  let pending: AwarenessChange | null = null;

  /** 保留中の通知に、新しい通知を合わせる。 */
  const accumulate = (change: AwarenessChange): void => {
    pending = {
      added: [...new Set([...(pending?.added ?? []), ...change.added])],
      updated: [...new Set([...(pending?.updated ?? []), ...change.updated])],
      removed: [...new Set([...(pending?.removed ?? []), ...change.removed])],
    };
  };

  return {
    awareness: {
      doc: awareness.doc,
      getLocalState: () => awareness.getLocalState(),
      setLocalStateField: (field, value) =>
        awareness.setLocalStateField(field, value),
      getStates: () => sanitizeStates(awareness),
      on(_event, listener) {
        if (wrapped.has(listener)) {
          return;
        }
        const handler = (change: AwarenessChange, origin: unknown) => {
          if (blocked) {
            accumulate(change);
          } else {
            listener(change, origin);
          }
        };
        wrapped.set(listener, handler);
        awareness.on('change', handler);
      },
      off(_event, listener) {
        const handler = wrapped.get(listener);
        if (handler) {
          awareness.off('change', handler);
          wrapped.delete(listener);
        }
      },
    },
    setBlocked(next) {
      blocked = next;
      if (!blocked && pending) {
        const change = pending;
        pending = null;
        for (const listener of [...wrapped.keys()]) {
          try {
            listener(change, 'gate');
          } catch (error) {
            // 1 つの listener の失敗で、他の listener への通知を失わないようにする。
            console.error('awareness の変更の通知に失敗。', error);
          }
        }
      }
    },
  };
}

/**
 * 他の参加者の `user` 項目を無害化した、状態の一覧を返す。自分の状態は、そのまま返す。
 * `user` 項目が使えない参加者は、`user` を取り除いて返す (カーソルは、既定の表示になる)。
 */
function sanitizeStates(
  awareness: Awareness,
): Map<number, Record<string, unknown>> {
  const selfId = awareness.doc.clientID;
  const result = new Map<number, Record<string, unknown>>();
  for (const [clientId, state] of awareness.getStates()) {
    if (clientId === selfId) {
      result.set(clientId, state);
      continue;
    }
    const { user, ...rest } = state as { user?: unknown } & Record<
      string,
      unknown
    >;
    const safeUser = sanitizeCollabUser(user, clientId);
    result.set(clientId, safeUser ? { ...rest, user: safeUser } : rest);
  }
  return result;
}
