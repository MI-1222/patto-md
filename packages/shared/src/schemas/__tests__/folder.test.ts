import { describe, expect, it } from 'vitest';
import {
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
} from '../../constants/auth.ts';
import { MAX_DOCUMENT_TITLE_QUERY_LENGTH } from '../../constants/document.ts';
import { MAX_FOLDER_TITLE_LENGTH } from '../../constants/folder.ts';
import {
  MAX_TAGS_PER_DOCUMENT,
  MAX_TAGS_PER_FOLDER,
  MAX_TAG_COUNT_LIMIT,
  MAX_TAG_LENGTH,
  TAG_COUNT_DEFAULT_LIMIT,
} from '../../constants/tag.ts';
import {
  documentListFilterInputSchema,
  documentListFilterSchema,
  folderAliasCreateRequestSchema,
  folderCreateRequestSchema,
  folderChildSchema,
  folderCreateResponseSchema,
  folderDetailResponseSchema,
  folderListResponseSchema,
  folderMoveRequestSchema,
  folderTagRemoveRequestSchema,
  folderTagRemoveResponseSchema,
  folderResponseSchema,
  folderResolveResponseSchema,
  folderSlugReferenceSchema,
  folderSlugSchema,
  folderSubmissionSettingsSchema,
  folderUpdateRequestSchema,
  tagCountQuerySchema,
  tagCountResponseSchema,
} from '../folder.ts';
import { documentTagsSchema, tagSchema } from '../tag.ts';

/** 検証に成功した場合の値を返す。失敗した場合はテストを失敗させる。 */
function parsed<T>(result: {
  success: boolean;
  data?: T;
  error?: { issues: unknown[] };
}): T {
  expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
  return result.data as T;
}

describe('folderSlugSchema', () => {
  it('大文字と前後の空白を正規化しても検証に成功。', () => {
    expect(folderSlugSchema.parse('  Team-Notes ')).toBe('team-notes');
  });

  it.each(['ab', 'a_b', '-abc', 'admin', 'Settings', '', 'あいう'])(
    '%j の検証に失敗。',
    (input) => {
      expect(folderSlugSchema.safeParse(input).success).toBe(false);
    },
  );

  it.each([
    ['ab', '3'],
    ['a_b', '小文字'],
    ['admin', '予約'],
  ])('%j の拒否の文言に理由を含める。', (input, keyword) => {
    const result = folderSlugSchema.safeParse(input);
    expect(result.error?.issues[0]?.message).toContain(keyword);
  });

  it('文字列以外の検証に失敗。', () => {
    expect(folderSlugSchema.safeParse(123).success).toBe(false);
    expect(folderSlugSchema.safeParse(null).success).toBe(false);
  });
});

describe('folderSlugReferenceSchema', () => {
  it('予約語も、既存の参照としても検証に成功。', () => {
    expect(folderSlugReferenceSchema.parse('Admin')).toBe('admin');
  });

  it.each(['ab', 'a_b', ''])('%j の検証に失敗。', (input) => {
    expect(folderSlugReferenceSchema.safeParse(input).success).toBe(false);
  });
});

describe('tagSchema と documentTagsSchema', () => {
  it('タグを正規化しても検証に成功。', () => {
    expect(tagSchema.parse(' ＡＩ ')).toBe('ai');
  });

  it.each(['', 'a b', 'a,b', 'x'.repeat(33)])(
    'タグ %j の検証に失敗。',
    (tag) => {
      expect(tagSchema.safeParse(tag).success).toBe(false);
    },
  );

  it('タグの配列から、正規化後に重複するタグを除く。順序は最初の出現を保つ。', () => {
    expect(documentTagsSchema.parse(['b', 'AI', 'ai', 'ＡＩ', 'a'])).toEqual([
      'b',
      'ai',
      'a',
    ]);
  });

  it('重複を除く前の件数が、上限の 3 倍を超える配列の検証に失敗。', () => {
    const tags = Array.from(
      { length: MAX_TAGS_PER_DOCUMENT * 3 + 1 },
      () => 'same',
    );
    expect(documentTagsSchema.safeParse(tags).success).toBe(false);
  });

  it('空の配列の検証に成功。', () => {
    expect(documentTagsSchema.parse([])).toEqual([]);
  });

  it('上限ちょうどの件数を受け付け、超える件数の検証に失敗。', () => {
    const tags = Array.from(
      { length: MAX_TAGS_PER_DOCUMENT },
      (_, i) => `t${i}`,
    );
    expect(documentTagsSchema.safeParse(tags).success).toBe(true);
    expect(documentTagsSchema.safeParse([...tags, 'extra']).success).toBe(
      false,
    );
  });

  it('重複を除いた件数で上限を判定する。', () => {
    const tags = Array.from(
      { length: MAX_TAGS_PER_DOCUMENT },
      (_, i) => `t${i}`,
    );
    expect(documentTagsSchema.safeParse([...tags, 'T0', 'T1']).success).toBe(
      true,
    );
  });

  it('1 つでも不正なタグを含む配列の検証に失敗。', () => {
    expect(documentTagsSchema.safeParse(['ok', 'a b']).success).toBe(false);
  });
});

describe('folderCreateRequestSchema', () => {
  it('名前だけの要求を受け付ける。公開、投稿の受付なしが既定になり、slug は無い。', () => {
    const data = parsed(folderCreateRequestSchema.safeParse({ title: '資料' }));
    expect(data).toEqual({
      title: '資料',
      visibility: 'public',
      acceptSubmissions: false,
    });
  });

  it('カスタム slug を正規化しても検証に成功。', () => {
    const data = parsed(
      folderCreateRequestSchema.safeParse({ title: '資料', slug: 'My-Docs' }),
    );
    expect(data.slug).toBe('my-docs');
  });

  it('名前の前後の空白を除く。', () => {
    const data = parsed(
      folderCreateRequestSchema.safeParse({ title: '  資料  ' }),
    );
    expect(data.title).toBe('資料');
  });

  it.each([
    ['空の名前', { title: '' }],
    ['空白だけの名前', { title: '   ' }],
    ['長すぎる名前', { title: 'あ'.repeat(MAX_FOLDER_TITLE_LENGTH + 1) }],
    ['予約語の slug', { title: '資料', slug: 'admin' }],
    ['範囲外の公開範囲', { title: '資料', visibility: 'private' }],
    ['真偽値でない投稿の受付', { title: '資料', acceptSubmissions: 'yes' }],
    ['長すぎる説明', { title: '資料', description: 'あ'.repeat(501) }],
  ])('%s の検証に失敗。', (_name, body) => {
    expect(folderCreateRequestSchema.safeParse(body).success).toBe(false);
  });

  it('名前の最大の長さの検証に成功。', () => {
    const title = 'あ'.repeat(MAX_FOLDER_TITLE_LENGTH);
    expect(folderCreateRequestSchema.safeParse({ title }).success).toBe(true);
  });

  it('保護の公開範囲にはパスコードが要る。', () => {
    expect(
      folderCreateRequestSchema.safeParse({
        title: '資料',
        visibility: 'protected',
      }).success,
    ).toBe(false);
    expect(
      folderCreateRequestSchema.safeParse({
        title: '資料',
        visibility: 'protected',
        passcode: 'a'.repeat(MIN_PASSCODE_LENGTH),
      }).success,
    ).toBe(true);
  });

  it.each([
    ['短すぎる', 'a'.repeat(MIN_PASSCODE_LENGTH - 1)],
    ['長すぎる', 'a'.repeat(MAX_PASSCODE_LENGTH + 1)],
    ['空白だけ', '    '],
  ])('保護のパスコードが%sと検証に失敗。', (_name, passcode) => {
    expect(
      folderCreateRequestSchema.safeParse({
        title: '資料',
        visibility: 'protected',
        passcode,
      }).success,
    ).toBe(false);
  });

  it('パスコードの前後の空白を除いて受け付ける。', () => {
    const data = parsed(
      folderCreateRequestSchema.safeParse({
        title: '資料',
        visibility: 'protected',
        passcode: '  abcd1234  ',
      }),
    );
    expect(data.passcode).toBe('abcd1234');
  });

  it.each(['public', 'unlisted'])(
    '%s の公開範囲に、空のパスコードを付けた要求は、未指定としても検証に成功。',
    (visibility) => {
      const data = parsed(
        folderCreateRequestSchema.safeParse({
          title: '資料',
          visibility,
          passcode: '',
        }),
      );
      expect(data.passcode).toBeUndefined();
    },
  );

  it.each(['public', 'unlisted'])(
    '%s の公開範囲にパスコードを付けた要求の検証に失敗。',
    (visibility) => {
      expect(
        folderCreateRequestSchema.safeParse({
          title: '資料',
          visibility,
          passcode: 'abcd',
        }).success,
      ).toBe(false);
    },
  );
});

describe('folderUpdateRequestSchema', () => {
  it.each([
    ['名前', { title: '新しい名前' }],
    ['説明の消去', { description: null }],
    ['slug', { slug: 'new-slug' }],
    ['投稿の受付', { acceptSubmissions: true }],
    ['投稿の受付の停止', { acceptSubmissions: false }],
    ['公開範囲 (保護以外)', { visibility: 'unlisted' }],
    ['公開範囲とパスコード', { visibility: 'protected', passcode: 'abcd1234' }],
    ['保護に変えず、パスコードだけ', { passcode: 'abcd1234' }],
    ['タグの上限', { tagLimit: 50 }],
    ['タグの上限 0 件', { tagLimit: 0 }],
    ['タグの上限の既定値', { tagLimit: MAX_TAGS_PER_FOLDER }],
    ['タグの上限の解除', { tagLimit: null }],
  ])('%s だけの更新の検証に成功。', (_name, body) => {
    expect(folderUpdateRequestSchema.safeParse(body).success).toBe(true);
  });

  it('何も指定しない更新の検証に失敗。', () => {
    expect(folderUpdateRequestSchema.safeParse({}).success).toBe(false);
  });

  it('未知の項目だけの更新の検証に失敗。', () => {
    expect(folderUpdateRequestSchema.safeParse({ foo: 1 }).success).toBe(false);
  });

  it.each([
    ['予約語の slug', { slug: 'admin' }],
    ['空の名前', { title: '' }],
    ['短いパスコード', { passcode: 'abc' }],
    ['公開にしながらパスコード', { visibility: 'public', passcode: 'abcd' }],
    ['範囲外の公開範囲', { visibility: 'x' }],
    ['既定を超えるタグの上限', { tagLimit: MAX_TAGS_PER_FOLDER + 1 }],
    ['負のタグの上限', { tagLimit: -1 }],
    ['小数のタグの上限', { tagLimit: 1.5 }],
  ])('%s の検証に失敗。', (_name, body) => {
    expect(folderUpdateRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('folderUpdateRequestSchema の値の正規化と境界', () => {
  it('slug の正規化、名前の trim、パスコードの trim を行う。', () => {
    const data = parsed(
      folderUpdateRequestSchema.safeParse({
        title: '  新しい名前  ',
        slug: ' New-Slug ',
        visibility: 'protected',
        passcode: '  abcd1234  ',
      }),
    );
    expect(data).toEqual({
      title: '新しい名前',
      slug: 'new-slug',
      visibility: 'protected',
      passcode: 'abcd1234',
    });
  });

  it('名前の最大の長さを受け付け、超える長さの検証に失敗。', () => {
    expect(
      folderUpdateRequestSchema.safeParse({
        title: 'あ'.repeat(MAX_FOLDER_TITLE_LENGTH),
      }).success,
    ).toBe(true);
    expect(
      folderUpdateRequestSchema.safeParse({
        title: 'あ'.repeat(MAX_FOLDER_TITLE_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it('説明の最大の長さ (500 文字) を受け付け、超える長さの検証に失敗。', () => {
    expect(
      folderUpdateRequestSchema.safeParse({ description: 'あ'.repeat(500) })
        .success,
    ).toBe(true);
    expect(
      folderUpdateRequestSchema.safeParse({ description: 'あ'.repeat(501) })
        .success,
    ).toBe(false);
  });

  it('パスコードの最大の長さを受け付け、超える長さの検証に失敗。', () => {
    expect(
      folderUpdateRequestSchema.safeParse({
        passcode: 'a'.repeat(MAX_PASSCODE_LENGTH),
      }).success,
    ).toBe(true);
    expect(
      folderUpdateRequestSchema.safeParse({
        passcode: 'a'.repeat(MAX_PASSCODE_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it('空のパスコードは未指定として扱う。', () => {
    // 空のパスコードだけの更新は、更新する項目が無いため拒否する。
    expect(folderUpdateRequestSchema.safeParse({ passcode: '' }).success).toBe(
      false,
    );
    expect(
      folderUpdateRequestSchema.parse({ title: '資料', passcode: '  ' })
        .passcode,
    ).toBeUndefined();
  });
});

describe('folderSubmissionSettingsSchema', () => {
  it.each([true, false])('投稿の受付 %s の検証に成功。', (value) => {
    expect(
      folderSubmissionSettingsSchema.parse({ acceptSubmissions: value }),
    ).toEqual({ acceptSubmissions: value });
  });

  it.each([{}, { acceptSubmissions: 1 }, { acceptSubmissions: 'true' }])(
    '%j の検証に失敗。',
    (body) => {
      expect(folderSubmissionSettingsSchema.safeParse(body).success).toBe(
        false,
      );
    },
  );
});

describe('folderAliasCreateRequestSchema', () => {
  it('別名を正規化しても検証に成功。', () => {
    expect(folderAliasCreateRequestSchema.parse({ alias: 'Old-Name' })).toEqual(
      { alias: 'old-name' },
    );
  });

  it.each([{ alias: 'admin' }, { alias: 'ab' }, {}])(
    '%j の検証に失敗。',
    (body) => {
      expect(folderAliasCreateRequestSchema.safeParse(body).success).toBe(
        false,
      );
    },
  );
});

describe('応答のスキーマ', () => {
  const folder = {
    id: 'folder-1',
    slug: 'team-notes',
    title: '資料',
    description: null,
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    isProtected: false,
    acceptSubmissions: false,
    tagLimit: null,
    ownerUserId: null,
    ownerProvider: null,
    aliases: [],
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
  };

  it.each([
    ['作成日時', { createdAt: '2026-12-14 00:00:00' }],
    ['最終更新日時', { updatedAt: 'yesterday' }],
    ['公開範囲', { visibility: 'private' }],
    ['所有者のプロバイダ', { ownerProvider: 'gitlab' }],
    ['実効の公開範囲', { effectiveVisibility: 'private' }],
    ['深さ', { depth: -1 }],
    ['親の ID', { parentId: 1 }],
  ])('詳細の応答の不正な%sの検証に失敗。', (_name, override) => {
    expect(
      folderResponseSchema.safeParse({ ...folder, ...override }).success,
    ).toBe(false);
    expect(folderResponseSchema.safeParse(folder).success).toBe(true);
  });

  it('作成の応答に、管理用トークンが要る。', () => {
    const editToken = `pt_edt_${'a'.repeat(43)}`;
    expect(
      folderCreateResponseSchema.safeParse({
        ...folder,
        url: '/f/team-notes',
        editToken,
      }).success,
    ).toBe(true);
    expect(
      folderCreateResponseSchema.safeParse({ ...folder, url: '/f/team-notes' })
        .success,
    ).toBe(false);
    expect(
      folderCreateResponseSchema.safeParse({
        ...folder,
        url: '/f/team-notes',
        editToken: 'invalid',
      }).success,
    ).toBe(false);
  });

  it('一覧の応答の形を検証する。', () => {
    expect(
      folderListResponseSchema.safeParse({
        items: [
          {
            id: 'folder-1',
            slug: 'team-notes',
            title: '資料',
            description: null,
            parentId: null,
            depth: 0,
            visibility: 'public',
            effectiveVisibility: 'public',
            acceptSubmissions: true,
            documentCount: 3,
            createdAt: '2026-12-14T00:00:00.000Z',
          },
        ],
        page: 1,
        limit: 12,
        hasNext: false,
      }).success,
    ).toBe(true);
    const validList = {
      items: [],
      page: 1,
      limit: 12,
      hasNext: false,
    };
    expect(folderListResponseSchema.safeParse(validList).success).toBe(true);
    const { hasNext: _omitted, ...withoutHasNext } = validList;
    expect(folderListResponseSchema.safeParse(withoutHasNext).success).toBe(
      false,
    );
    expect(
      folderListResponseSchema.safeParse({ ...validList, hasNext: 'yes' })
        .success,
    ).toBe(false);
    expect(
      folderListResponseSchema.safeParse({
        ...validList,
        items: [
          {
            id: 'folder-1',
            slug: 'team-notes',
            title: '資料',
            description: null,
            parentId: null,
            depth: 0,
            visibility: 'public',
            effectiveVisibility: 'public',
            acceptSubmissions: true,
            documentCount: -1,
            createdAt: '2026-12-14T00:00:00.000Z',
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('別名の解決の応答の形を検証する。', () => {
    expect(
      folderResolveResponseSchema.safeParse({
        id: 'folder-1',
        slug: 'team-notes',
        requestedSlug: 'old-name',
        isAlias: true,
      }).success,
    ).toBe(true);
    expect(
      folderResolveResponseSchema.safeParse({ id: 'folder-1' }).success,
    ).toBe(false);
  });
});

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

describe('folderCreateRequestSchema の親のフォルダ', () => {
  it('親のフォルダの ID を任意で受け付ける。', () => {
    expect(
      parsed(
        folderCreateRequestSchema.safeParse({ title: '子', parentId: 'abc' }),
      ).parentId,
    ).toBe('abc');
    expect(
      parsed(folderCreateRequestSchema.safeParse({ title: '子' })).parentId,
    ).toBeUndefined();
  });

  it('64 文字の親の ID の検証に成功。', () => {
    expect(
      folderCreateRequestSchema.safeParse({
        title: '子',
        parentId: 'a'.repeat(64),
      }).success,
    ).toBe(true);
  });

  it('空の親の ID と、長すぎる親の ID の検証に失敗。', () => {
    expect(
      folderCreateRequestSchema.safeParse({ title: '子', parentId: '' })
        .success,
    ).toBe(false);
    expect(
      folderCreateRequestSchema.safeParse({
        title: '子',
        parentId: 'a'.repeat(65),
      }).success,
    ).toBe(false);
  });
});

describe('folderMoveRequestSchema', () => {
  it('移動の要求は、親の ID か null (最上位) を受け付け、確認の指定は既定で偽。', () => {
    expect(
      parsed(folderMoveRequestSchema.safeParse({ parentId: 'abc' })),
    ).toEqual({ parentId: 'abc', confirm: false });
    expect(
      parsed(
        folderMoveRequestSchema.safeParse({ parentId: null, confirm: true }),
      ),
    ).toEqual({ parentId: null, confirm: true });
  });

  it('移動の要求の、親の ID が無い場合と、空の ID の場合の検証に失敗。', () => {
    expect(folderMoveRequestSchema.safeParse({}).success).toBe(false);
    expect(folderMoveRequestSchema.safeParse({ parentId: '' }).success).toBe(
      false,
    );
  });
});

describe('フォルダの取得の応答のスキーマ', () => {
  const child = {
    id: 'child-1',
    slug: 'child',
    title: '子',
    description: null,
    parentId: 'folder-1',
    depth: 1,
    visibility: 'public',
    effectiveVisibility: 'public',
    acceptSubmissions: false,
    documentCount: 0,
    childCount: 0,
    createdAt: '2026-12-14T00:00:00.000Z',
  };
  const detail = {
    id: 'folder-1',
    slug: 'team-notes',
    title: '資料',
    description: null,
    parentId: null,
    depth: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    isProtected: false,
    acceptSubmissions: false,
    documentCount: 3,
    tagLimit: null,
    ownerUserId: null,
    ownerProvider: null,
    aliases: [],
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
    ancestors: [],
    children: [child],
  };

  it('祖先と子フォルダを含む応答の検証に成功。', () => {
    expect(folderDetailResponseSchema.safeParse(detail).success).toBe(true);
    expect(
      folderDetailResponseSchema.safeParse({
        ...detail,
        ancestors: [{ id: 'root', slug: 'root', title: '根' }],
      }).success,
    ).toBe(true);
  });

  it('祖先と子フォルダの無い応答の検証に失敗。', () => {
    const { ancestors: _ancestors, ...withoutAncestors } = detail;
    const { children: _children, ...withoutChildren } = detail;
    expect(folderDetailResponseSchema.safeParse(withoutAncestors).success).toBe(
      false,
    );
    expect(folderDetailResponseSchema.safeParse(withoutChildren).success).toBe(
      false,
    );
  });

  it('文書の件数が無い、または負の値の応答の検証に失敗。', () => {
    const { documentCount: _documentCount, ...withoutCount } = detail;
    expect(folderDetailResponseSchema.safeParse(withoutCount).success).toBe(
      false,
    );
    expect(
      folderDetailResponseSchema.safeParse({ ...detail, documentCount: -1 })
        .success,
    ).toBe(false);
  });

  it('子フォルダの数が負の値の検証に失敗。', () => {
    expect(
      folderChildSchema.safeParse({ ...child, childCount: -1 }).success,
    ).toBe(false);
  });
});

describe('子孫のフォルダを含める指定', () => {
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

  it('タグの件数の入力は、子孫を含める指定を受け付ける。', () => {
    const query = tagCountQuerySchema.parse({
      folder: 'team',
      descendants: 'true',
    });
    expect(query.descendants).toBe(true);
  });
});

describe('folderTagRemoveRequestSchema', () => {
  it('タグを正規化して受け付ける。', () => {
    expect(folderTagRemoveRequestSchema.parse({ tag: ' Draft ' })).toEqual({
      tag: 'draft',
    });
  });

  it.each([{}, { tag: '' }, { tag: 'a b' }, { tag: 1 }, { tag: null }])(
    '%j の検証に失敗。',
    (body) => {
      expect(folderTagRemoveRequestSchema.safeParse(body).success).toBe(false);
    },
  );
});

describe('folderTagRemoveResponseSchema', () => {
  it('件数と範囲を持つ応答の検証に成功。', () => {
    const body = { tag: 'draft', removedCount: 3, scope: 'subtree' };
    expect(folderTagRemoveResponseSchema.parse(body)).toEqual(body);
  });

  it.each([
    { tag: 'draft', removedCount: -1, scope: 'folder' },
    { tag: 'draft', removedCount: 1.5, scope: 'folder' },
    { tag: 'draft', removedCount: 1, scope: 'all' },
  ])('%j の検証に失敗。', (body) => {
    expect(folderTagRemoveResponseSchema.safeParse(body).success).toBe(false);
  });
});
