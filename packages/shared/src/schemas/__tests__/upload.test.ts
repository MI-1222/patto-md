import { describe, expect, it } from 'vitest';
import { uploadSignRequestSchema } from '../upload.ts';

/** 本文 1 件だけの署名の要求。 */
const files = [{ name: 'content.md', size: 1, type: 'text/markdown' }];

describe('uploadSignRequestSchema の更新する文書の ID', () => {
  it('文書の ID を指定しない要求の検証に成功。', () => {
    const result = uploadSignRequestSchema.safeParse({ files });

    expect(result.success).toBe(true);
    expect(result.data?.documentId).toBeUndefined();
  });

  it('Slug の形式の文書の ID の検証に成功。', () => {
    const result = uploadSignRequestSchema.safeParse({
      files,
      expiration: 'never',
      documentId: 'AbCdEf123456',
    });

    expect(result.success).toBe(true);
    expect(result.data?.documentId).toBe('AbCdEf123456');
  });

  it.each(['', 'short', 'AbCdEf12345!', 'AbCdEf1234567', null, 123456789012])(
    'Slug の形式でない文書の ID (%j) の検証に失敗。',
    (documentId) => {
      const result = uploadSignRequestSchema.safeParse({ files, documentId });

      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.path)).toEqual([
        ['documentId'],
      ]);
    },
  );
});
