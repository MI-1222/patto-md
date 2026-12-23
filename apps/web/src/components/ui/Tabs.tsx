/**
 * タブの並び。選択の表示と、キー操作を扱う。
 *
 * @module
 */

import type { KeyboardEvent, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { getTabKeyTarget } from '../../lib/ui/tabKeys';

/** タブの定義。 */
export interface TabItem<T extends string> {
  /** タブの識別子。 */
  id: T;
  /** タブに表示する内容。 */
  label: ReactNode;
  /** タブの要素の `id`。内容の領域の `aria-labelledby` に使う。 */
  elementId: string;
  /** 内容の領域の `id`。内容を描画していないタブでは省く。 */
  panelId?: string;
}

/** `Tabs` の `props`。 */
export interface TabsProps<T extends string> {
  /** タブの並びの名前 (`aria-label`)。 */
  label: string;
  /** タブの定義。左から右の順。 */
  items: readonly TabItem<T>[];
  /** 選択中のタブ。 */
  selected: T;
  /** タブを選ぶ操作の通知。呼び出し側は、切り替えを取り消してもよい。 */
  onSelect: (id: T) => void;
  /** すべてのタブを無効にするか。 */
  disabled?: boolean;
  /** 並びのクラス。 */
  className: string;
  /** 各タブのクラス。 */
  tabClassName: (isSelected: boolean) => string;
}

/**
 * タブの並び (`role="tablist"`)。内容の領域は、呼び出し側が描画する。
 *
 * 矢印キーと `Home`、`End` でタブを移り、選択中のタブだけを `Tab` キーの対象にする。
 * キー操作では、選択が移ったタブへフォーカスを移す。`onSelect` が同期的に選択を変えなければ、フォーカスは移さない。
 * 選択中のタブへ向かうキーでは、`onSelect` を呼ばない。
 *
 * @param props - タブの定義、選択中のタブ、選ぶ操作の通知、クラス。
 */
export function Tabs<T extends string>({
  label,
  items,
  selected,
  onSelect,
  disabled,
  className,
  tabClassName,
}: TabsProps<T>) {
  /** 矢印キーと `Home`、`End` で、タブの選択とフォーカスを移す。 */
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = getTabKeyTarget(
      event.key,
      selected,
      items.map((item) => item.id),
      event,
    );
    if (next === null || disabled) {
      return;
    }
    event.preventDefault();
    if (next === selected) {
      return;
    }
    // 親が切り替えを受け入れたかを、描画の結果で確かめるため、同期的に反映させる。
    flushSync(() => onSelect(next));
    const nextId = items.find((item) => item.id === next)?.elementId;
    const nextTab = nextId ? document.getElementById(nextId) : null;
    if (nextTab?.getAttribute('aria-selected') === 'true') {
      nextTab.focus();
    }
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className={className}
    >
      {items.map((item) => {
        const isSelected = item.id === selected;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={item.elementId}
            aria-selected={isSelected}
            aria-controls={item.panelId}
            tabIndex={isSelected ? 0 : -1}
            disabled={disabled}
            onClick={() => onSelect(item.id)}
            className={tabClassName(isSelected)}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
