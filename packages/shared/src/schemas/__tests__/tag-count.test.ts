import { describe, expect, it } from 'vitest';
import {
  MAX_TAG_COUNT_LIMIT,
  MAX_TAG_LENGTH,
  TAG_COUNT_DEFAULT_LIMIT,
} from '../../constants/tag.ts';
import { tagCountQuerySchema, tagCountResponseSchema } from '../tag-count.ts';

describe('tagCountQuerySchema', () => {
  it('何も指定しなければ、件数の上限は既定値になり、範囲と前方一致は指定なしになる。', () => {
    expect(tagCountQuerySchema.parse({})).toStrictEqual({
      limit: TAG_COUNT_DEFAULT_LIMIT,
    });
  });

  it('mine とフォルダは、文書一覧の絞り込みと同じ形で受け付ける。', () => {
    expect(
      tagCountQuerySchema.parse({ mine: '1', folder: 'My-Folder' }),
    ).toStrictEqual({
      mine: true,
      folder: 'my-folder',
      limit: TAG_COUNT_DEFAULT_LIMIT,
    });
  });

  it('q は、タグと同じ表記に正規化する。空文字列は指定なしと同じ。', () => {
    expect(tagCountQuerySchema.parse({ q: ' ＡＩ ' }).q).toBe('ai');
    expect('q' in tagCountQuerySchema.parse({ q: '' })).toBe(false);
    expect('q' in tagCountQuerySchema.parse({ q: '  ' })).toBe(false);
    expect('q' in tagCountQuerySchema.parse({ q: ' '.repeat(100) })).toBe(
      false,
    );
  });

  it('q が長すぎるときの文言は、日本語である。', () => {
    for (const q of ['a'.repeat(MAX_TAG_LENGTH + 1), 'a'.repeat(1000)]) {
      const result = tagCountQuerySchema.safeParse({ q });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toBe(
        `タグの先頭の文字列は ${MAX_TAG_LENGTH} 文字までです。`,
      );
    }
  });

  it('q は、タグの最大文字数を超えると検証に失敗。', () => {
    expect(
      tagCountQuerySchema.safeParse({ q: 'a'.repeat(MAX_TAG_LENGTH + 1) })
        .success,
    ).toBe(false);
    expect(
      tagCountQuerySchema.safeParse({ q: 'a'.repeat(MAX_TAG_LENGTH) }).success,
    ).toBe(true);
  });

  it.each([
    ['1', 1],
    ['25', 25],
    [String(MAX_TAG_COUNT_LIMIT), MAX_TAG_COUNT_LIMIT],
    [7, 7],
  ])('limit に %j を指定すると %s になる。', (input, expected) => {
    expect(tagCountQuerySchema.parse({ limit: input }).limit).toBe(expected);
  });

  it.each(['0', '-1', String(MAX_TAG_COUNT_LIMIT + 1), '1.5', 'abc', 0])(
    'limit に %j を指定すると検証に失敗。',
    (input) => {
      expect(tagCountQuerySchema.safeParse({ limit: input }).success).toBe(
        false,
      );
    },
  );

  it('limit が空文字列なら、既定値になる。', () => {
    expect(tagCountQuerySchema.parse({ limit: '' }).limit).toBe(
      TAG_COUNT_DEFAULT_LIMIT,
    );
  });
});

describe('tagCountResponseSchema', () => {
  it('タグと件数の一覧と、件数の範囲の種類を受け付ける。', () => {
    expect(
      tagCountResponseSchema.safeParse({
        items: [{ tag: 'ai', count: 3 }],
        basis: 'recent',
      }).success,
    ).toBe(true);
  });

  it.each([
    [{ items: [{ tag: 'ai', count: -1 }], basis: 'all' }],
    [{ items: [{ tag: 'ai', count: 1.5 }], basis: 'all' }],
    [{ items: [], basis: 'other' }],
    [{ items: [] }],
  ])('不正な応答 %j は検証に失敗。', (input) => {
    expect(tagCountResponseSchema.safeParse(input).success).toBe(false);
  });
});

describe('タグの件数の入力の子孫を含める指定', () => {
  it('タグの件数の入力は、子孫を含める指定を受け付ける。', () => {
    const query = tagCountQuerySchema.parse({
      folder: 'team',
      descendants: 'true',
    });
    expect(query.descendants).toBe(true);
  });
});
