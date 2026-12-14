import { describe, expect, it } from 'vitest';
import { MAX_TAGS_PER_DOCUMENT } from '../../constants/limits.ts';
import {
  documentCommitRequestSchema,
  documentOrganizeRequestSchema,
  documentOrganizeResponseSchema,
  documentResponseSchema,
} from '../document.ts';

/** 検証に成功する最小のコミット要求。 */
const BASE_COMMIT = {
  title: '資料',
  contentR2Key: 'exp-7d/uploads/uuid-1/content.md',
  attachments: [],
  expiration: '7days',
} as const;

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
    expect(
      documentResponseSchema.safeParse({
        ...base,
        folder: { id: 'f1', slug: 'team-notes', title: '資料' },
        tags: ['memo'],
      }).success,
    ).toBe(true);
  });
});
