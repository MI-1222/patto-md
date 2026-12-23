import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * 最新の値を持つ `ref` を返す。非同期の処理の完了後やイベントで、描画後の最新の値を読むために使う。
 *
 * 値は描画の後に書き込むため、描画中は読まない。
 * 次の描画より前に値を変える必要がある場合は、イベントや非同期の処理の中で直接代入できる。
 * Effect の中で読むだけの場合は、`useEffectEvent` を使う。
 *
 * @param value - 持たせる値。
 * @returns 描画のたびに `value` へ更新する `ref`。
 */
export function useLatest<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
