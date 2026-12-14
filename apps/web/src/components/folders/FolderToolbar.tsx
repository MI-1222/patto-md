import type { FC } from 'react';
import {
  isTagFilterActive,
  type TagFilterState,
} from '../../lib/documents/tagFilter';
import { TagFilterChips } from '../documents/TagFilterChips';
import { FilterIcon } from '../svg/ActionIcons';

/** フォルダの表のツールバーの `props` 定義。 */
export interface FolderToolbarProps {
  /** 現在のタグの絞り込み。 */
  tagFilter: TagFilterState;
  /** タグの絞り込みのモーダルを開く。 */
  onOpenTagFilter: () => void;
  /** チップを外す、または解除したときに、新しい絞り込みを渡す。 */
  onChangeTagFilter: (next: TagFilterState) => void;
  /** 子孫のフォルダの文書もまとめて出すか。 */
  includeDescendants: boolean;
  /** 「このフォルダ」と「子孫をまとめて」を切り替えたときに呼ぶ。 */
  onChangeIncludeDescendants: (next: boolean) => void;
}

/** 範囲の切り替えの選択肢。 */
const SCOPE_OPTIONS = [
  { value: false, label: 'このフォルダ' },
  { value: true, label: '子孫をまとめて' },
] as const;

/**
 * フォルダの表の上のツールバー。
 *
 * タグの絞り込みのボタン(アイコンのみ。絞り込み中は選んだ数を添える)と、
 * 表に出す範囲の切り替えを 1 行に置き、選んだタグのチップは、その下の別の行に出す。
 */
export const FolderToolbar: FC<FolderToolbarProps> = ({
  tagFilter,
  onOpenTagFilter,
  onChangeTagFilter,
  includeDescendants,
  onChangeIncludeDescendants,
}) => {
  const isActive = isTagFilterActive(tagFilter);
  const count = tagFilter.expression.trim() ? 1 : tagFilter.chips.length;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onOpenTagFilter}
          aria-label={
            isActive ? `タグで絞り込む(${count} 件選択中)` : 'タグで絞り込む'
          }
          title="タグで絞り込む"
          className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-xs transition-colors ${
            isActive
              ? 'border-blue-500/50 bg-blue-500/10 text-blue-300'
              : 'border-neutral-800 bg-neutral-900/60 text-neutral-400 hover:text-neutral-200'
          }`}
        >
          <FilterIcon className="size-4" />
          {isActive && <span>{count}</span>}
        </button>
        <div
          role="group"
          aria-label="表に出す範囲"
          className="inline-flex overflow-hidden rounded-lg border border-neutral-800 text-xs"
        >
          {SCOPE_OPTIONS.map((option) => (
            <button
              key={option.label}
              type="button"
              aria-pressed={includeDescendants === option.value}
              onClick={() => onChangeIncludeDescendants(option.value)}
              className={`px-3 py-1.5 transition-colors ${
                includeDescendants === option.value
                  ? 'bg-neutral-700 text-neutral-100'
                  : 'bg-neutral-900/60 text-neutral-400 hover:text-neutral-200'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <TagFilterChips filter={tagFilter} onChange={onChangeTagFilter} />
    </div>
  );
};
