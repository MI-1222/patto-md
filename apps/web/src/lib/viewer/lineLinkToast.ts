import { LINE_LINK_TOAST_ID } from '../ui/elementIds';

/** トーストを表示しておく時間 (ミリ秒)。 */
export const LINE_LINK_TOAST_DISPLAY_MS = 2500;

/** トーストの出し入れの遷移の時間 (ミリ秒)。クラスの `duration-300` とそろえる。 */
export const LINE_LINK_TOAST_TRANSITION_MS = 300;

/**
 * 表示・非表示によらないクラス。
 *
 * 遷移の対象は不透明度と移動に絞る。すべてのプロパティを対象にすると、意図しないプロパティの変化まで補間されるためである。
 */
const BASE_CLASS_NAME =
  'pointer-events-none fixed right-6 bottom-6 z-50 flex items-center gap-2 rounded-lg border border-neutral-700 bg-neutral-900/95 px-4 py-2.5 text-xs font-medium text-emerald-400 shadow-2xl backdrop-blur-md transition-[opacity,translate] duration-300 print:hidden';

/** 隠している間のクラス。移動は動きを減らす設定では行わず、不透明度の変化だけにする。 */
const HIDDEN_CLASS_NAMES = ['opacity-0', 'motion-safe:translate-y-2'];

/** 表示している間のクラス。 */
const VISIBLE_CLASS_NAMES = ['opacity-100', 'motion-safe:translate-y-0'];

/**
 * 閲覧ページで、行や見出しのリンクのコピーを知らせるトースト。
 */
export interface LineLinkToast {
  /**
   * 文言を表示し、一定時間の後に隠す。
   *
   * 表示中に呼ぶと文言を差し替え、隠すまでの時間を数え直す。
   * 表示中に同じ文言で呼んだ場合、文言が変わらないため、スクリーンリーダーは読み上げ直さないことがある。
   *
   * @param message - 表示する文言。
   */
  show(message: string): void;
}

/**
 * 行のリンクのトーストを作り、文言の無い状態で文書に置く。
 *
 * 要素は `role="status"` のライブリージョンで、作成の時点で置いておき、通知のたびに文言だけを差し替える。
 * 文言付きの要素を通知の時点で足すと、スクリーンリーダーが最初の通知を読み上げない場合があるためである。
 * 隠す遷移が終わったら文言を消し、隠れた古い文言を支援技術から読めないようにする。
 * ページの読み込み時など、最初の通知より前に呼ぶ。同じ ID の要素が既にあれば、それを使う。
 *
 * @param ownerDocument - トーストを置く文書。
 * @returns 文言を表示する関数を持つオブジェクト。
 */
export function createLineLinkToast(
  ownerDocument: Document = document,
): LineLinkToast {
  let toast = ownerDocument.getElementById(LINE_LINK_TOAST_ID);
  if (!toast) {
    toast = ownerDocument.createElement('div');
    toast.id = LINE_LINK_TOAST_ID;
    toast.setAttribute('role', 'status');
    toast.className = BASE_CLASS_NAME;
    toast.classList.add(...HIDDEN_CLASS_NAMES);
    ownerDocument.body.appendChild(toast);
  }
  const toastElement = toast;

  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let clearTextTimer: ReturnType<typeof setTimeout> | undefined;

  return {
    show(message: string) {
      clearTimeout(hideTimer);
      clearTimeout(clearTextTimer);

      toastElement.textContent = message;
      toastElement.classList.remove(...HIDDEN_CLASS_NAMES);
      toastElement.classList.add(...VISIBLE_CLASS_NAMES);

      hideTimer = setTimeout(() => {
        toastElement.classList.remove(...VISIBLE_CLASS_NAMES);
        toastElement.classList.add(...HIDDEN_CLASS_NAMES);
        clearTextTimer = setTimeout(() => {
          toastElement.textContent = '';
        }, LINE_LINK_TOAST_TRANSITION_MS);
      }, LINE_LINK_TOAST_DISPLAY_MS);
    },
  };
}
