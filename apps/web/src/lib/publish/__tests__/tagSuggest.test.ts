import { describe, expect, it } from 'vitest';
import {
  applyTagSuggestion,
  collectRemovableTags,
  findActiveTagRange,
  suggestTags,
} from '../tagSuggest';

describe('入力中のタグの範囲 (`findActiveTagRange`)', () => {
  const cases: {
    name: string;
    text: string;
    caret: number;
    expected: { start: number; end: number; query: string };
  }[] = [
    {
      name: '空の入力では、空の範囲を返す',
      text: '',
      caret: 0,
      expected: { start: 0, end: 0, query: '' },
    },
    {
      name: '1 語の末尾に、カーソルがある',
      text: '設計',
      caret: 2,
      expected: { start: 0, end: 2, query: '設計' },
    },
    {
      name: '2 語目の途中に、カーソルがある場合は、カーソルの前までを検索語にする',
      text: '設計 運用管理',
      caret: 5,
      expected: { start: 3, end: 7, query: '運用' },
    },
    {
      name: '区切りの直後は、空の検索語になる',
      text: '設計 ',
      caret: 3,
      expected: { start: 3, end: 3, query: '' },
    },
    {
      name: 'カンマの区切りを扱う',
      text: 'a,bc',
      caret: 4,
      expected: { start: 2, end: 4, query: 'bc' },
    },
    {
      name: '全角の空白と読点の区切りを扱う',
      text: 'あ、い\u3000う',
      caret: 5,
      expected: { start: 4, end: 5, query: 'う' },
    },
    {
      name: '語の先頭にカーソルがあるときは、前の語ではなく空の検索語を返す',
      text: 'abc def',
      caret: 4,
      expected: { start: 4, end: 7, query: '' },
    },
    {
      name: '連続する区切りの間では、空の範囲を返す',
      text: 'a,, b',
      caret: 2,
      expected: { start: 2, end: 2, query: '' },
    },
    {
      name: 'カーソルが範囲外でも、入力の長さに丸める',
      text: 'abc',
      caret: 99,
      expected: { start: 0, end: 3, query: 'abc' },
    },
  ];

  for (const { name, text, caret, expected } of cases) {
    it(name, () => {
      expect(findActiveTagRange(text, caret)).toEqual(expected);
    });
  }
});

describe('候補の絞り込み (`suggestTags`)', () => {
  const candidates = ['設計', '設計書', '運用', 'design', 'Design-doc', 'api'];

  it('検索語が空のときは、候補を返さない。', () => {
    expect(suggestTags(candidates, '')).toEqual([]);
    expect(suggestTags(candidates, '   ')).toEqual([]);
  });

  it('前方一致を先に、部分一致を後に並べる。', () => {
    expect(suggestTags(['my-api', 'api-gw', 'rapid'], 'api')).toEqual([
      'api-gw',
      'my-api',
      'rapid',
    ]);
  });

  it('同じ順位の中では、元の並び (件数の多い順) を保つ。', () => {
    expect(suggestTags(['b-x', 'a-x', 'c-x'], 'x')).toEqual([
      'b-x',
      'a-x',
      'c-x',
    ]);
  });

  it('大文字と小文字、全角と半角の違いを区別しない。', () => {
    expect(suggestTags(candidates, 'DES')).toEqual(['design', 'Design-doc']);
    expect(suggestTags(['api-gw'], 'ＡＰＩ')).toEqual(['api-gw']);
  });

  it('候補の側の大文字は、そのまま表示用に返す。', () => {
    expect(suggestTags(['Design-doc'], 'des')).toEqual(['Design-doc']);
  });

  it('検索語と完全に同じ候補だけが残るときは、提案しない。', () => {
    expect(suggestTags(candidates, '運用')).toEqual([]);
  });

  it('完全に同じ候補があっても、ほかに一致する候補があるときは残す。', () => {
    expect(suggestTags(candidates, '設計')).toEqual(['設計書']);
  });

  it('除外したタグは、提案しない。', () => {
    expect(suggestTags(candidates, '設', { exclude: ['設計書'] })).toEqual([
      '設計',
    ]);
  });

  it('件数の上限で打ち切る。', () => {
    const many = Array.from({ length: 20 }, (_, index) => `tag${index}`);
    expect(suggestTags(many, 'tag', { limit: 5 })).toHaveLength(5);
    expect(suggestTags(many, 'tag')).toHaveLength(8);
  });

  it('一致が無いときは、空の配列を返す。', () => {
    expect(suggestTags(candidates, 'zzz')).toEqual([]);
  });
});

describe('候補の確定 (`applyTagSuggestion`)', () => {
  it('入力中の語を、候補に置き換えて、空白を 1 つ足す。', () => {
    const text = '設計 運';
    const range = findActiveTagRange(text, text.length);
    expect(applyTagSuggestion(text, range, '運用')).toEqual({
      text: '設計 運用 ',
      caret: 6,
    });
  });

  it('語の途中で確定したときは、語の残りも置き換える。', () => {
    const text = '設計 運用管理 api';
    const range = findActiveTagRange(text, 5);
    expect(applyTagSuggestion(text, range, '運用')).toEqual({
      text: '設計 運用 api',
      caret: 5,
    });
  });

  it('後ろに区切りが続くときは、空白を足さない。', () => {
    const text = 'a, b';
    const range = findActiveTagRange(text, 1);
    expect(applyTagSuggestion(text, range, 'alpha')).toEqual({
      text: 'alpha, b',
      caret: 5,
    });
  });

  it('空の入力に確定する。', () => {
    expect(
      applyTagSuggestion('', { start: 0, end: 0, query: '' }, 'api'),
    ).toEqual({ text: 'api ', caret: 4 });
  });
});

describe('外すタグの候補 (`collectRemovableTags`)', () => {
  it('付いている文書の多い順に、重複を除いて並べる。', () => {
    expect(
      collectRemovableTags([
        { tags: ['b', 'a'] },
        { tags: ['c', 'a'] },
        { tags: ['a', 'b'] },
      ]),
    ).toEqual(['a', 'b', 'c']);
  });

  it('同数のときは、タグの順に並べる。', () => {
    expect(collectRemovableTags([{ tags: ['い', 'あ', 'う'] }])).toEqual([
      'あ',
      'い',
      'う',
    ]);
  });

  it('1 つの文書に同じタグが重なっていても、1 件として数える。', () => {
    expect(
      collectRemovableTags([
        { tags: ['x', 'x', 'x'] },
        { tags: ['y', 'z'] },
        { tags: ['y'] },
      ]),
    ).toEqual(['y', 'x', 'z']);
  });

  it('タグが分からない文書と、空の入力は、何も加えない。', () => {
    expect(collectRemovableTags([{}, { tags: [] }, { tags: ['a'] }])).toEqual([
      'a',
    ]);
    expect(collectRemovableTags([])).toEqual([]);
  });
});
