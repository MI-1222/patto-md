/**
 * 狭い画面で、編集、プレビュー、参加者を切り替えるタブ。
 *
 * 矢印キーと `Home` `End` で移動する。画面の上部に固定し、内容を送っても切り替えられる。
 *
 * @module
 */

import { Tabs } from '../ui/Tabs';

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
  /** 選択中のタブ。 */
  active: CollabTabId;
  /** タブを選んだときに呼ぶ。引数は選んだタブの識別子。 */
  onChange: (id: CollabTabId) => void;
}

/**
 * タブの並び。
 *
 * @param props - 選択中のタブと、切り替えの通知。
 */
export function CollabTabBar({ active, onChange }: CollabTabBarProps) {
  return (
    <Tabs
      label="編集とプレビューの切り替え"
      items={COLLAB_TABS.map((tab) => ({
        id: tab.id,
        label: tab.label,
        elementId: collabTabId(tab.id),
        panelId: collabPanelId(tab.id),
      }))}
      selected={active}
      onSelect={onChange}
      className="sticky top-14 z-30 -mx-4 flex border-b border-neutral-800 bg-neutral-950 px-4 md:hidden"
      tabClassName={(isSelected) =>
        `min-h-11 flex-1 border-b-2 px-3 text-sm font-medium transition-colors ${
          isSelected
            ? 'border-blue-500 text-blue-400'
            : 'border-transparent text-neutral-400 hover:text-neutral-200'
        }`
      }
    />
  );
}
