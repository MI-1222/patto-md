import { describe, expect, it } from 'vitest';
import { MAX_TAG_FILTER_TERMS } from '@patto-md/shared';
import {
  createTagFilterDraft,
  tagFilterDraftReducer,
  type TagFilterDraft,
  type TagFilterDraftEvent,
} from '../tagFilterDraft';

/** 指定の値で上書きした、入力中の状態を作る。 */
function draft(overrides: Partial<TagFilterDraft> = {}): TagFilterDraft {
  return {
    tab: 'select',
    chips: [],
    expression: '',
    isExpressionDerived: true,
    ...overrides,
  };
}

/** 状態に操作を適用する。 */
const apply = (state: TagFilterDraft, event: TagFilterDraftEvent) =>
  tagFilterDraftReducer(state, event);

describe('開いた時点の状態(`createTagFilterDraft`)', () => {
  it('式が無ければ、選ぶタブから始め、式は自動で作る対象にする。', () => {
    expect(createTagFilterDraft({ chips: ['go'], expression: '' })).toEqual(
      draft({ chips: ['go'] }),
    );
  });

  it('式があれば、式のタブから始め、手で書いた式として扱う。', () => {
    expect(
      createTagFilterDraft({ chips: [], expression: 'go | rust' }),
    ).toEqual(
      draft({
        tab: 'expression',
        expression: 'go | rust',
        isExpressionDerived: false,
      }),
    );
  });

  it('空白だけの式は、式が無いものとして扱う。', () => {
    expect(createTagFilterDraft({ chips: [], expression: '  ' })).toEqual(
      draft({ expression: '  ' }),
    );
  });
});

describe('タブの切り替え(`tabSelected`)', () => {
  it('同じタブを選んでも、状態を変えない。', () => {
    const state = draft({ chips: ['go'] });

    expect(apply(state, { type: 'tabSelected', tab: 'select' })).toBe(state);
  });

  it('式が自動で作る対象なら、式のタブへ移るときにチップから作り直す。', () => {
    expect(
      apply(draft({ chips: ['go', 'rust'], expression: 'old' }), {
        type: 'tabSelected',
        tab: 'expression',
      }),
    ).toEqual(
      draft({
        tab: 'expression',
        chips: ['go', 'rust'],
        expression: 'go rust',
      }),
    );
  });

  it('手で書いた式は、式のタブへ移っても作り直さない。', () => {
    const state = draft({
      chips: ['go'],
      expression: 'a | b',
      isExpressionDerived: false,
    });

    expect(apply(state, { type: 'tabSelected', tab: 'expression' })).toEqual({
      ...state,
      tab: 'expression',
    });
  });

  it('チップに戻せる式は、選ぶタブへ戻るときにチップへ引き継ぐ。', () => {
    expect(
      apply(
        draft({
          tab: 'expression',
          chips: ['old'],
          expression: 'go rust',
          isExpressionDerived: false,
        }),
        { type: 'tabSelected', tab: 'select' },
      ),
    ).toEqual(draft({ chips: ['go', 'rust'], expression: 'go rust' }));
  });

  it.each([
    ['OR を含む式', 'go | rust', false],
    ['誤りのある式', 'go (', false],
    ['空の式', '', true],
  ])(
    '%s は、選ぶタブへ戻ってもチップを変えない。',
    (_label, expression, isExpressionDerived) => {
      const state = draft({
        tab: 'expression',
        chips: ['old'],
        expression,
        isExpressionDerived,
      });

      expect(apply(state, { type: 'tabSelected', tab: 'select' })).toEqual({
        ...state,
        tab: 'select',
      });
    },
  );
});

describe('チップの操作(`chipToggled`、`tagRemoved`)', () => {
  it('選んでいないタグは足し、選んでいるタグは外す。', () => {
    const added = apply(draft({ chips: ['go'] }), {
      type: 'chipToggled',
      tag: 'rust',
    });

    expect(added.chips).toEqual(['go', 'rust']);
    expect(apply(added, { type: 'chipToggled', tag: 'go' }).chips).toEqual([
      'rust',
    ]);
  });

  it('上限の件数まで選んでいるときは、足さない。', () => {
    const chips = Array.from(
      { length: MAX_TAG_FILTER_TERMS },
      (_, index) => `t${index}`,
    );

    expect(
      apply(draft({ chips }), { type: 'chipToggled', tag: 'extra' }).chips,
    ).toEqual(chips);
  });

  it('削除したタグは選択から外し、ほかの入力は保つ。', () => {
    const state = draft({
      chips: ['go', 'rust'],
      expression: 'go | x',
      isExpressionDerived: false,
    });

    expect(apply(state, { type: 'tagRemoved', tag: 'go' })).toEqual({
      ...state,
      chips: ['rust'],
    });
  });
});

describe('式の入力(`expressionChanged`)', () => {
  it('自動で作る対象の式を手で書き換えたら、対象から外す。', () => {
    expect(
      apply(draft({ tab: 'expression', expression: 'go' }), {
        type: 'expressionChanged',
        value: 'go -draft',
      }),
    ).toEqual(
      draft({
        tab: 'expression',
        expression: 'go -draft',
        isExpressionDerived: false,
      }),
    );
  });

  it.each([
    ['go', false],
    ['', true],
    ['   ', true],
  ])(
    '入力が「%s」なら、自動で作る対象かを更新する。',
    (value, isExpressionDerived) => {
      expect(
        apply(draft({ tab: 'expression', isExpressionDerived: false }), {
          type: 'expressionChanged',
          value,
        }),
      ).toEqual(
        draft({ tab: 'expression', expression: value, isExpressionDerived }),
      );
    },
  );
});
