import { describe, expect, it, vi } from 'vitest';
import { parseMarkdown } from '../parser.ts';
import { extractDocumentTitle } from '../traverse.ts';

// 解析の途中の例外を起こすため、走査の関数の 1 つだけを差し替えられるようにする。
vi.mock('../traverse.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../traverse.ts')>();
  return {
    ...original,
    extractDocumentTitle: vi.fn(original.extractDocumentTitle),
  };
});

describe('parseMarkdown の失敗の扱い', () => {
  it('解析中の例外は投げず、失敗したことを結果に残す。', async () => {
    vi.mocked(extractDocumentTitle).mockImplementationOnce(() => {
      throw new Error('走査に失敗');
    });

    const result = await parseMarkdown('# 題名\n', { fallbackTitle: '名前' });

    expect(result).toMatchObject({
      isParseFailed: true,
      title: '名前',
      imageRefs: [],
    });
  });

  it('解析できた場合は、失敗の印を持たない。', async () => {
    const result = await parseMarkdown('# 題名\n');

    expect(result.isParseFailed).toBeUndefined();
  });
});
