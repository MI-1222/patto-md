import type { FC } from 'react';
import type { FolderPageView } from '../../../lib/folders/folderView';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';
import { Tabs } from '../../ui/Tabs';

/** フォルダのページの表示の切り替えの `props` 定義。 */
export interface FolderViewTabsProps {
  /** 今の表示。 */
  view: FolderPageView;
  /** 表示を切り替える。 */
  onChange: (view: FolderPageView) => void;
}

/** タブの内容を入れる領域の ID。タブの `aria-controls` と、領域の `id` を合わせる。 */
export const FOLDER_VIEW_PANEL_ID = 'folder-view-panel';

/**
 * 表示に対応するタブの ID。
 *
 * @param view - 表示。
 * @returns タブの `id`。内容の領域の `aria-labelledby` に使う。
 */
export function folderViewTabId(view: FolderPageView): string {
  return `folder-view-tab-${view}`;
}

/** タブの定義。 */
const TABS: { view: FolderPageView; label: string }[] = [
  { view: 'documents', label: '文書' },
  { view: 'settings', label: '設定' },
];

/**
 * フォルダのページの表示を、文書と設定の間で切り替えるタブ。
 *
 * 所有者にだけ出す。設定のタブは、選んでいるフォルダの設定を開く。
 * キー操作は `Tabs` に従う。設定に未保存の変更があって、確認で切り替えが取り消されたときは、フォーカスを移さない。
 * 今と同じタブへ移すキーでは、切り替えを呼ばない (履歴を積まないため)。
 */
export const FolderViewTabs: FC<FolderViewTabsProps> = ({ view, onChange }) => (
  <Tabs
    label="表示の切り替え"
    items={TABS.map((tab) => ({
      id: tab.view,
      label: tab.label,
      elementId: folderViewTabId(tab.view),
      panelId: FOLDER_VIEW_PANEL_ID,
    }))}
    selected={view}
    onSelect={onChange}
    className="flex gap-1 border-b border-line"
    tabClassName={(isSelected) =>
      `-mb-px border-b-2 px-3 py-2 text-sm ${TOUCH_TARGET_CLASS} ${
        isSelected
          ? 'border-accent font-semibold text-heading'
          : 'border-transparent text-fg-muted hover:text-fg'
      }`
    }
  />
);
