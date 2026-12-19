import { describe, expect, it } from 'vitest';
import {
  MAX_TAG_FILTER_DEPTH,
  MAX_TAG_FILTER_LENGTH,
  MAX_TAG_FILTER_TERMS,
} from '@patto-md/shared';
import {
  canAddTagChip,
  checkTagExpression,
  describeTagFilterError,
  EMPTY_TAG_FILTER,
  errorColumn,
  isTagFilterActive,
  parseTagFilterQuery,
  removeTagFromFilter,
  tagFilterToQuery,
  toggleTagChip,
} from '../tagFilter';

describe('タグの絞り込みの状態(src/lib/documents/tagFilter.ts)', () => {
  describe('tagFilterToQuery', () => {
    it('チップを、空白区切りの AND の式にする。', () => {
      expect(
        tagFilterToQuery({ chips: ['rust', '議事録'], expression: '' }),
      ).toBe('rust 議事録');
    });

    it('式があれば、式を優先する。前後の空白は除く。', () => {
      expect(
        tagFilterToQuery({
          chips: ['rust'],
          expression: '  (rust | wasm) -tokio ',
        }),
      ).toBe('(rust | wasm) -tokio');
    });

    it('何も無ければ、空の文字列にする。', () => {
      expect(tagFilterToQuery(EMPTY_TAG_FILTER)).toBe('');
      expect(tagFilterToQuery({ chips: [], expression: '   ' })).toBe('');
    });
  });

  describe('parseTagFilterQuery', () => {
    it('空、未指定、空白だけは、絞り込み無しにする。', () => {
      expect(parseTagFilterQuery(undefined)).toEqual(EMPTY_TAG_FILTER);
      expect(parseTagFilterQuery(null)).toEqual(EMPTY_TAG_FILTER);
      expect(parseTagFilterQuery('')).toEqual(EMPTY_TAG_FILTER);
      expect(parseTagFilterQuery('   ')).toEqual(EMPTY_TAG_FILTER);
    });

    it('正のタグだけの AND は、チップへ戻す。全角の空白も区切りにする。', () => {
      expect(parseTagFilterQuery('rust\u3000議事録')).toEqual({
        chips: ['rust', '議事録'],
        expression: '',
      });
    });

    it('同じタグの重複は、チップでは 1 つにする。', () => {
      expect(parseTagFilterQuery('rust 議事録 rust').chips).toEqual([
        'rust',
        '議事録',
      ]);
    });

    it('OR、除外、括弧を含む式は、チップへ戻さず、式のまま残す。', () => {
      expect(parseTagFilterQuery('(rust | wasm) -tokio')).toEqual({
        chips: [],
        expression: '(rust | wasm) -tokio',
      });
      expect(parseTagFilterQuery('-古い')).toEqual({
        chips: [],
        expression: '-古い',
      });
    });

    it('構文が正しくない式も、式のまま残す(共有されたリンクを失わないため)。', () => {
      expect(parseTagFilterQuery('(rust | wasm')).toEqual({
        chips: [],
        expression: '(rust | wasm',
      });
    });
  });

  describe('checkTagExpression', () => {
    it('空の式は、失敗として、空であることを示す。', () => {
      expect(checkTagExpression('  ')).toMatchObject({
        ok: false,
        empty: true,
      });
    });

    it('正しい式は、タグの一覧と数、チップへ戻せるかを返す。', () => {
      expect(checkTagExpression('rust 議事録')).toMatchObject({
        ok: true,
        tags: ['rust', '議事録'],
        tagCount: 2,
        chips: ['rust', '議事録'],
      });
      expect(checkTagExpression('(rust | wasm) -tokio')).toMatchObject({
        ok: true,
        tags: ['rust', 'wasm', 'tokio'],
        tagCount: 3,
        chips: null,
      });
    });

    it('同じタグの重複は、タグの数には数え、一覧では 1 つにする。', () => {
      expect(checkTagExpression('rust | rust')).toMatchObject({
        ok: true,
        tags: ['rust'],
        tagCount: 2,
      });
    });

    it('括弧が閉じていない式は、理由の文と位置を返す。', () => {
      expect(checkTagExpression('(rust | wasm')).toEqual({
        ok: false,
        empty: false,
        kind: 'unbalanced-parenthesis',
        message: describeTagFilterError('unbalanced-parenthesis'),
        position: 0,
      });
    });

    it('余分な閉じ括弧は、その位置を返す。', () => {
      expect(checkTagExpression('rust | wasm | )')).toMatchObject({
        ok: false,
        position: 14,
      });
    });

    it('タグの数が上限を超えた式は、理由を返す。', () => {
      const expression = Array.from(
        { length: MAX_TAG_FILTER_TERMS + 1 },
        (_, index) => `tag${index}`,
      ).join(' ');
      expect(checkTagExpression(expression)).toMatchObject({
        ok: false,
        kind: 'too-many-terms',
      });
    });
  });

  describe('describeTagFilterError', () => {
    const kinds = [
      'empty',
      'too-long',
      'too-many-terms',
      'too-deep',
      'unbalanced-parenthesis',
      'empty-group',
      'missing-operand',
      'unexpected-token',
      'invalid-tag',
    ] as const;

    it.each(kinds)('%s の理由は、句点で終わる文にする。', (kind) => {
      const message = describeTagFilterError(kind);
      expect(message.length).toBeGreaterThan(0);
      expect(message.endsWith('。')).toBe(true);
    });

    it('理由ごとに、異なる文にする。', () => {
      const messages = new Set(kinds.map(describeTagFilterError));
      expect(messages.size).toBe(kinds.length);
    });

    it('上限に関する理由は、上限の値を含める。', () => {
      expect(describeTagFilterError('too-long')).toContain(
        String(MAX_TAG_FILTER_LENGTH),
      );
      expect(describeTagFilterError('too-many-terms')).toContain(
        String(MAX_TAG_FILTER_TERMS),
      );
      expect(describeTagFilterError('too-deep')).toContain(
        String(MAX_TAG_FILTER_DEPTH),
      );
    });
  });

  describe('toggleTagChip と canAddTagChip', () => {
    it('未選択のタグは末尾へ足し、選択済みのタグは外す。', () => {
      expect(toggleTagChip(['rust'], '議事録')).toEqual(['rust', '議事録']);
      expect(toggleTagChip(['rust', '議事録'], 'rust')).toEqual(['議事録']);
    });

    it('式の上限の件数を超えるタグは、足さない。外す操作はできる。', () => {
      const full = Array.from(
        { length: MAX_TAG_FILTER_TERMS },
        (_, index) => `tag${index}`,
      );
      expect(canAddTagChip(full, 'extra')).toBe(false);
      expect(toggleTagChip(full, 'extra')).toEqual(full);
      expect(toggleTagChip(full, 'tag0')).toHaveLength(
        MAX_TAG_FILTER_TERMS - 1,
      );
      expect(canAddTagChip(full.slice(1), 'extra')).toBe(true);
    });

    it('式にしたときの長さの上限を超えるタグは、件数が少なくても足さない。', () => {
      const chips: string[] = [];
      let index = 0;
      while (canAddTagChip(chips, `${'a'.repeat(31)}${index % 10}`)) {
        chips.push(`${'a'.repeat(31)}${index % 10}`);
        index += 1;
      }
      // 長さの上限に先に達して、件数の上限より少ない件数で止まる。
      expect(chips.length).toBeLessThan(MAX_TAG_FILTER_TERMS);
      expect(chips.join(' ').length).toBeLessThanOrEqual(MAX_TAG_FILTER_LENGTH);
      expect(toggleTagChip(chips, 'b'.repeat(32))).toEqual(chips);
      // 足せたチップは、式にして検査しても、長さの上限で失敗しない。
      expect(checkTagExpression(chips.join(' ')).ok).toBe(true);
    });
  });

  describe('isTagFilterActive', () => {
    it('チップか式があれば、絞り込み中とする。', () => {
      expect(isTagFilterActive(EMPTY_TAG_FILTER)).toBe(false);
      expect(isTagFilterActive({ chips: ['a'], expression: '' })).toBe(true);
      expect(isTagFilterActive({ chips: [], expression: '-a' })).toBe(true);
      expect(isTagFilterActive({ chips: [], expression: '  ' })).toBe(false);
    });
  });

  describe('errorColumn', () => {
    it('半角の文字は 1 桁、全角の文字は 2 桁として、位置までの桁数を数える。', () => {
      expect(errorColumn('abc)', 3)).toBe(3);
      expect(errorColumn('議事録 )', 4)).toBe(7);
    });

    it('絵文字と補助面の漢字も 2 桁として数える。', () => {
      // 補助面の文字は UTF-16 で 2 単位のため、直後に全角の文字を置いて、位置と桁数が食い違う入力にする。
      expect(errorColumn('😀議 )', 4)).toBe(5);
      expect(errorColumn('𠮷議 )', 4)).toBe(5);
      expect(errorColumn('✅ )', 2)).toBe(3);
    });

    it('位置が式の長さを超える場合は、式の全体の桁数にする。', () => {
      expect(errorColumn('ab', 10)).toBe(2);
    });
  });

  describe('removeTagFromFilter', () => {
    it('チップの絞り込みから、削除したタグのチップだけを外す。', () => {
      expect(
        removeTagFromFilter({ chips: ['rust', 'go'], expression: '' }, 'rust'),
      ).toEqual({ chips: ['go'], expression: '' });
    });

    it('最後のチップを外したら、絞り込みは空になる。', () => {
      expect(
        isTagFilterActive(
          removeTagFromFilter({ chips: ['rust'], expression: '' }, 'rust'),
        ),
      ).toBe(false);
    });

    it('チップに無いタグなら、同じ状態を返す。', () => {
      const state = { chips: ['go'], expression: '' };
      expect(removeTagFromFilter(state, 'rust')).toBe(state);
    });

    it('式の項に、削除したタグがあれば、絞り込みを解除する。', () => {
      expect(
        removeTagFromFilter(
          { chips: [], expression: '(rust | go) -draft' },
          'rust',
        ),
      ).toEqual(EMPTY_TAG_FILTER);
      expect(
        removeTagFromFilter({ chips: [], expression: 'go -draft' }, 'draft'),
      ).toEqual(EMPTY_TAG_FILTER);
    });

    it('式に、削除したタグを含む別のタグがあるだけなら、そのままにする。', () => {
      const state = { chips: [], expression: 'rust-lang | go' };
      expect(removeTagFromFilter(state, 'rust')).toBe(state);
    });
  });
});
