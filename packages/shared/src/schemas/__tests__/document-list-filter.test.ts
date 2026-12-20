import { describe, expect, it } from 'vitest';
import { MAX_DOCUMENT_TITLE_QUERY_LENGTH } from '../../constants/document.ts';
import {
  documentListFilterInputSchema,
  documentListFilterSchema,
} from '../document-list-filter.ts';

describe('documentListFilterInputSchema', () => {
  it('MCP の入力に使う shape が、6 つの絞り込みの項目を持つ。', () => {
    expect(Object.keys(documentListFilterInputSchema.shape).sort()).toEqual([
      'descendants',
      'expiry',
      'folder',
      'mine',
      'q',
      'tag',
    ]);
  });
});

describe('documentListFilterSchema の有効期限 (expiry)', () => {
  it.each(['approaching', 'grace', 'never'])('%s を受け取る。', (value) => {
    expect(documentListFilterSchema.parse({ expiry: value }).expiry).toBe(
      value,
    );
  });

  it('空文字列は指定が無いものとして、キーを持たない。', () => {
    expect(documentListFilterSchema.parse({ expiry: '' })).not.toHaveProperty(
      'expiry',
    );
  });

  it('未知の値は検証に失敗する。', () => {
    expect(documentListFilterSchema.safeParse({ expiry: 'soon' }).success).toBe(
      false,
    );
  });
});

describe('documentListFilterSchema', () => {
  describe('題名の検索語 (q)', () => {
    it('前後の空白を除いて受け取る。', () => {
      expect(documentListFilterSchema.parse({ q: '  設計 メモ ' }).q).toBe(
        '設計 メモ',
      );
    });

    it('空文字列と空白だけの値は、指定が無いものとして、キーを持たない。', () => {
      expect(documentListFilterSchema.parse({ q: '' })).toStrictEqual({});
      expect(documentListFilterSchema.parse({ q: '   ' })).toStrictEqual({});
    });

    it('上限の文字数ちょうどは受け付け、超えると検証に失敗。', () => {
      expect(
        documentListFilterSchema.safeParse({
          q: 'a'.repeat(MAX_DOCUMENT_TITLE_QUERY_LENGTH),
        }).success,
      ).toBe(true);
      expect(
        documentListFilterSchema.safeParse({
          q: 'a'.repeat(MAX_DOCUMENT_TITLE_QUERY_LENGTH + 1),
        }).success,
      ).toBe(false);
    });

    it('前後の空白を除いた長さで、上限を数える。', () => {
      expect(
        documentListFilterSchema.safeParse({
          q: ` ${'a'.repeat(MAX_DOCUMENT_TITLE_QUERY_LENGTH)} `,
        }).success,
      ).toBe(true);
    });
  });

  it('何も指定しない場合は、絞り込みなしになる。', () => {
    expect(documentListFilterSchema.parse({})).toStrictEqual({});
  });

  it.each([
    ['1', true],
    ['true', true],
    ['TRUE', true],
    [true, true],
    ['0', false],
    ['false', false],
    [false, false],
  ])('mine に %j を指定すると %s になる。', (input, expected) => {
    expect(documentListFilterSchema.parse({ mine: input }).mine).toBe(expected);
  });

  it.each(['yes', '2', 'mine', 1])(
    'mine に %j を指定すると検証に失敗。',
    (input) => {
      expect(documentListFilterSchema.safeParse({ mine: input }).success).toBe(
        false,
      );
    },
  );

  it('mine とタグを AND で組み合わせて指定できる。', () => {
    expect(documentListFilterSchema.parse({ mine: '1', tag: 'ＡＩ' })).toEqual({
      mine: true,
      tag: { kind: 'tag', tag: 'ai' },
    });
  });

  it('タグの指定は、空白区切りの AND、縦棒の OR、括弧、除外の式として解釈する。', () => {
    expect(
      documentListFilterSchema.parse({ tag: '(設計 | 運用) mcp -古い' }),
    ).toEqual({
      tag: {
        kind: 'and',
        operands: [
          {
            kind: 'or',
            operands: [
              { kind: 'tag', tag: '設計' },
              { kind: 'tag', tag: '運用' },
            ],
          },
          { kind: 'tag', tag: 'mcp' },
          { kind: 'not', operand: { kind: 'tag', tag: '古い' } },
        ],
      },
    });
  });

  it('mine、タグ、フォルダを同時に指定できる。', () => {
    expect(
      documentListFilterSchema.parse({
        mine: 'true',
        tag: 'メモ',
        folder: 'Team-Notes',
      }),
    ).toEqual({
      mine: true,
      tag: { kind: 'tag', tag: 'メモ' },
      folder: 'team-notes',
    });
  });

  it('空文字列の項目は、指定なしとして扱う。', () => {
    expect(
      documentListFilterSchema.parse({ mine: '', tag: '', folder: '' }),
    ).toStrictEqual({});
  });

  it('予約語のフォルダ slug も、参照としても検証に成功。', () => {
    expect(documentListFilterSchema.parse({ folder: 'admin' }).folder).toBe(
      'admin',
    );
  });

  it.each([
    ['不正なタグ', { tag: 'a,b' }],
    ['括弧が閉じていないタグの式', { tag: '(a' }],
    ['縦棒の後が空のタグの式', { tag: 'a |' }],
    ['空白だけのタグの式', { tag: '   ' }],
    ['不正なフォルダ slug', { folder: 'a_b' }],
    ['短すぎるフォルダ slug', { folder: 'ab' }],
  ])('%s の検証に失敗。', (_name, query) => {
    expect(documentListFilterSchema.safeParse(query).success).toBe(false);
  });

  it.each([
    ['括弧', '(a', '括弧'],
    ['縦棒', 'a |', 'タグまたは括弧'],
    ['タグの文字', 'a b,c', '3 文字目'],
  ])(
    'タグの式の失敗の理由に、%s の問題と位置を示す。',
    (_name, tag, expected) => {
      const result = documentListFilterSchema.safeParse({ tag });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toContain(expected);
    },
  );

  it('未知の項目は無視する。ページ番号など、他の問い合わせの項目と同じ入れ物で渡せる。', () => {
    expect(
      documentListFilterSchema.parse({ page: '2', limit: '12', mine: '1' }),
    ).toStrictEqual({ mine: true });
  });
});

describe('文書一覧の絞り込みの子孫を含める指定', () => {
  it('文書一覧の絞り込みは、子孫を含める指定を受け付ける。', () => {
    expect(
      documentListFilterSchema.parse({ folder: 'team', descendants: '1' }),
    ).toEqual({ folder: 'team', descendants: true });
    expect(
      documentListFilterSchema.parse({ folder: 'team', descendants: 'false' }),
    ).toEqual({ folder: 'team', descendants: false });
  });

  it('子孫を含める指定が真偽値でない場合の検証に失敗。', () => {
    expect(
      documentListFilterSchema.safeParse({ folder: 'team', descendants: 'x' })
        .success,
    ).toBe(false);
  });
});
