import { describe, expect, it } from 'vitest';
import { siteConfigResponseSchema } from '../site-config.ts';

describe('siteConfigResponseSchema', () => {
  it('真偽値のレスポンスの解析に成功。', () => {
    expect(
      siteConfigResponseSchema.parse({ allowAnonymousUpload: false }),
    ).toEqual({ allowAnonymousUpload: false, editProtectedFolders: null });
  });

  it('保護フォルダの slug の一覧の解析に成功。', () => {
    expect(
      siteConfigResponseSchema.parse({
        allowAnonymousUpload: true,
        editProtectedFolders: ['team', 'notes'],
      }).editProtectedFolders,
    ).toEqual(['team', 'notes']);
  });

  it('保護フォルダの項目が配列でも null でもない応答の拒否に成功。', () => {
    expect(
      siteConfigResponseSchema.safeParse({
        allowAnonymousUpload: true,
        editProtectedFolders: 'team',
      }).success,
    ).toBe(false);
  });

  it('真偽値以外の値の拒否に成功。', () => {
    expect(
      siteConfigResponseSchema.safeParse({ allowAnonymousUpload: 'false' })
        .success,
    ).toBe(false);
  });

  it('項目が無いレスポンスの拒否に成功。', () => {
    expect(siteConfigResponseSchema.safeParse({}).success).toBe(false);
  });
});
