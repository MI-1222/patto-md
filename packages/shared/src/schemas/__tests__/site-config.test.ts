import { describe, expect, it } from 'vitest';
import { siteConfigResponseSchema } from '../site-config.ts';

describe('siteConfigResponseSchema', () => {
  it('真偽値のレスポンスの解析に成功。', () => {
    expect(
      siteConfigResponseSchema.parse({ allowAnonymousUpload: false }),
    ).toEqual({ allowAnonymousUpload: false });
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
