import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import type { TurnstileWidgetHandle } from './TurnstileWidget';

/** `TurnstileWidget` に渡して、トークンの保持と結び付ける `props`。 */
export interface TurnstileTokenWidgetProps {
  /** ウィジェットの操作ハンドル。`take` がリセットに使う。 */
  ref: RefObject<TurnstileWidgetHandle | null>;
  /** 発行されたトークンを保持する。 */
  onSuccess: (token: string) => void;
  /** 期限切れのトークンを捨てる。 */
  onExpire: () => void;
  /** 検証の失敗で、トークンを捨てる。 */
  onError: () => void;
  /** 検証のやり直しで、失敗の状態を解く。 */
  onRetry: () => void;
  /** 利用者の操作が要るかを覚える。 */
  onInteractiveChange: (isInteractive: boolean) => void;
}

/** Turnstile のトークンと、その操作。 */
export interface TurnstileTokenState {
  /** 保持しているトークン。無ければ `null`。 */
  token: string | null;
  /** 読み込みか検証に失敗し、やり直しを待っているか。 */
  failed: boolean;
  /**
   * 検証の欄が出ていて、利用者の操作を待っているか。
   * 欄が画面の外にある画面では、送信のボタンの近くで知らせるために使う。
   */
  needsInteraction: boolean;
  /** `TurnstileWidget` に渡す `props`。描画をまたいで同じオブジェクトである。 */
  widgetProps: TurnstileTokenWidgetProps;
  /**
   * トークンを取り出して使う。
   *
   * トークンは 1 回しか使えないため、保持している値を捨てて、ウィジェットをリセットする。
   * 描画を待たずに、呼んだ時点で最新の値を返す。
   *
   * @returns 取り出したトークン。無ければ `null`。
   */
  take: () => string | null;
  /** ウィジェットをリセットせずに、保持しているトークンを捨てる。 */
  clear: () => void;
}

/**
 * Turnstile のトークンを保持する。
 *
 * @returns トークンと、ウィジェットに渡す `props`、取り出しと破棄の関数。
 */
export function useTurnstileToken(): TurnstileTokenState {
  const [token, setToken] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const widgetRef = useRef<TurnstileWidgetHandle>(null);
  const [failed, setFailed] = useState(false);
  const [needsInteraction, setNeedsInteraction] = useState(false);

  const update = useCallback((next: string | null) => {
    tokenRef.current = next;
    setToken(next);
  }, []);

  const clear = useCallback(() => update(null), [update]);

  const take = useCallback(() => {
    const current = tokenRef.current;
    update(null);
    widgetRef.current?.reset();
    return current;
  }, [update]);

  const widgetProps = useMemo<TurnstileTokenWidgetProps>(
    () => ({
      ref: widgetRef,
      onSuccess: (next) => {
        setFailed(false);
        setNeedsInteraction(false);
        update(next);
      },
      onExpire: clear,
      onError: () => {
        setFailed(true);
        setNeedsInteraction(false);
        clear();
      },
      onRetry: () => {
        setFailed(false);
        setNeedsInteraction(false);
      },
      onInteractiveChange: setNeedsInteraction,
    }),
    [update, clear],
  );

  return { token, failed, needsInteraction, widgetProps, take, clear };
}
