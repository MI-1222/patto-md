import { useRef, useState, type FC, type FormEvent } from 'react';
import { MAX_DOCUMENT_TITLE_QUERY_LENGTH } from '@patto-md/shared';
import {
  isTagFilterActive,
  type TagFilterState,
} from '../../../lib/documents/tagFilter';
import { useFocusRequest } from '../../../lib/ui/useFocusRequest';
import { TagFilterChips } from '../../tags/TagFilterChips';
import { FilterIcon, SearchIcon } from '../../svg/ActionIcons';
import { CloseSvg } from '../../svg';
import { TOUCH_TARGET_CLASS } from '../../ui/classes';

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

  const tagFilterButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestFocus = useFocusRequest();

  /** 検索を解除する。押したチップが消えるため、フォーカスは検索の欄へ移す。 */
  const clearSearch = () => {
    onSubmitSearch('');
    requestFocus(() => searchInputRef.current);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmitSearch(draft.trim());
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          ref={tagFilterButtonRef}
          type="button"
          onClick={onOpenTagFilter}
          aria-label={
            isActive ? `タグで絞り込む(${count} 件選択中)` : 'タグで絞り込む'
          }
          title="タグで絞り込む"
          className={`inline-flex shrink-0 items-center justify-center gap-1 rounded-control border px-2 py-1.5 text-xs transition-colors max-sm:min-w-11 pointer-coarse:min-w-11 ${TOUCH_TARGET_CLASS} ${
            isActive
              ? 'border-accent/40 bg-accent/10 text-accent'
              : 'border-line-strong bg-surface text-fg-muted hover:text-fg'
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
            ref={searchInputRef}
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={MAX_DOCUMENT_TITLE_QUERY_LENGTH}
            aria-label="タイトルで検索"
            placeholder="タイトルで検索"
            className={`min-w-0 flex-1 rounded-control border border-line-strong bg-surface px-3 py-1.5 text-xs text-fg outline-focus placeholder:text-fg-subtle focus-visible:outline-2 ${TOUCH_TARGET_CLASS}`}
          />
          <button
            type="submit"
            aria-label="検索"
            title="検索"
            className={`inline-flex shrink-0 items-center justify-center rounded-control border border-line-strong bg-surface px-2 py-1.5 text-fg-muted transition-colors hover:text-fg max-sm:min-w-11 pointer-coarse:min-w-11 ${TOUCH_TARGET_CLASS}`}
          >
            <SearchIcon className="size-4" />
          </button>
        </form>
        <div
          role="group"
          aria-label="一覧に出す範囲"
          className="inline-flex overflow-hidden rounded-control border border-line-strong text-xs"
        >
          {SCOPE_OPTIONS.map((option) => (
            <button
              key={option.label}
              type="button"
              aria-pressed={includeDescendants === option.value}
              onClick={() => onChangeIncludeDescendants(option.value)}
              className={`px-3 py-1.5 outline-focus transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 ${TOUCH_TARGET_CLASS} ${
                includeDescendants === option.value
                  ? 'bg-surface-strong text-heading'
                  : 'bg-surface text-fg-muted hover:text-fg'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <TagFilterChips
        filter={tagFilter}
        onChange={onChangeTagFilter}
        openerRef={tagFilterButtonRef}
      />
      {searchQuery && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={clearSearch}
            aria-label={`タイトル「${searchQuery}」の検索を解除`}
            className={`inline-flex max-w-full items-center gap-1 rounded-control border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-xs text-accent hover:bg-accent/20 ${TOUCH_TARGET_CLASS}`}
          >
            <span className="truncate">タイトル: {searchQuery}</span>
            <CloseSvg className="size-3 shrink-0" />
          </button>
        </div>
      )}
    </div>
  );
};
