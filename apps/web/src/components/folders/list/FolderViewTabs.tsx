import type { FC, KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type { FolderPageView } from '../../../lib/folders/folderView';
import { getTabKeyTarget } from '../../../lib/ui/tabKeys';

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
 * 矢印キーと `Home`、`End` でタブを移り、選択中のタブだけを `Tab` キーの対象にする。
 */
export const FolderViewTabs: FC<FolderViewTabsProps> = ({ view, onChange }) => {
  /**
   * 矢印キーと `Home`、`End` で、タブの選択を移し、選択が移ったタブへフォーカスを移す。
   *
   * 設定に未保存の変更があって、確認で切り替えが取り消されたときは、フォーカスを移さない。
   * 今と同じタブへ移すキーでは、切り替えを呼ばない (履歴を積まないため)。
   */
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = getTabKeyTarget(
      event.key,
      view,
      TABS.map((tab) => tab.view),
      event,
    );
    if (next === null) {
      return;
    }
    event.preventDefault();
    if (next === view) {
      return;
    }
    // 親が切り替えを受け入れたかを、描画の結果で確かめるため、同期的に反映させる。
    flushSync(() => onChange(next));
    const nextTab = document.getElementById(folderViewTabId(next));
    if (nextTab?.getAttribute('aria-selected') === 'true') {
      nextTab.focus();
    }
  };

  return (
    <div
      role="tablist"
      aria-label="表示の切り替え"
      onKeyDown={handleKeyDown}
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
            tabIndex={isSelected ? 0 : -1}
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
};
