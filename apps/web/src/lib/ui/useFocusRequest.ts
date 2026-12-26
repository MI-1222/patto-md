import { useCallback, useEffect, useRef, useState } from 'react';

/** フォーカスを移す先の要素を返す関数。 */
export type FocusTarget = () => HTMLElement | null | undefined;

/**
 * フォーカスが、どの要素にも残っていないかを返す。
 *
 * 押したボタンが無効になるか、描画から消えると、フォーカスは `body` へ移る。
 * 無効になった要素を `document.activeElement` に残すブラウザもあるため、合わせて確かめる。
 *
 * @returns 残っていなければ `true`。
 */
export function isFocusLost(): boolean {
  const active = document.activeElement;
  return (
    !active ||
    active === document.body ||
    active === document.documentElement ||
    active.matches(':disabled')
  );
}

/**
 * 操作の結果を描画した後に、フォーカスを移す関数を返す。
 *
 * 送信の失敗でボタンが無効から戻る場合や、押した要素が消える場合に、次に見せる要素へ移すために使う。
 * 待っている間に利用者が別の要素へ移っていれば、奪わずにそのまま残す。
 *
 * 移す先は、描画の後に評価する。`null` を返した場合は移さない。
 * 見出しや結果の文のように、通常はフォーカスを受けない要素には `tabIndex={-1}` を付ける。
 *
 * @returns フォーカスの移動を予約する関数。描画をまたいで同じ関数である。
 */
export function useFocusRequest(): (target: FocusTarget) => void {
  const targetRef = useRef<FocusTarget | null>(null);
  /** 値を進めると、次の描画の後にフォーカスを移す。 */
  const [request, setRequest] = useState(0);

  useEffect(() => {
    const target = targetRef.current;
    targetRef.current = null;
    if (target && isFocusLost()) {
      target()?.focus();
    }
  }, [request]);

  return useCallback((target: FocusTarget) => {
    targetRef.current = target;
    setRequest((current) => current + 1);
  }, []);
}
