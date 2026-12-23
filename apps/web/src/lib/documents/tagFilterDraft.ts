import {
  checkTagExpression,
  toggleTagChip,
  type TagFilterState,
} from './tagFilter';

/** 絞り込みを指定するタブ。 */
export type TagFilterTab = 'select' | 'expression';

/** タグの絞り込みの、適用する前の入力中の状態。 */
export interface TagFilterDraft {
  /** 開いているタブ。 */
  tab: TagFilterTab;
  /** 選んだタグ。 */
  chips: string[];
  /** 式の入力値。 */
  expression: string;
  /** 式が、選んだチップから自動で作ったもの (または空) で、利用者が手で書いたものではないか。 */
  isExpressionDerived: boolean;
}

/** 入力中の状態への操作。 */
export type TagFilterDraftEvent =
  | { type: 'tabSelected'; tab: TagFilterTab }
  | { type: 'chipToggled'; tag: string }
  | { type: 'expressionChanged'; value: string }
  | { type: 'tagRemoved'; tag: string };

/**
 * 開いた時点の絞り込みから、入力中の状態を作る。
 *
 * @param initial - 適用済みの絞り込み。
 * @returns 入力中の状態。式がある場合は、式のタブを開く。
 */
export function createTagFilterDraft(initial: TagFilterState): TagFilterDraft {
  const hasExpression = initial.expression.trim() !== '';
  return {
    tab: hasExpression ? 'expression' : 'select',
    chips: initial.chips,
    expression: initial.expression,
    isExpressionDerived: !hasExpression,
  };
}

/**
 * タブを切り替える。
 *
 * 式のタブへ移るとき、式がチップから自動で作ったもの (または空) なら、いまのチップで作り直す。
 * 利用者が手で書いた式は、そのまま残す。
 * 選ぶタブへ戻るとき、チップに戻せる式なら、チップへ引き継ぐ。
 *
 * @param draft - 今の状態。
 * @param tab - 切り替える先のタブ。
 * @returns 切り替えた後の状態。
 */
function selectTab(draft: TagFilterDraft, tab: TagFilterTab): TagFilterDraft {
  if (tab === draft.tab) return draft;
  if (tab === 'expression') {
    return draft.isExpressionDerived
      ? { ...draft, tab, expression: draft.chips.join(' ') }
      : { ...draft, tab };
  }
  const check = checkTagExpression(draft.expression);
  return check.ok && check.chips
    ? { ...draft, tab, chips: check.chips, isExpressionDerived: true }
    : { ...draft, tab };
}

/**
 * 入力中の状態を、操作に応じて更新する。
 *
 * @param draft - 今の状態。
 * @param event - 操作。
 * @returns 更新後の状態。
 */
export function tagFilterDraftReducer(
  draft: TagFilterDraft,
  event: TagFilterDraftEvent,
): TagFilterDraft {
  switch (event.type) {
    case 'tabSelected':
      return selectTab(draft, event.tab);
    case 'chipToggled':
      return { ...draft, chips: toggleTagChip(draft.chips, event.tag) };
    case 'expressionChanged':
      // 空にしたときは、チップからの自動の作り直しへ戻す。
      return {
        ...draft,
        expression: event.value,
        isExpressionDerived: event.value.trim() === '',
      };
    case 'tagRemoved':
      return {
        ...draft,
        chips: draft.chips.filter((chip) => chip !== event.tag),
      };
  }
}
