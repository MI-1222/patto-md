import { useCallback, useEffect, useRef, useState } from 'react';

/** 非同期に取得する値の状態。 */
export type AsyncResourceState<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'loaded'; data: T }
  | { status: 'error'; error: unknown };

/** `useAsyncResource` の戻り値。 */
export interface AsyncResource<T> {
  /** いまの取得の状態。 */
  state: AsyncResourceState<T>;
  /**
   * 同じ `key` で最後に取得できた値。取り直しの間と、取り直しの失敗でも残る。
   * 一度も取得できていなければ `undefined`。
   */
  data: T | undefined;
  /** 同じ `key` で、もう一度取得する。`key` が `null` の間は何もしない。 */
  retry: () => void;
}

/** 終えた取得と、その取得を始めた条件。 */
interface Settled<T> {
  key: string;
  attempt: number;
  state: AsyncResourceState<T>;
  data: T | undefined;
}

/**
 * 非同期の取得を、読み込み状態、再試行、古い結果の破棄と合わせて扱う。
 *
 * 取得するのは、`key` が変わったときと `retry` を呼んだときだけである。
 * `load` を描画のたびに作り直しても、取り直さない。
 * `key` が `null` の間は取得せず、前の結果も持ち越さない。
 *
 * @param key - 取得の対象を表す文字列。取得しない間は `null`。
 * @param load - 取得する関数。条件が変わるか取り外されると、`signal` を中止する。
 *   中止後の結果は捨てる。通信まで止めるには、`signal` を `fetch` などへ渡すこと。
 * @returns 取得の状態と、再試行の関数。
 */
export function useAsyncResource<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
): AsyncResource<T> {
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  /** 取り直しの要求の回数。増えると取得し直す。 */
  const [attempt, setAttempt] = useState(0);
  /** 最新の取得の関数。取得の開始の条件にしないため、`ref` で持つ。 */
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  // 対象が変わったら、描画の途中で前の結果を捨てる。
  if (settled !== null && settled.key !== key) {
    setSettled(null);
  }

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    /** 中止されていなければ、結果を反映する。 */
    const settle = (state: AsyncResourceState<T>) => {
      if (controller.signal.aborted) return;
      setSettled((previous) => {
        let data = previous?.key === key ? previous.data : undefined;
        if (state.status === 'loaded') data = state.data;
        return { key, attempt, state, data };
      });
    };
    // 取得の関数が同期的に例外を投げても、失敗の状態にする。
    (async () => loadRef.current(controller.signal))().then(
      (data) => settle({ status: 'loaded', data }),
      (error: unknown) => settle({ status: 'error', error }),
    );
    return () => controller.abort();
  }, [key, attempt]);

  const retry = useCallback(() => setAttempt((count) => count + 1), []);

  let state: AsyncResourceState<T> = { status: 'idle' };
  if (key !== null) {
    state =
      settled?.key === key && settled.attempt === attempt
        ? settled.state
        : { status: 'loading' };
  }

  const data = settled?.key === key ? settled.data : undefined;

  return { state, data, retry };
}
