import { useCallback, useState } from 'react';
import { useResettableTimeout } from './useResettableTimeout';

/** 一定時間だけ持つ値と、その操作。 */
export interface TransientValue<T> {
  /** 表示中の値。表示していなければ `null`。 */
  value: T | null;
  /**
   * 値を表示し、時間が過ぎたら `null` へ戻す。
   *
   * 表示中に呼ぶと、値を差し替え、この呼び出しの時点から数え直す。
   *
   * @param next - 表示する値。
   */
  show: (next: T) => void;
  /** 時間を待たずに `null` へ戻す。 */
  clear: () => void;
}

/**
 * 一定時間の後に消える値を持つ。
 *
 * コピーの完了などの一時的な表示に使う。やり直した操作の表示が、前の操作のタイマーで
 * 早く消えないように、タイマーは 1 つだけ持つ。`show` と `clear` は描画をまたいで同じ関数である。
 *
 * @param resetMs - 表示を続ける時間 (ミリ秒)。
 * @returns 表示中の値と、表示と消去の関数。
 */
export function useTransientValue<T>(resetMs: number): TransientValue<T> {
  const [value, setValue] = useState<T | null>(null);
  const timeout = useResettableTimeout();

  const show = useCallback(
    (next: T) => {
      setValue(() => next);
      timeout.schedule(() => setValue(null), resetMs);
    },
    [timeout, resetMs],
  );

  const clear = useCallback(() => {
    timeout.cancel();
    setValue(null);
  }, [timeout]);

  return { value, show, clear };
}
