import { useCallback, useSyncExternalStore } from 'react';

/**
 * メディアクエリの一致を返し、条件の変化にも追従する。
 *
 * サーバーでの描画と、ハイドレーション中の描画では `false` を返し、載せた後の判定で切り替える。
 * ブラウザだけの描画では、最初の描画から判定の結果を返す。
 * `matchMedia` が無い環境では、常に `false` を返す。
 *
 * @param query - メディアクエリ。
 * @returns 一致していれば `true`。
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => {};
      const list = window.matchMedia(query);
      list.addEventListener?.('change', onChange);
      return () => list.removeEventListener?.('change', onChange);
    },
    [query],
  );

  return useSyncExternalStore(
    subscribe,
    () =>
      typeof window.matchMedia === 'function' &&
      window.matchMedia(query).matches,
    () => false,
  );
}
