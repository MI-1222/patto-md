import { useEffect, useMemo, useRef } from 'react';

/**
 * 予約を 1 つだけ持つタイマー。
 *
 * 一時的な通知や完了の表示を、一定時間の後に戻すために使う。
 */
export interface ResettableTimeout {
  /**
   * 関数の呼び出しを予約する。
   *
   * 前の予約が残っていれば取り消し、この呼び出しの時点から数え直す。
   * 予約した関数の中から呼んでもよく、その場合は次の予約になる。
   *
   * @param callback - 時間が過ぎたときに呼ぶ関数。
   * @param delayMs - 呼ぶまでの時間 (ミリ秒)。
   */
  schedule(callback: () => void, delayMs: number): void;
  /** 残っている予約を取り消す。予約が無ければ何もしない。 */
  cancel(): void;
}

/**
 * 予約し直すたびに前の予約を取り消すタイマーを返す。
 *
 * 表示中に同じ操作をやり直したとき、前の操作のタイマーが後の表示を早く消すことを防ぐ。
 * アンマウントの際に、残っている予約を取り消す。
 * 戻り値は描画をまたいで同じオブジェクトであり、`useCallback` などの依存に入れても値が変わらない。
 *
 * @returns 予約と取り消しを行うオブジェクト。
 */
export function useResettableTimeout(): ResettableTimeout {
  const timerIdRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const timeout = useMemo<ResettableTimeout>(() => {
    const cancel = () => {
      clearTimeout(timerIdRef.current);
      timerIdRef.current = undefined;
    };
    return {
      schedule(callback, delayMs) {
        cancel();
        timerIdRef.current = setTimeout(() => {
          timerIdRef.current = undefined;
          callback();
        }, delayMs);
      },
      cancel,
    };
  }, []);

  useEffect(() => timeout.cancel, [timeout]);

  return timeout;
}
