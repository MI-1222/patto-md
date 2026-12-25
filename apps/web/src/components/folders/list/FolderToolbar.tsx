import { useState, type FC, type FormEvent } from 'react';
import { MAX_DOCUMENT_TITLE_QUERY_LENGTH } from '@patto-md/shared';
import {
  isTagFilterActive,
  type TagFilterState,
} from '../../../lib/documents/tagFilter';
import { TagFilterChips } from '../../tags/TagFilterChips';
import { FilterIcon, SearchIcon } from '../../svg/ActionIcons';
import { CloseSvg } from '../../svg';

/** フォルダの中身のツールバーの `props` 定義。 */
export interface FolderToolbarProps {
  /** 現在のタグの絞り込み。 */
  tagFilter: TagFilterState;
  /** タグの絞り込みのモーダルを開く。 */
  onOpenTagFilter: () => void;
  /** チップを外す、または解除したときに、新しい絞り込みを渡す。 */
  onChangeTagFilter: (next: TagFilterState) => void;
  /** 実行中の題名の検索語。検索していないときは空文字。 */
  searchQuery: string;
  /** 検索の実行(Enter か検索ボタン)と解除のときに、前後の空白を除いた検索語を渡す。空文字なら解除。 */
  onSubmitSearch: (query: string) => void;
  /** 子孫のフォルダの文書もまとめて出すか。 */
  includeDescendants: boolean;
  /** 「このフォルダ」と「下の階層もまとめて」を切り替えたときに呼ぶ。 */
  onChangeIncludeDescendants: (next: boolean) => void;
}

/** 範囲の切り替えの選択肢。 */
const SCOPE_OPTIONS = [
  { value: false, label: 'このフォルダ' },
  { value: true, label: '下の階層もまとめて' },
] as const;

/**
 * フォルダの中身の一覧の上のツールバー。
 *
 * タグの絞り込みのボタン(アイコンのみ。絞り込み中は選んだ数を添える)、題名の検索欄、
 * 一覧に出す範囲の切り替えを 1 行に置き、選んだタグと検索語のチップは、その下の別の行に出す。
 * 検索は、Enter か検索ボタンを押したときに実行する(入力のたびには実行しない)。
 */
export const FolderToolbar: FC<FolderToolbarProps> = ({
  tagFilter,
  onOpenTagFilter,
  onChangeTagFilter,
  searchQuery,
  onSubmitSearch,
  includeDescendants,
  onChangeIncludeDescendants,
}) => {
  const isActive = isTagFilterActive(tagFilter);
  const count = tagFilter.expression.trim() ? 1 : tagFilter.chips.length;
  /** 入力中の検索語。実行するまでは、一覧に反映しない。 */
  const [draft, setDraft] = useState(searchQuery);
  /** 入力欄を最後に合わせた、実行中の検索語。 */
  const [syncedQuery, setSyncedQuery] = useState(searchQuery);

  // 実行中の検索語が変わったとき(送信、チップでの解除など)は、描画の途中で入力欄も合わせる。
  if (syncedQuery !== searchQuery) {
    setSyncedQuery(searchQuery);
    setDraft(searchQuery);
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmitSearch(draft.trim());
  };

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
        <form
          role="search"
          onSubmit={handleSubmit}
          className="flex min-w-48 flex-1 items-center gap-1"
        >
          <input
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={MAX_DOCUMENT_TITLE_QUERY_LENGTH}
            aria-label="タイトルで検索"
            placeholder="タイトルで検索"
            className="min-w-0 flex-1 rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-1.5 text-xs text-neutral-200 placeholder:text-fg-subtle focus:border-blue-500/60 focus:outline-none"
          />
          <button
            type="submit"
            aria-label="検索"
            title="検索"
            className="inline-flex shrink-0 items-center rounded-lg border border-neutral-800 bg-neutral-900/60 px-2 py-1.5 text-neutral-400 transition-colors hover:text-neutral-200"
          >
            <SearchIcon className="size-4" />
          </button>
        </form>
        <div
          role="group"
          aria-label="一覧に出す範囲"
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
      {searchQuery && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSubmitSearch('')}
            aria-label={`タイトル「${searchQuery}」の検索を解除`}
            className="inline-flex max-w-full items-center gap-1 rounded-full border border-blue-500/40 bg-blue-500/10 px-2.5 py-0.5 text-xs text-blue-300 hover:bg-blue-500/20"
          >
            <span className="truncate">タイトル: {searchQuery}</span>
            <CloseSvg className="size-3 shrink-0" />
          </button>
        </div>
      )}
    </div>
  );
};
