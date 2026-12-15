/**
 * タブの並びでの、キー操作の移動先を求める。
 *
 * WAI-ARIA のタブの作法に従う。左右の矢印キーで隣のタブへ移り、端では反対側へ回る。
 * `Home` で先頭、`End` で末尾のタブへ移る。
 *
 * `Alt`、`Ctrl`、`Meta` を押しているときは、ブラウザの操作 (`Alt+←` の「戻る」など) を妨げないよう、移動しない。
 *
 * @param key - 押したキー (`KeyboardEvent.key`)。
 * @param current - 今のタブ。
 * @param tabs - タブの並び。左から右の順で渡す。
 * @param modifiers - 押している修飾キー。`KeyboardEvent` をそのまま渡せる。
 * @returns 移動先のタブ。タブに関係のないキー、修飾キーとの組み合わせ、今のタブが並びに無い場合は `null`。
 */
export function getTabKeyTarget<T>(
  key: string,
  current: T,
  tabs: readonly T[],
  modifiers: {
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    shiftKey?: boolean;
  } = {},
): T | null {
  if (modifiers.altKey || modifiers.ctrlKey || modifiers.metaKey) {
    return null;
  }
  const index = tabs.indexOf(current);
  if (index === -1 || tabs.length === 0) {
    return null;
  }
  switch (key) {
    case 'ArrowRight':
      return tabs[(index + 1) % tabs.length];
    case 'ArrowLeft':
      return tabs[(index - 1 + tabs.length) % tabs.length];
    case 'Home':
      return tabs[0];
    case 'End':
      return tabs[tabs.length - 1];
    default:
      return null;
  }
}
