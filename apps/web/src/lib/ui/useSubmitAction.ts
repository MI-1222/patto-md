import { useCallback, useRef, useState } from 'react';

/** `useSubmitAction` の戻り値。 */
export interface SubmitAction {
  /** 送信中か。成功した後も、`finish` を呼ぶまで `true` のままになる。 */
  isSubmitting: boolean;
  /** 利用者に見せる誤りの文言。無ければ `null`。 */
  error: string | null;
  /** 誤りの文言を、送信前の検査の結果に置き換えるか、`null` で消す。 */
  setError: (message: string | null) => void;
  /**
   * 送信する。成功すると、送信中のまま結果を返す。
   * 失敗すると、送信中を解除して誤りの文言を持ち、`null` を返す。送信中に呼んでも、何もせず `null` を返す。
   *
   * 成功の後の処理は、戻り値を受けて呼び出し側で行う。送信の失敗と取り違えないためである。
   *
   * @param action - 送信の処理。
   * @param handleError - 失敗を呼び出し側で扱う場合の処理。`true` を返すと、誤りの文言を持たない。
   */
  run: <T>(
    action: () => Promise<T>,
    handleError?: (error: unknown) => boolean,
  ) => Promise<{ value: T } | null>;
  /** 成功の後も画面を閉じない場合に、送信中を解除する。 */
  finish: () => void;
}

/**
 * 送信を伴う画面の、送信中の状態と誤りの表示を扱う。
 *
 * 失敗したときだけ送信中を解除し、成功した後は送信中を保つ。
 * 画面を閉じるまでの間に、同じ送信を重ねさせないためである。
 *
 * @param fallbackMessage - 例外にメッセージが無い場合の、誤りの文言。
 * @returns 送信の状態と操作。
 */
export function useSubmitAction(fallbackMessage: string): SubmitAction {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** 送信中か。再描画の前に重ねて呼ばれても、送信を 1 回にする。 */
  const isRunningRef = useRef(false);

  const run = useCallback(
    async <T>(
      action: () => Promise<T>,
      handleError?: (error: unknown) => boolean,
    ): Promise<{ value: T } | null> => {
      if (isRunningRef.current) return null;
      isRunningRef.current = true;
      setError(null);
      setIsSubmitting(true);
      try {
        return { value: await action() };
      } catch (caught) {
        // `handleError` が例外を投げても送信中のままにならないよう、先に解除する。
        isRunningRef.current = false;
        setIsSubmitting(false);
        if (!handleError?.(caught)) {
          setError(
            caught instanceof Error && caught.message
              ? caught.message
              : fallbackMessage,
          );
        }
        return null;
      }
    },
    [fallbackMessage],
  );

  const finish = useCallback(() => {
    isRunningRef.current = false;
    setIsSubmitting(false);
  }, []);

  return { isSubmitting, error, setError, run, finish };
}
