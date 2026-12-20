import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { documentCommitRequestSchema } from '@patto-md/shared';
import { parseMarkdown } from '@patto-md/shared/markdown';
import { reconcileAssets } from '../../../lib/markdown/reconcile';
import { executePublishPipeline } from '../../../lib/api/pipeline/publish';
import type { ParsedFiles, VirtualFile } from '../../../lib/publish/types';

const MARKDOWN = '# 投稿先の検査\n\n本文。\n';

/** 画像を含まない最小の公開の入力を作る。 */
async function buildInput() {
  const markdownFile: VirtualFile = {
    file: new File([MARKDOWN], 'note.md', { type: 'text/markdown' }),
    relativePath: 'note.md',
    isSizeExceeded: false,
    isTypeUnsupported: false,
  };
  const parsedFiles: ParsedFiles = {
    markdownFile,
    assetFiles: new Map(),
    otherMarkdownFiles: [],
    totalSize: MARKDOWN.length,
  };
  const parseResult = await parseMarkdown(MARKDOWN, {
    basePath: 'note.md',
    fallbackTitle: 'note',
  });
  return {
    parsedFiles,
    parseResult,
    reconciliation: reconcileAssets(parseResult.imageRefs, new Map()),
  };
}

describe('公開パイプラインの投稿先 (フォルダとタグ) の指定', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi
      .fn()
      .mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              files: [
                {
                  fileId: 'uuid-1',
                  fileName: 'note.md',
                  r2Key: 'temp/uploads/uuid-1/note.md',
                  uploadUrl: 'https://r2.example.com/put-1',
                },
              ],
            }),
          } as Response;
        }
        if (url.startsWith('https://r2.example.com/')) {
          return { ok: true, status: 200 } as Response;
        }
        if (url.includes('/api/documents')) {
          const body = JSON.parse(init?.body as string);
          return {
            ok: true,
            status: 201,
            json: async () => ({
              id: 'testSlug123',
              url: '/p/testSlug123',
              title: body.title,
              editToken: 'pt_edt_0123456789abcdef0123456789abcdef0123456789a',
              modifyToken: 'pt_mod_0123456789abcdef0123456789abcdef0123456789a',
              expiresAt: '2026-11-05T00:00:00.000Z',
              createdAt: '2026-10-29T00:00:00.000Z',
            }),
          } as Response;
        }
        return { ok: false, status: 404 } as Response;
      });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  /** コミット要求の本文を取り出す。 */
  function commitPayload(): Record<string, unknown> {
    const call = vi
      .mocked(globalThis.fetch)
      .mock.calls.find(
        (entry) =>
          String(entry[0]).endsWith('/api/documents') &&
          entry[1]?.method === 'POST',
      );
    expect(call).toBeDefined();
    return JSON.parse(call![1]?.body as string);
  }

  it('folderId と tags を、コミット要求にそのまま載せる。', async () => {
    await executePublishPipeline({
      ...(await buildInput()),
      markdownContent: MARKDOWN,
      expiration: '7days',
      folderId: 'folder-id-1',
      tags: ['設計', 'メモ'],
      baseUrl: 'http://localhost:8787',
    });

    const payload = commitPayload();
    expect(payload.folderId).toBe('folder-id-1');
    expect(payload.tags).toEqual(['設計', 'メモ']);
    // API が受け付ける形であることを、共有のスキーマで確かめる。
    const parsed = documentCommitRequestSchema.parse(payload);
    expect(parsed.folderId).toBe('folder-id-1');
    expect(parsed.tags).toEqual(['設計', 'メモ']);
  });

  it('指定を省いたとき、folderId と tags を要求に含めない。', async () => {
    await executePublishPipeline({
      ...(await buildInput()),
      markdownContent: MARKDOWN,
      expiration: '7days',
      baseUrl: 'http://localhost:8787',
    });

    const payload = commitPayload();
    expect('folderId' in payload).toBe(false);
    expect('tags' in payload).toBe(false);
    expect(() => documentCommitRequestSchema.parse(payload)).not.toThrow();
  });

  it('空の指定のとき、folderId と tags を要求に含めない。', async () => {
    await executePublishPipeline({
      ...(await buildInput()),
      markdownContent: MARKDOWN,
      expiration: '7days',
      folderId: '',
      tags: [],
      baseUrl: 'http://localhost:8787',
    });

    const payload = commitPayload();
    expect('folderId' in payload).toBe(false);
    expect('tags' in payload).toBe(false);
  });
});
