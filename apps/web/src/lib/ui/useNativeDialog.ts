/**
 * ネイティブの `<dialog>` を、モーダルとして開くフック。
 *
 * @module
 */

import { useEffect, useRef, type MouseEvent, type SyntheticEvent } from 'react';
import { lockBackgroundScroll } from './scrollLock';

/**
 * `<dialog>` をモーダルとして開き、背景のクリックで閉じる。
 *
 * `showModal()` で開くため、最上位のレイヤーに出て、祖先の `overflow` や `backdrop-filter` の影響を受けない。
 * フォーカスの閉じ込め、背景の不活性化、Esc キーで閉じる処理はブラウザが行う。
 * 背後のスクロールはブラウザが止めないため、`isOpen` の間はこのフックが止める。
 * 中で押して背景の上で離した操作 (入力欄の文字選択のドラッグなど) では閉じない。
 *
 * `isOpen` が `false` になっても閉じない。閉じた後に `<dialog>` を描画から外すのは、呼び出し側が行う。
 * 閉じた後の処理は、`<dialog>` の `onClose` に書く。
 * 開いたときのフォーカスを指定する場合は、このフックより後に置いた `useEffect` で移す。
 *
 * @param isOpen - `<dialog>` を描画しているか。`true` になった時点で開く。
 * @param isBusy - 処理の完了待ちか。待つ間は、背景のクリックと Esc キー (`cancel`) で閉じない。
 * @returns 閉じる操作に使う `dialogRef` と、`<dialog>` へ展開する `dialogProps`。
 */
export function useNativeDialog(isOpen: boolean, isBusy = false) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  /** 背景の上で押し始めたか。`::backdrop` や、画面全体を覆う `<dialog>` の余白への操作は、対象が `<dialog>` 自身になる。 */
  const isBackdropPressedRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (isOpen && dialog && !dialog.open) {
      dialog.showModal();
    }
    return isOpen ? lockBackgroundScroll() : undefined;
  }, [isOpen]);

  return {
    /** `<dialog>` の要素への参照。閉じる操作 (`close()`) に使う。 */
    dialogRef,
    /** `<dialog>` へ展開する属性。 */
    dialogProps: {
      /** `dialogRef` と同じ参照。 */
      ref: dialogRef,
      /** 処理の完了待ちの間は、Esc キーで閉じる操作を取り消す。 */
      onCancel: (event: SyntheticEvent<HTMLDialogElement>) => {
        if (isBusy) {
          event.preventDefault();
        }
      },
      /** 背景の上で押し始めたかを覚える。 */
      onMouseDown: (event: MouseEvent<HTMLDialogElement>) => {
        isBackdropPressedRef.current = event.target === event.currentTarget;
      },
      /** 背景の上で押して離した場合に閉じる。処理の完了待ちの間は閉じない。 */
      onClick: (event: MouseEvent<HTMLDialogElement>) => {
        if (
          event.target === event.currentTarget &&
          isBackdropPressedRef.current &&
          !isBusy
        ) {
          event.currentTarget.close();
        }
        isBackdropPressedRef.current = false;
      },
    },
  };
}
