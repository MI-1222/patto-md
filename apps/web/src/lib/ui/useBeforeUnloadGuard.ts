import { useEffect, useRef } from 'react';

/**
 * ページを閉じる、再読み込みする、別のサイトへ移るときに、ブラウザの確認を出す。
 *
 * 判定の関数は、ページを離れる時点で呼ぶ。`ref` の値を読む関数を渡してもよい。
 * 描画のたびに新しい関数を渡しても、リスナーは登録し直さない。
 *
 * @param shouldWarn - 確認を出すときに `true` を返す関数。
 */
export function useBeforeUnloadGuard(shouldWarn: () => boolean): void {
  const shouldWarnRef = useRef(shouldWarn);

  useEffect(() => {
    shouldWarnRef.current = shouldWarn;
  });

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!shouldWarnRef.current()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, []);
}
