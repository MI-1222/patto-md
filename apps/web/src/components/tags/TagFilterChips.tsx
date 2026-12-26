import { useRef, type FC, type RefObject } from 'react';
import {
  EMPTY_TAG_FILTER,
  isTagFilterActive,
  toggleTagChip,
  type TagFilterState,
} from '../../lib/documents/tagFilter';
import { useFocusRequest } from '../../lib/ui/useFocusRequest';
import { CloseSvg } from '../svg';
import { TOUCH_TARGET_CLASS } from '../ui/classes';

/** 選んだタグの行の `props` 定義。 */
export interface TagFilterChipsProps {
  /** 現在の絞り込みの状態。 */
  filter: TagFilterState;
  /** チップを外す、または絞り込みを解除したときに、新しい状態を渡す。 */
  onChange: (next: TagFilterState) => void;
  /**
   * 絞り込みのモーダルを開くボタン。外した後に続きのチップが無ければ、ここへフォーカスを移す。
   * 省くと、続きのチップが無いときは移さない。
   */
  openerRef?: RefObject<HTMLElement | null>;
}

/** チップのクラス。 */
const CHIP_CLASS = `inline-flex items-center gap-1 rounded-control border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-xs text-accent hover:bg-accent/20 ${TOUCH_TARGET_CLASS}`;

/**
 * 選んだタグを、外せるチップの行で出す。
 *
 * 式で絞り込んでいるときは、式全体を 1 つのチップにする。絞り込んでいなければ何も描画しない。
 */
export const TagFilterChips: FC<TagFilterChipsProps> = ({
  filter,
  onChange,
  openerRef,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const requestFocus = useFocusRequest();

  if (!isTagFilterActive(filter)) return null;

  /** 絞り込みをすべて解除する。 */
  const clear = () => {
    onChange(EMPTY_TAG_FILTER);
    requestFocus(() => openerRef?.current);
  };

  /**
   * チップを 1 つ外す。
   *
   * @param chip - 外すタグ。
   * @param index - 外すチップの位置。外した後は、次のチップがこの位置に来る。
   */
  const removeChip = (chip: string, index: number) => {
    onChange({ chips: toggleTagChip(filter.chips, chip), expression: '' });
    requestFocus(
      () =>
        rootRef.current?.querySelectorAll<HTMLElement>('[data-tag-chip]')[
          index
        ] ?? openerRef?.current,
    );
  };

  return (
    <div ref={rootRef} className="flex flex-wrap items-center gap-1.5">
      {filter.expression.trim() ? (
        <button
          type="button"
          onClick={clear}
          aria-label={`式 ${filter.expression} を外す`}
          className={`font-mono ${CHIP_CLASS}`}
        >
          {filter.expression}
          <CloseSvg className="size-3 shrink-0" />
        </button>
      ) : (
        filter.chips.map((chip, index) => (
          <button
            key={chip}
            type="button"
            data-tag-chip
            onClick={() => removeChip(chip, index)}
            aria-label={`タグ ${chip} を外す`}
            className={CHIP_CLASS}
          >
            {chip}
            <CloseSvg className="size-3 shrink-0" />
          </button>
        ))
      )}
      <button
        type="button"
        onClick={clear}
        className={`inline-flex items-center px-1.5 text-xs text-fg-muted hover:text-fg ${TOUCH_TARGET_CLASS}`}
      >
        絞り込みを解除
      </button>
    </div>
  );
};
