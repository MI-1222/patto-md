import type { FC } from 'react';
import {
  EMPTY_TAG_FILTER,
  isTagFilterActive,
  toggleTagChip,
  type TagFilterState,
} from '../../lib/documents/tagFilter';
import { CloseSvg } from '../svg';

/** 選んだタグの行の `props` 定義。 */
export interface TagFilterChipsProps {
  /** 現在の絞り込みの状態。 */
  filter: TagFilterState;
  /** チップを外す、または絞り込みを解除したときに、新しい状態を渡す。 */
  onChange: (next: TagFilterState) => void;
}

/**
 * 選んだタグを、外せるチップの行で出す。
 *
 * 式で絞り込んでいるときは、式全体を 1 つのチップにする。絞り込んでいなければ何も描画しない。
 */
export const TagFilterChips: FC<TagFilterChipsProps> = ({
  filter,
  onChange,
}) => {
  if (!isTagFilterActive(filter)) return null;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {filter.expression.trim() ? (
        <button
          type="button"
          onClick={() => onChange(EMPTY_TAG_FILTER)}
          aria-label={`式 ${filter.expression} を外す`}
          className="inline-flex items-center gap-1 rounded-full border border-blue-500/40 bg-blue-500/10 px-2.5 py-0.5 font-mono text-xs text-blue-300 hover:bg-blue-500/20"
        >
          {filter.expression}
          <CloseSvg className="size-3 shrink-0" />
        </button>
      ) : (
        filter.chips.map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() =>
              onChange({
                chips: toggleTagChip(filter.chips, chip),
                expression: '',
              })
            }
            aria-label={`タグ ${chip} を外す`}
            className="inline-flex items-center gap-1 rounded-full border border-blue-500/40 bg-blue-500/10 px-2.5 py-0.5 text-xs text-blue-300 hover:bg-blue-500/20"
          >
            {chip}
            <CloseSvg className="size-3 shrink-0" />
          </button>
        ))
      )}
      <button
        type="button"
        onClick={() => onChange(EMPTY_TAG_FILTER)}
        className="px-1.5 text-xs text-neutral-400 hover:text-neutral-200"
      >
        絞り込みを解除
      </button>
    </div>
  );
};
