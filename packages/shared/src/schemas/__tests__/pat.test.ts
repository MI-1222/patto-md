import { describe, expect, it } from 'vitest';
import { PATTO_PAT_PREFIX } from '../../constants/tokens.ts';
import { generatePat, maskPat } from '../../utils/pat.ts';
import {
  createPatRequestSchema,
  createPatResponseSchema,
  userApiTokenItemSchema,
} from '../pat.ts';

describe('PAT Zod スキーマ検証', () => {
  it('正常な PAT 発行要求がパースされ、スコープの重複が排除されること。', () => {
    const parsed = createPatRequestSchema.parse({
      name: 'Cursor IDE',
      scopes: ['documents:read', 'documents:write', 'documents:read'],
      expiration: '90days',
    });

    expect(parsed.name).toBe('Cursor IDE');
    expect(parsed.scopes).toStrictEqual(['documents:read', 'documents:write']);
    expect(parsed.expiration).toBe('90days');
  });

  it('無効なリクエストが拒絶されること。', () => {
    // 空文字または空白のみの名前。
    expect(() =>
      createPatRequestSchema.parse({
        name: '   ',
        scopes: ['documents:read'],
        expiration: '30days',
      }),
    ).toThrow();

    // スコープが空配列。
    expect(() =>
      createPatRequestSchema.parse({
        name: 'CLI',
        scopes: [],
        expiration: '30days',
      }),
    ).toThrow();

    // 不正な有効期限プリセット。
    expect(() =>
      createPatRequestSchema.parse({
        name: 'CLI',
        scopes: ['documents:read'],
        expiration: '10days',
      }),
    ).toThrow();
  });

  it('PATレスポンススキーマおよび一覧アイテムスキーマの検証。', () => {
    const token = generatePat();
    const nowIso = new Date().toISOString();

    const response = createPatResponseSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      name: 'Test PAT',
      token,
      scopes: ['documents:read'],
      expiresAt: null,
      createdAt: nowIso,
    });
    expect(response.token).toBe(token);

    const listItem = userApiTokenItemSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      name: 'Test PAT',
      tokenMasked: maskPat(token),
      scopes: ['documents:read'],
      expiresAt: null,
      lastUsedAt: null,
      createdAt: nowIso,
    });
    expect(listItem.tokenMasked.startsWith(PATTO_PAT_PREFIX)).toBe(true);
  });
});
