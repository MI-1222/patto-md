import { describe, expect, it } from 'vitest';
import {
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
} from '../../constants/auth.ts';
import { MAX_DESCRIPTION_LENGTH } from '../../constants/document.ts';
import { MAX_FOLDER_TITLE_LENGTH } from '../../constants/folder.ts';
import { MCP_LIST_MAX_LIMIT } from '../../constants/mcp.ts';
import { MAX_TAGS_PER_DOCUMENT } from '../../constants/tag.ts';
import {
  mcpDeleteDocumentSchema,
  mcpRemoveFolderTagSchema,
  mcpListDocumentsBaseSchema,
  mcpListDocumentsSchema,
  mcpListFoldersSchema,
  mcpManageFolderSchema,
  mcpPublishDocumentSchema,
  mcpUpdateDocumentSchema,
} from '../mcp.ts';

const BASE_PUBLISH = { title: '題名', content: '本文' };
const BASE_UPDATE = { id: 'abcdef123456', content: '本文' };

describe('mcpPublishDocumentSchema のパスコード', () => {
  it.each([
    ['最小の文字数', MIN_PASSCODE_LENGTH],
    ['最大の文字数', MAX_PASSCODE_LENGTH],
  ])('パスコード保護で、%sのパスコードの検証に成功。', (_name, length) => {
    const result = mcpPublishDocumentSchema.safeParse({
      ...BASE_PUBLISH,
      visibility: 'protected',
      passcode: 'a'.repeat(length),
    });
    expect(result.success).toBe(true);
  });

  it.each([
    ['最小の文字数に満たない', MIN_PASSCODE_LENGTH - 1],
    ['最大の文字数を超える', MAX_PASSCODE_LENGTH + 1],
    ['空', 0],
  ])('パスコード保護で、%sパスコードの検証に失敗。', (_name, length) => {
    const result = mcpPublishDocumentSchema.safeParse({
      ...BASE_PUBLISH,
      visibility: 'protected',
      passcode: 'a'.repeat(length),
    });
    expect(result.success).toBe(false);
  });

  it('パスコード保護で、パスコードが無い場合の検証に失敗。', () => {
    const result = mcpPublishDocumentSchema.safeParse({
      ...BASE_PUBLISH,
      visibility: 'protected',
    });
    expect(result.success).toBe(false);
  });
});

describe('mcpPublishDocumentSchema のフォルダとタグ', () => {
  it('フォルダとタグを指定しない入力の検証に成功。', () => {
    const result = mcpPublishDocumentSchema.parse(BASE_PUBLISH);
    expect(result.folderId).toBeUndefined();
    expect(result.tags).toBeUndefined();
  });

  it('フォルダの ID とタグの検証に成功。タグは正規化し、重複を除く。', () => {
    const result = mcpPublishDocumentSchema.parse({
      ...BASE_PUBLISH,
      folderId: 'folder-1',
      tags: ['Memo', 'memo', '設計'],
    });
    expect(result.folderId).toBe('folder-1');
    expect(result.tags).toEqual(['memo', '設計']);
  });

  it.each([
    ['空のフォルダの ID', { folderId: '' }],
    ['null のフォルダの ID', { folderId: null }],
    ['空白を含むタグ', { tags: ['a b'] }],
    [
      'タグの件数の超過',
      {
        tags: Array.from(
          { length: MAX_TAGS_PER_DOCUMENT + 1 },
          (_, i) => `tag${i}`,
        ),
      },
    ],
  ])('%s の検証に失敗。', (_name, extra) => {
    expect(
      mcpPublishDocumentSchema.safeParse({ ...BASE_PUBLISH, ...extra }).success,
    ).toBe(false);
  });
});

describe('mcpUpdateDocumentSchema の取得時の更新日時', () => {
  it('指定しない入力は、未指定のまま返す。', () => {
    expect(
      mcpUpdateDocumentSchema.parse(BASE_UPDATE).expectedUpdatedAt,
    ).toBeUndefined();
  });

  it('取得時の値を、形式を変えずに受け取る。', () => {
    for (const value of ['2026-12-14T00:00:00.000Z', '2026-12-14 00:00:00']) {
      expect(
        mcpUpdateDocumentSchema.parse({
          ...BASE_UPDATE,
          expectedUpdatedAt: value,
        }).expectedUpdatedAt,
      ).toBe(value);
    }
  });

  it('64 文字の値の検証に成功。', () => {
    expect(
      mcpUpdateDocumentSchema.safeParse({
        ...BASE_UPDATE,
        expectedUpdatedAt: 'x'.repeat(64),
      }).success,
    ).toBe(true);
  });

  it('空の値と、長すぎる値の検証に失敗。', () => {
    for (const value of ['', 'x'.repeat(65)]) {
      expect(
        mcpUpdateDocumentSchema.safeParse({
          ...BASE_UPDATE,
          expectedUpdatedAt: value,
        }).success,
      ).toBe(false);
    }
  });
});

describe('mcpUpdateDocumentSchema のフォルダとタグ', () => {
  it('フォルダを外す null と、空のタグの配列の検証に成功。', () => {
    const result = mcpUpdateDocumentSchema.parse({
      ...BASE_UPDATE,
      folderId: null,
      tags: [],
    });
    expect(result.folderId).toBeNull();
    expect(result.tags).toEqual([]);
  });

  it('フォルダとタグを指定しない入力は、未指定のまま返す。', () => {
    const result = mcpUpdateDocumentSchema.parse(BASE_UPDATE);
    expect(result.folderId).toBeUndefined();
    expect(result.tags).toBeUndefined();
  });

  it('文字列のフォルダの ID の検証に成功。', () => {
    expect(
      mcpUpdateDocumentSchema.parse({ ...BASE_UPDATE, folderId: 'folder-1' })
        .folderId,
    ).toBe('folder-1');
  });

  it('タグは正規化して重複を除く。', () => {
    expect(
      mcpUpdateDocumentSchema.parse({ ...BASE_UPDATE, tags: ['Memo', 'memo'] })
        .tags,
    ).toEqual(['memo']);
  });

  it.each([
    ['空のフォルダの ID', { folderId: '' }],
    ['空白を含むタグ', { tags: ['a b'] }],
    [
      'タグの件数の超過',
      {
        tags: Array.from(
          { length: MAX_TAGS_PER_DOCUMENT + 1 },
          (_, i) => `tag${i}`,
        ),
      },
    ],
  ])('%s の検証に失敗。', (_name, extra) => {
    expect(
      mcpUpdateDocumentSchema.safeParse({ ...BASE_UPDATE, ...extra }).success,
    ).toBe(false);
  });
});

describe('mcpListDocumentsSchema', () => {
  it('絞り込みを何も指定しない入力の検証に成功。', () => {
    const result = mcpListDocumentsSchema.parse({});
    expect(result.folder).toBeUndefined();
    expect(result.tag).toBeUndefined();
    expect(result.expiry).toBeUndefined();
    expect(result.page).toBeUndefined();
    expect(result.limit).toBeUndefined();
  });

  it('フォルダ、タグ、有効期限の状態、ページの指定の検証に成功。', () => {
    const result = mcpListDocumentsSchema.parse({
      folder: 'notes',
      tag: 'Memo',
      expiry: 'approaching',
      page: 2,
      limit: 10,
    });
    expect(result).toMatchObject({
      folder: 'notes',
      tag: { kind: 'tag', tag: 'memo' },
      expiry: 'approaching',
      page: 2,
      limit: 10,
    });
  });

  it.each(['approaching', 'grace', 'never'])(
    '有効期限の状態 %s の検証に成功。',
    (expiry) => {
      expect(mcpListDocumentsSchema.parse({ expiry }).expiry).toBe(expiry);
    },
  );

  it.each([1, MCP_LIST_MAX_LIMIT])('件数 %i の検証に成功。', (limit) => {
    expect(mcpListDocumentsSchema.parse({ limit }).limit).toBe(limit);
  });

  it('フォルダの slug は、小文字に正規化する。', () => {
    expect(mcpListDocumentsSchema.parse({ folder: 'Notes' }).folder).toBe(
      'notes',
    );
  });

  it('登録用の入力のスキーマは、タグの式を変換せず文字列のまま通す。', () => {
    const base = mcpListDocumentsBaseSchema.parse({ tag: 'A | b -c' });
    expect(base.tag).toBe('A | b -c');
    expect(mcpListDocumentsSchema.parse(base).tag).toEqual(
      mcpListDocumentsSchema.parse({ tag: 'A | b -c' }).tag,
    );
  });

  it('タグの式 (AND、OR、括弧、除外) の検証に成功。', () => {
    expect(mcpListDocumentsSchema.parse({ tag: 'a | b -c' }).tag).toEqual({
      kind: 'or',
      operands: [
        { kind: 'tag', tag: 'a' },
        {
          kind: 'and',
          operands: [
            { kind: 'tag', tag: 'b' },
            { kind: 'not', operand: { kind: 'tag', tag: 'c' } },
          ],
        },
      ],
    });
  });

  it.each([
    ['不正な有効期限の状態', { expiry: 'expired' }],
    ['不正なフォルダの slug', { folder: 'bad slug!' }],
    ['0 のページ番号', { page: 0 }],
    ['小数のページ番号', { page: 1.5 }],
    ['0 の件数', { limit: 0 }],
    ['上限を超える件数', { limit: MCP_LIST_MAX_LIMIT + 1 }],
    ['カンマを含むタグ', { tag: 'a,b' }],
    ['括弧が閉じていないタグの式', { tag: '(a b' }],
  ])('%s の検証に失敗。', (_name, input) => {
    expect(mcpListDocumentsSchema.safeParse(input).success).toBe(false);
  });
});

describe('mcpListFoldersSchema', () => {
  it('ページと件数の検証に成功。', () => {
    expect(mcpListFoldersSchema.parse({ page: 1, limit: 5 })).toEqual({
      page: 1,
      limit: 5,
    });
  });

  it.each([
    ['上限を超える件数', { limit: MCP_LIST_MAX_LIMIT + 1 }],
    ['0 のページ番号', { page: 0 }],
    ['小数のページ番号', { page: 1.5 }],
  ])('%s の検証に失敗。', (_name, input) => {
    expect(mcpListFoldersSchema.safeParse(input).success).toBe(false);
  });
});

describe('mcpDeleteDocumentSchema', () => {
  it('確認の true を伴う入力の検証に成功。', () => {
    expect(
      mcpDeleteDocumentSchema.parse({ id: 'abcdef123456', confirm: true }),
    ).toEqual({ id: 'abcdef123456', confirm: true });
  });

  it.each([
    ['確認の省略', { id: 'abcdef123456' }],
    ['確認の false', { id: 'abcdef123456', confirm: false }],
    ['確認の文字列', { id: 'abcdef123456', confirm: 'true' }],
    ['形式の不正な ID', { id: 'short', confirm: true }],
  ])('%s の検証に失敗。', (_name, input) => {
    expect(mcpDeleteDocumentSchema.safeParse(input).success).toBe(false);
  });
});

describe('mcpManageFolderSchema', () => {
  it('作成は、名前だけの入力の検証に成功。', () => {
    const result = mcpManageFolderSchema.parse({
      action: 'create',
      title: ' 設計メモ ',
    });
    expect(result.title).toBe('設計メモ');
    expect(result.visibility).toBeUndefined();
  });

  it('作成は、説明と公開範囲 (public、unlisted) の検証に成功。', () => {
    for (const visibility of ['public', 'unlisted'] as const) {
      const result = mcpManageFolderSchema.parse({
        action: 'create',
        title: 'メモ',
        description: '説明',
        visibility,
      });
      expect(result.visibility).toBe(visibility);
    }
  });

  it('変更は、名前だけ、説明だけ、説明を消す null の検証に成功。', () => {
    for (const fields of [
      { title: '新しい名前' },
      { description: '新しい説明' },
      { description: null },
    ]) {
      expect(
        mcpManageFolderSchema.safeParse({
          action: 'update',
          folderId: 'folder-1',
          ...fields,
        }).success,
      ).toBe(true);
    }
  });

  it('説明の前後の空白を除いた長さで、上限を検査する。', () => {
    const result = mcpManageFolderSchema.safeParse({
      action: 'create',
      title: 'a',
      description: `${'b'.repeat(MAX_DESCRIPTION_LENGTH)}\n`,
    });
    expect(result.success).toBe(true);
  });

  it('名前と説明の長さの上限の検証に成功し、超えると失敗。', () => {
    const at = (title: number, description: number) =>
      mcpManageFolderSchema.safeParse({
        action: 'create',
        title: 'a'.repeat(title),
        description: 'b'.repeat(description),
      }).success;
    expect(at(MAX_FOLDER_TITLE_LENGTH, MAX_DESCRIPTION_LENGTH)).toBe(true);
    expect(at(MAX_FOLDER_TITLE_LENGTH + 1, 1)).toBe(false);
    expect(at(1, MAX_DESCRIPTION_LENGTH + 1)).toBe(false);
  });

  it.each([
    ['名前の無い作成', { action: 'create' }, /名前の指定が必要/],
    [
      'folderId を指定した作成',
      { action: 'create', title: 'a', folderId: 'f1' },
      /folderId を指定できません/,
    ],
    [
      '説明に null を指定した作成',
      { action: 'create', title: 'a', description: null },
      /null を指定できません/,
    ],
    [
      'パスコード保護の作成',
      { action: 'create', title: 'a', visibility: 'protected' },
      /public と unlisted/,
    ],
    ['空の名前の作成', { action: 'create', title: '   ' }, /フォルダ名は必須/],
    [
      'folderId の無い変更',
      { action: 'update', title: 'a' },
      /folderId の指定が必要/,
    ],
    [
      '公開範囲を指定した変更',
      { action: 'update', folderId: 'f1', visibility: 'public' },
      /公開範囲は、MCP から変更できません/,
    ],
    ['項目の無い変更', { action: 'update', folderId: 'f1' }, /変更する項目/],
    [
      '空の説明',
      { action: 'update', folderId: 'f1', description: '' },
      /null を指定してください/,
    ],
    [
      '空白だけの説明',
      { action: 'update', folderId: 'f1', description: '   ' },
      /1 文字以上/,
    ],
    ['未知の操作', { action: 'delete', folderId: 'f1' }, /無効な操作/],
  ])('%sの検証に失敗。', (_name, input, message) => {
    const result = mcpManageFolderSchema.safeParse(input);
    expect(result.success).toBe(false);
    expect(
      result.error?.issues.map((issue) => issue.message).join('\n'),
    ).toMatch(message);
  });
});

describe('mcpRemoveFolderTagSchema', () => {
  it('フォルダ、タグ、確認の指定を受け付け、タグを正規化する。', () => {
    expect(
      mcpRemoveFolderTagSchema.parse({
        folderId: 'folder-1',
        tag: 'Draft',
        confirm: true,
      }),
    ).toEqual({ folderId: 'folder-1', tag: 'draft', confirm: true });
  });

  it.each([
    { folderId: 'folder-1', tag: 'draft' },
    { folderId: 'folder-1', tag: 'draft', confirm: false },
    { folderId: 'folder-1', tag: 'draft', confirm: 'true' },
    { folderId: 'folder-1', tag: 'a b', confirm: true },
    { tag: 'draft', confirm: true },
  ])('%j の検証に失敗。', (body) => {
    expect(mcpRemoveFolderTagSchema.safeParse(body).success).toBe(false);
  });
});
