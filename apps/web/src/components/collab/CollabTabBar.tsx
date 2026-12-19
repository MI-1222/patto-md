/**
 * スマートフォンの幅で、編集、プレビュー、参加者を切り替えるタブ。
 *
 * 矢印キーと `Home` `End` で移動する。画面の上部に固定し、内容を送っても切り替えられる。
 */

import { useRef, type KeyboardEvent } from 'react';

/** タブの識別子。 */
export type CollabTabId = 'edit' | 'preview' | 'people';

/** タブの定義。 */
export const COLLAB_TABS: ReadonlyArray<{ id: CollabTabId; label: string }> = [
  { id: 'edit', label: '編集' },
  { id: 'preview', label: 'プレビュー' },
  { id: 'people', label: '参加者' },
];

/** タブの要素の ID を返す。 */
export function collabTabId(id: CollabTabId): string {
  return `collab-tab-${id}`;
}

/** タブに対応する内容の要素の ID を返す。 */
export function collabPanelId(id: CollabTabId): string {
  return `collab-panel-${id}`;
}

/** `CollabTabBar` の `props`。 */
export interface CollabTabBarProps {
  active: CollabTabId;
  onChange: (id: CollabTabId) => void;
}

/**
 * タブの並び。
 *
 * @param props - 選択中のタブと、切り替えの通知。
 */
export function CollabTabBar({ active, onChange }: CollabTabBarProps) {
  const refs = useRef<Partial<Record<CollabTabId, HTMLButtonElement | null>>>(
    {},
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const index = COLLAB_TABS.findIndex((tab) => tab.id === active);
    let next = index;
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % COLLAB_TABS.length;
        break;
      case 'ArrowLeft':
        next = (index - 1 + COLLAB_TABS.length) % COLLAB_TABS.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = COLLAB_TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = COLLAB_TABS[next].id;
    onChange(target);
    refs.current[target]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="編集とプレビューの切り替え"
      className="sticky top-14 z-30 -mx-4 flex border-b border-neutral-800 bg-neutral-950 px-4 md:hidden"
    >
      {COLLAB_TABS.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            ref={(element) => {
              refs.current[tab.id] = element;
            }}
            type="button"
            role="tab"
            id={collabTabId(tab.id)}
            aria-selected={selected}
            aria-controls={collabPanelId(tab.id)}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={handleKeyDown}
            className={`min-h-11 flex-1 border-b-2 px-3 text-sm font-medium transition-colors ${
              selected
                ? 'border-blue-500 text-blue-400'
                : 'border-transparent text-neutral-400 hover:text-neutral-200'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
