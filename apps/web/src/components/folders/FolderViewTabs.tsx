import type { FC } from 'react';
import type { FolderPageView } from '../../lib/folders/folderView';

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
 */
export const FolderViewTabs: FC<FolderViewTabsProps> = ({ view, onChange }) => (
  <div
    role="tablist"
    aria-label="表示の切り替え"
    className="flex gap-1 border-b border-neutral-800"
  >
    {TABS.map((tab) => {
      const isSelected = view === tab.view;
      return (
        <button
          key={tab.view}
          type="button"
          id={folderViewTabId(tab.view)}
          role="tab"
          aria-selected={isSelected}
          aria-controls={FOLDER_VIEW_PANEL_ID}
          onClick={() => onChange(tab.view)}
          className={`-mb-px border-b-2 px-3 py-2 text-sm ${
            isSelected
              ? 'border-blue-500 font-semibold text-neutral-100'
              : 'border-transparent text-neutral-400 hover:text-neutral-200'
          }`}
        >
          {tab.label}
        </button>
      );
    })}
  </div>
);
