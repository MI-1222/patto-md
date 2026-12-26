import { useEffect, type RefObject } from 'react';
import { lockBackgroundScroll } from './scrollLock';

/** Tab キーで止まる要素を探すセレクタ。 */
const TABBABLE_SELECTOR =
  'a[href], button, input, select, textarea, summary, [tabindex]';

/** 押された要素として覚える対象のセレクタ。 */
const PRESSABLE_SELECTOR =
  'button, a[href], summary, [role="menuitem"], [role="button"], [tabindex]';

/** 直近に押された (`pointerdown` の対象になった) 要素。 */
let lastPressedElement: HTMLElement | null = null;

// Safari は、クリックしたボタンへフォーカスを移さないため、押した要素を自分で覚えておく。
// モーダルの部品が読み込まれた時点から記録するため、モジュールの評価時に登録する。
if (typeof document !== 'undefined') {
  document.addEventListener(
    'pointerdown',
    (event) => {
      const target = event.target;
      lastPressedElement =
        target instanceof Element
          ? target.closest<HTMLElement>(PRESSABLE_SELECTOR)
          : null;
    },
    true,
  );
  // キーボードで操作した後は、以前に押した要素を戻し先にしない。
  document.addEventListener(
    'keydown',
    () => {
      lastPressedElement = null;
    },
    true,
  );
}

/**
 * モーダルを閉じたときに、フォーカスを戻す先を求める。
 *
 * フォーカスを持つ要素があれば、それを返す。ボタンを押してもフォーカスが移らないブラウザ (Safari) では、
 * `document.activeElement` が `body` のままのため、直近に押した要素を返す。
 * 押した後にキー操作があった場合は、記録が古いため使わない。
 *
 * @returns 戻す先の要素。見つからなければ `null`。
 */
export function resolveReturnFocusTarget(): HTMLElement | null {
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    active !== document.body &&
    active !== document.documentElement
  ) {
    return active;
  }
  return lastPressedElement?.isConnected ? lastPressedElement : null;
}

/**
 * 要素の中で、Tab キーで止まる要素を、文書の順に返す。
 *
 * 無効な要素、`tabindex="-1"` の要素、`hidden` や不活性 (`inert`) の祖先の中の要素、`type="hidden"` の入力欄は含めない。
 *
 * @param root - 探す範囲の要素。
 * @returns Tab キーで止まる要素の一覧。
 */
export function getTabbableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR),
  ).filter((element) => {
    if (element.matches(':disabled')) return false;
    if (element.getAttribute('tabindex') === '-1') return false;
    if (element instanceof HTMLInputElement && element.type === 'hidden') {
      return false;
    }
    return element.closest('[hidden], [inert]') === null;
  });
}

/**
 * Tab キーの押下を、`root` の中だけで巡回させる。
 *
 * 最後の要素からの Tab は最初の要素へ、最初の要素からの Shift+Tab は最後の要素へ移す。
 * `root` の外と、`root` 自身 (カードの空白をクリックした後) にフォーカスがあるときは、中の端の要素へ戻す。
 * 止まる要素が無いときは、`root` 自身へ移す (`tabindex="-1"` が要る)。
 * 途中の要素では何もせず、ブラウザの通常の移動に任せる。
 *
 * @param event - `keydown` のイベント。
 * @param root - 巡回させる範囲の要素。
 */
export function trapTabKey(event: KeyboardEvent, root: HTMLElement): void {
  if (event.key !== 'Tab' || event.defaultPrevented || event.isComposing) {
    return;
  }
  const tabbables = getTabbableElements(root);
  const first = tabbables[0];
  const last = tabbables[tabbables.length - 1];
  if (!first || !last) {
    event.preventDefault();
    root.focus();
    return;
  }
  const active = document.activeElement;
  if (!(active instanceof Node) || active === root || !root.contains(active)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
    return;
  }
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * `root` を含む枝以外の要素を、すべて不活性 (`inert`) にする。
 *
 * `root` から `body` までの祖先をたどり、それぞれの兄弟の要素に `inert` を付ける。
 * もともと `inert` の要素には触れない。`script`、`style`、`link` は対象にしない。
 *
 * @param root - 活性のまま残す枝の中の要素。
 * @returns 付けた `inert` を外す関数。
 */
export function makeBackgroundInert(root: HTMLElement): () => void {
  const changed: Element[] = [];
  let node: HTMLElement = root;
  while (node !== document.body && node.parentElement) {
    const parent: HTMLElement = node.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (
        sibling === node ||
        sibling.hasAttribute('inert') ||
        ['SCRIPT', 'STYLE', 'LINK'].includes(sibling.tagName)
      ) {
        continue;
      }
      sibling.setAttribute('inert', '');
      changed.push(sibling);
    }
    node = parent;
  }
  return () => {
    for (const element of changed) {
      element.removeAttribute('inert');
    }
  };
}

/**
 * 開いている間のモーダルのフォーカスを管理する。
 *
 * - 開いた時点の、フォーカスの戻し先を覚える (`resolveReturnFocusTarget`)。
 * - 背景を不活性にしてスクロールを止め、Tab キーの移動をモーダルの中に閉じ込める。
 * - 閉じたら、背景を元に戻し、覚えた要素へフォーカスを戻す。
 *
 * 開いたときの最初のフォーカスの移動は、呼び出し側が行う。このフックより後に、その処理の `useEffect` を置くこと。
 * モーダルの `root` は、Tab で止まる要素が無い場合のために、`tabindex="-1"` を持たせる。
 *
 * @param rootRef - モーダルの外枠 (`role="dialog"` の要素) への参照。
 */
export function useModalFocus(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const returnTarget = resolveReturnFocusTarget();
    const restoreBackground = makeBackgroundInert(root);
    const unlockScroll = lockBackgroundScroll();
    const handleKeyDown = (event: KeyboardEvent) => trapTabKey(event, root);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      restoreBackground();
      unlockScroll();
      if (returnTarget?.isConnected) {
        returnTarget.focus();
      }
    };
    // 開いたときだけ、フォーカスを管理する。
  }, [rootRef]);
}
