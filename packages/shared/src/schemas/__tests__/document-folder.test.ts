import { describe, expect, it } from 'vitest';
import {
  MAX_PASSCODE_LENGTH,
  MIN_PASSCODE_LENGTH,
} from '../../constants/auth.ts';
import { MAX_TAGS_PER_DOCUMENT } from '../../constants/tag.ts';
import {
  documentCommitRequestSchema,
  documentFolderSummarySchema,
  documentListItemSchema,
  documentOrganizeRequestSchema,
  documentOrganizeResponseSchema,
  documentProtectedResponseSchema,
  documentResponseSchema,
} from '../document.ts';

/** 検証に成功する最小のコミット要求。 */
const BASE_COMMIT = {
  title: '資料',
  contentR2Key: 'exp-7d/uploads/uuid-1/content.md',
  attachments: [],
  expiration: '7days',
} as const;

describe('documentCommitRequestSchema のパスコード', () => {
  it.each([
    ['最小の文字数', MIN_PASSCODE_LENGTH],
    ['最大の文字数', MAX_PASSCODE_LENGTH],
  ])('パスコード保護で、%sのパスコードの検証に成功。', (_name, length) => {
    const result = documentCommitRequestSchema.safeParse({
      ...BASE_COMMIT,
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
    const result = documentCommitRequestSchema.safeParse({
      ...BASE_COMMIT,
      visibility: 'protected',
      passcode: 'a'.repeat(length),
    });
    expect(result.success).toBe(false);
  });

  it('パスコード保護で、パスコードが無い場合の検証に失敗。', () => {
    const result = documentCommitRequestSchema.safeParse({
      ...BASE_COMMIT,
      visibility: 'protected',
    });
    expect(result.success).toBe(false);
  });
});

describe('documentCommitRequestSchema のフォルダとタグ', () => {
  it('フォルダとタグを指定しない要求の検証に成功。', () => {
    const result = documentCommitRequestSchema.parse(BASE_COMMIT);
    expect(result.folderId).toBeUndefined();
    expect(result.tags).toBeUndefined();
  });

  it('フォルダの ID とタグの指定の検証に成功。タグは正規化し、重複を除く。', () => {
    const result = documentCommitRequestSchema.parse({
      ...BASE_COMMIT,
      folderId: 'folder-1',
      tags: ['Memo', 'memo', ' 設計'.trim()],
    });
    expect(result.folderId).toBe('folder-1');
    expect(result.tags).toEqual(['memo', '設計']);
  });

  it.each([
    ['空のフォルダの ID', { folderId: '' }],
    ['長すぎるフォルダの ID', { folderId: 'a'.repeat(65) }],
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
      documentCommitRequestSchema.safeParse({ ...BASE_COMMIT, ...extra })
        .success,
    ).toBe(false);
  });
});

describe('documentOrganizeRequestSchema', () => {
  it.each([
    ['フォルダへの移動', { folderId: 'folder-1' }],
    ['フォルダから外す指定', { folderId: null }],
    ['タグの付け替え', { tags: ['a', 'b'] }],
    ['タグをすべて外す指定', { tags: [] }],
    ['移動とタグの同時指定', { folderId: 'folder-1', tags: ['a'] }],
  ])('%s の検証に成功。', (_name, input) => {
    expect(documentOrganizeRequestSchema.safeParse(input).success).toBe(true);
  });

  it.each([
    ['何も指定しない要求', {}],
    ['空のフォルダの ID', { folderId: '' }],
    ['不正なタグ', { tags: ['a,b'] }],
  ])('%s の検証に失敗。', (_name, input) => {
    expect(documentOrganizeRequestSchema.safeParse(input).success).toBe(false);
  });
});

describe('文書のレスポンスのスキーマ', () => {
  it('整理のレスポンスの検証に成功。', () => {
    expect(
      documentOrganizeResponseSchema.safeParse({
        id: 'abc',
        folderId: null,
        tags: [],
        updatedAt: '2026-12-14T00:00:00.000Z',
      }).success,
    ).toBe(true);
  });

  it('猶予の終わりの日時を持つ詳細のレスポンスの検証に成功。', () => {
    const parsed = documentResponseSchema.parse({
      id: 'abc',
      title: '資料',
      content: '本文',
      status: 'published',
      expiresAt: '2026-12-14T00:00:00.000Z',
      graceEndsAt: '2026-12-21T00:00:00.000Z',
      createdAt: '2026-12-13T00:00:00.000Z',
      updatedAt: '2026-12-13T00:00:00.000Z',
      attachments: [],
    });
    expect(parsed.graceEndsAt).toBe('2026-12-21T00:00:00.000Z');
  });

  it('フォルダとタグを含む詳細のレスポンスの検証に成功。含まない場合も成功。', () => {
    const base = {
      id: 'abc',
      title: '資料',
      content: '本文',
      status: 'published',
      expiresAt: null,
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
      attachments: [],
    };
    expect(documentResponseSchema.safeParse(base).success).toBe(true);
    const parsed = documentResponseSchema.parse({
      ...base,
      folder: { id: 'f1', slug: 'team-notes', title: '資料' },
      tags: ['memo'],
    });
    expect(parsed.folder).toEqual({
      id: 'f1',
      slug: 'team-notes',
      title: '資料',
    });
    expect(parsed.tags).toEqual(['memo']);
  });
});

describe('一覧の項目のフォルダとタグ', () => {
  const BASE_ITEM = {
    id: 'AbCdEf123456',
    title: '資料',
    description: null,
    expiresAt: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    attachmentCount: 0,
  } as const;

  it('フォルダとタグを持たない項目の検証に成功。', () => {
    const result = documentListItemSchema.parse(BASE_ITEM);
    expect(result.folder).toBeUndefined();
    expect(result.tags).toBeUndefined();
  });

  it('フォルダとタグを持つ項目と、フォルダに属さない項目の検証に成功。', () => {
    const folder = { id: 'folder-1', slug: 'notes', title: 'ノート' };
    const inFolder = documentListItemSchema.parse({
      ...BASE_ITEM,
      folder,
      tags: ['memo'],
    });
    expect(inFolder.folder).toEqual(folder);
    expect(inFolder.tags).toEqual(['memo']);
    expect(
      documentListItemSchema.parse({ ...BASE_ITEM, folder: null }).folder,
    ).toBeNull();
  });

  it('id、slug、title のいずれかを欠くフォルダの要約の検証に失敗。', () => {
    const summary = { id: 'folder-1', slug: 'notes', title: 'ノート' };
    for (const key of ['id', 'slug', 'title'] as const) {
      const { [key]: _omitted, ...rest } = summary;
      expect(documentFolderSummarySchema.safeParse(rest).success).toBe(false);
    }
  });

  it('不正なフォルダとタグを持つ項目の検証に失敗。', () => {
    expect(
      documentListItemSchema.safeParse({ ...BASE_ITEM, folder: 'notes' })
        .success,
    ).toBe(false);
    expect(
      documentListItemSchema.safeParse({ ...BASE_ITEM, tags: 'memo' }).success,
    ).toBe(false);
    expect(
      documentListItemSchema.safeParse({ ...BASE_ITEM, tags: [1] }).success,
    ).toBe(false);
  });
});

describe('documentProtectedResponseSchema 保護された文書の 401 の応答', () => {
  /** 本文を伏せた文書。 */
  const maskedDocument = {
    id: 'AbCdEf123456',
    title: '',
    content: '',
    visibility: 'public',
    isProtected: true,
    status: 'published',
    ownerUserId: null,
    ownerProvider: null,
    expiresAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    attachments: [],
  };

  it('パスコード保護のフォルダが原因の応答は、フォルダの要約を持ち、文書の公開範囲が protected でなくても検証に成功。', () => {
    const result = documentProtectedResponseSchema.parse({
      error: {
        message: 'このドキュメントはパスコードで保護されたフォルダにあります。',
      },
      document: maskedDocument,
      folder: { id: 'folder-1', slug: 'secret', title: '秘密の場所' },
    });
    expect(result.folder).toEqual({
      id: 'folder-1',
      slug: 'secret',
      title: '秘密の場所',
    });
  });

  it('文書自身の保護が原因の応答は、フォルダを持たなくても検証に成功。', () => {
    const result = documentProtectedResponseSchema.parse({
      error: { message: 'このドキュメントはパスコードで保護されています。' },
      document: { ...maskedDocument, visibility: 'protected', title: '資料' },
    });
    expect(result.folder).toBeUndefined();
  });

  it('フォルダの slug が無い応答の検証に失敗。', () => {
    const result = documentProtectedResponseSchema.safeParse({
      error: { message: '保護' },
      document: maskedDocument,
      folder: { id: 'folder-1', title: '秘密の場所' },
    });
    expect(result.success).toBe(false);
  });
});
