import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { parseMarkdown } from '@patto-md/shared/markdown';
import { reconcileAssets } from '../../../lib/markdown/reconcile';
import type { ParsedFiles, VirtualFile } from '../../../lib/publish/types';
import {
  buildPng,
  buildWebp,
  mockCanvasEncodingEnvironment,
} from '../../../lib/storage/__tests__/imageFixtures';
import { ImageMetadataError } from '../../../lib/storage/imageMetadata';
import {
  executePublishPipeline,
  resolveFileMimeType,
  type PublishProgressInfo,
} from '../../../lib/api/pipeline/publish';
import {
  generateR2Key,
  type DocumentCommitResponse,
  type ExpirationPreset,
  type UploadSignResponse,
} from '@patto-md/shared';

/**
 * テスト用の仮想ファイルオブジェクトを生成する。
 *
 * @param relativePath - 相対パス。
 * @param content - ファイル本文。
 * @param type - MIMEタイプ。
 * @returns 仮想ファイルオブジェクト。
 */
function createVirtualFile(
  relativePath: string,
  content: BlobPart = buildPng(),
  type = 'image/png',
): VirtualFile {
  const fileName = relativePath.split('/').pop() || 'test.png';
  return {
    file: new File([content], fileName, { type }),
    relativePath,
    isSizeExceeded: false,
    isTypeUnsupported: false,
  };
}

describe('Direct Uploadとコミットパイプラインの統合フロー検証', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('解決済み画像とMarkdownがR2へ並列アップロードされ、コミットまで完了すること', async () => {
    const mdContent = `
# システム仕様書
アーキテクチャ図:
![構成図](images/arch.png)
補足画像:
![詳細](sub/detail.png)
`;
    const markdownVirtualFile: VirtualFile = {
      file: new File([mdContent], 'spec.md', { type: 'text/markdown' }),
      relativePath: 'spec.md',
      isSizeExceeded: false,
      isTypeUnsupported: false,
    };

    const assetFiles = new Map<string, VirtualFile>([
      ['images/arch.png', createVirtualFile('images/arch.png')],
      ['sub/detail.png', createVirtualFile('sub/detail.png')],
      ['extra.png', createVirtualFile('extra.png')],
      [
        'memo.pdf',
        {
          ...createVirtualFile('memo.pdf', 'pdf', 'application/pdf'),
          isTypeUnsupported: true,
        },
      ],
    ]);

    const parsedFiles: ParsedFiles = {
      markdownFile: markdownVirtualFile,
      assetFiles,
      otherMarkdownFiles: [],
      totalSize: 5000,
    };

    const parseResult = await parseMarkdown(mdContent, {
      basePath: 'spec.md',
      fallbackTitle: 'spec',
    });

    const reconciliation = reconcileAssets(parseResult.imageRefs, assetFiles);
    expect(reconciliation.isComplete).toBe(true);
    expect(reconciliation.unused.length).toBe(2);

    const putCalls: { url: string; headers: unknown; body: unknown }[] = [];
    /** 署名を求めたファイルの名前。 */
    const signedNames: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          const body = JSON.parse(init?.body as string) as {
            files: { name: string; size: number; type: string }[];
          };
          signedNames.push(...body.files.map((f) => f.name));

          const response: UploadSignResponse = {
            files: body.files.map((f, i) => ({
              fileId: `uuid-${i + 1}`,
              fileName: f.name,
              r2Key: `temp/uploads/uuid-${i + 1}/${f.name}`,
              uploadUrl: `https://r2.example.com/put-${i + 1}`,
            })),
          };

          return {
            ok: true,
            status: 200,
            json: async () => response,
          } as Response;
        }

        if (url.startsWith('https://r2.example.com/put-')) {
          putCalls.push({
            url,
            headers: init?.headers,
            body: init?.body,
          });
          return {
            ok: true,
            status: 200,
          } as Response;
        }

        if (url.includes('/api/documents')) {
          const commitBody = JSON.parse(init?.body as string);
          const response: DocumentCommitResponse = {
            id: 'testSlug123',
            url: '/p/testSlug123',
            title: commitBody.title,
            editToken: 'pt_edt_0123456789abcdef0123456789abcdef0123456789a',
            modifyToken: 'pt_mod_0123456789abcdef0123456789abcdef0123456789a',
            expiresAt: '2026-11-05T00:00:00.000Z',
            createdAt: '2026-10-29T00:00:00.000Z',
          };

          return {
            ok: true,
            status: 201,
            json: async () => response,
          } as Response;
        }

        return {
          ok: false,
          status: 404,
        } as Response;
      }),
    );

    const progressLogs: PublishProgressInfo[] = [];

    const commitResult = await executePublishPipeline({
      parsedFiles,
      reconciliation,
      parseResult,
      markdownContent: mdContent,
      expiration: '7days',
      allowIncompletePublish: false,
      baseUrl: 'http://localhost:8787',
      onProgress: (p) => {
        progressLogs.push(p);
      },
    });

    expect(commitResult).not.toBeNull();
    expect(commitResult.id).toBe('testSlug123');
    expect(commitResult.url).toBe('/p/testSlug123');
    expect(commitResult.title).toBe('システム仕様書');
    // 本文から参照されないファイルは、非対応の形式でも公開を止めず、署名も求めない。
    expect(signedNames).toHaveLength(3);
    expect(signedNames.some((name) => name.includes('memo'))).toBe(false);
    expect(signedNames.some((name) => name.includes('extra'))).toBe(false);

    expect(progressLogs.some((p) => p.stage === 'optimizing')).toBe(true);
    expect(progressLogs.some((p) => p.stage === 'signing')).toBe(true);
    expect(progressLogs.some((p) => p.stage === 'uploading')).toBe(true);
    expect(progressLogs.some((p) => p.stage === 'committing')).toBe(true);

    const signCall = vi
      .mocked(globalThis.fetch)
      .mock.calls.find((call) => String(call[0]).includes('/api/upload/sign'));
    expect(signCall).toBeDefined();
    const signPayload = JSON.parse(signCall![1]?.body as string);
    expect(signPayload.files.length).toBe(3);
    expect(signPayload.files.map((f: { name: string }) => f.name)).toEqual([
      'arch.png',
      'detail.png',
      'spec.md',
    ]);

    expect(putCalls.length).toBe(3);

    expect(putCalls[0].headers).toEqual({
      'Content-Type': 'image/png',
      'If-None-Match': '*',
    });
    expect(putCalls[1].headers).toEqual({
      'Content-Type': 'image/png',
      'If-None-Match': '*',
    });
    expect(putCalls[2].headers).toEqual({
      'Content-Type': 'text/markdown',
      'If-None-Match': '*',
    });

    const uploadedBlob = putCalls[2].body as Blob;
    const uploadedText = await uploadedBlob.text();
    expect(uploadedText).toContain('/api/assets/temp/uploads/uuid-1/arch.png');
    expect(uploadedText).toContain(
      '/api/assets/temp/uploads/uuid-2/detail.png',
    );
    expect(uploadedText).not.toContain('images/arch.png');
    expect(uploadedText).not.toContain('sub/detail.png');

    const commitCall = vi
      .mocked(globalThis.fetch)
      .mock.calls.find((call) => String(call[0]).includes('/api/documents'));
    expect(commitCall).toBeDefined();
    const commitPayload = JSON.parse(commitCall![1]?.body as string);
    expect(commitPayload.title).toBe('システム仕様書');
    expect(commitPayload.contentR2Key).toBe('temp/uploads/uuid-3/spec.md');
    expect(commitPayload.expiration).toBe('7days');
    expect(commitPayload.attachments.length).toBe(2);
    expect(commitPayload.attachments[0].r2Key).toBe(
      'temp/uploads/uuid-1/arch.png',
    );
    expect(commitPayload.attachments[1].r2Key).toBe(
      'temp/uploads/uuid-2/detail.png',
    );
  });

  it('未解決画像が存在し、allowIncompletePublishがfalseの場合は例外を投げて中断すること', async () => {
    const mdContent = '# テスト\n![存在しない画像](missing.png)';
    const markdownVirtualFile: VirtualFile = {
      file: new File([mdContent], 'test.md', { type: 'text/markdown' }),
      relativePath: 'test.md',
      isSizeExceeded: false,
      isTypeUnsupported: false,
    };

    const parsedFiles: ParsedFiles = {
      markdownFile: markdownVirtualFile,
      assetFiles: new Map(),
      otherMarkdownFiles: [],
      totalSize: 100,
    };

    const parseResult = await parseMarkdown(mdContent);
    const reconciliation = reconcileAssets(parseResult.imageRefs, new Map());
    expect(reconciliation.isComplete).toBe(false);

    await expect(
      executePublishPipeline({
        parsedFiles,
        reconciliation,
        parseResult,
        markdownContent: mdContent,
        expiration: '1day',
        allowIncompletePublish: false,
      }),
    ).rejects.toThrow('未解決の画像が存在します。');
  });

  it('本文から参照される画像が非対応の形式の場合は、署名を求めずに公開を中止。', async () => {
    const mdContent = '# テスト\n![写真](photo.heic)\n';
    const heic: VirtualFile = {
      file: new File(['heic'], 'photo.heic', { type: 'image/heic' }),
      relativePath: 'photo.heic',
      isSizeExceeded: false,
      isTypeUnsupported: true,
    };
    const assetFiles = new Map([[heic.relativePath, heic]]);
    const parseResult = await parseMarkdown(mdContent);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      executePublishPipeline({
        parsedFiles: {
          markdownFile: {
            file: new File([mdContent], 'test.md', { type: 'text/markdown' }),
            relativePath: 'test.md',
            isSizeExceeded: false,
            isTypeUnsupported: false,
          },
          assetFiles,
          otherMarkdownFiles: [],
          totalSize: 0,
        },
        reconciliation: reconcileAssets(parseResult.imageRefs, assetFiles),
        parseResult,
        markdownContent: mdContent,
        expiration: '1day',
      }),
    ).rejects.toThrow('制約違反のファイルが含まれています。');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('照合の後に採用した画像を外した場合は、署名を求めずに、照合が古いことを示して公開を中止。', async () => {
    const mdContent = '# テスト\n![図](a.png)\n';
    const asset = createVirtualFile('a.png');
    const parseResult = await parseMarkdown(mdContent);
    const reconciliation = reconcileAssets(parseResult.imageRefs, [asset]);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      executePublishPipeline({
        parsedFiles: {
          markdownFile: {
            file: new File([mdContent], 'test.md', { type: 'text/markdown' }),
            relativePath: 'test.md',
            isSizeExceeded: false,
            isTypeUnsupported: false,
          },
          assetFiles: new Map(),
          otherMarkdownFiles: [],
          totalSize: 0,
        },
        reconciliation,
        parseResult,
        markdownContent: mdContent,
        expiration: '1day',
      }),
    ).rejects.toThrow('ファイルの照合が最新ではありません。');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  /**
   * 画像 1 枚を参照する Markdown の公開パラメータを組み立てる。
   *
   * @param fileName - `images/` の下に置く画像のファイル名。
   * @param content - 画像の中身。
   * @returns `executePublishPipeline` に渡すパラメータ。
   */
  async function preparePublishWithImage(fileName: string, content: BlobPart) {
    const mdContent = `# 画像\n![画像](images/${fileName})\n`;
    const assetFiles = new Map<string, VirtualFile>([
      [`images/${fileName}`, createVirtualFile(`images/${fileName}`, content)],
    ]);
    const parseResult = await parseMarkdown(mdContent, {
      basePath: 'doc.md',
      fallbackTitle: 'doc',
    });
    return {
      parsedFiles: {
        markdownFile: {
          file: new File([mdContent], 'doc.md', { type: 'text/markdown' }),
          relativePath: 'doc.md',
          isSizeExceeded: false,
          isTypeUnsupported: false,
        },
        assetFiles,
        otherMarkdownFiles: [],
        totalSize: 0,
      } satisfies ParsedFiles,
      reconciliation: reconcileAssets(parseResult.imageRefs, assetFiles),
      parseResult,
      markdownContent: mdContent,
      expiration: '1day' as const,
    };
  }

  it.each([
    {
      fileName: 'anim.webp',
      content: buildWebp({ animated: true, frameSize: 11 * 1024 * 1024 }),
    },
    {
      fileName: 'anim.png',
      content: buildPng({ animated: true, idatSize: 11 * 1024 * 1024 }),
    },
  ])(
    '変換できる環境でも、10MB を超えるアニメーション画像 ($fileName) は再エンコードせず、署名の前にファイル名付きのエラーで中止。',
    async ({ fileName, content }) => {
      const { createImageBitmapMock, restore } =
        mockCanvasEncodingEnvironment();
      vi.stubGlobal('fetch', vi.fn());
      try {
        const params = await preparePublishWithImage(fileName, content);

        await expect(executePublishPipeline(params)).rejects.toThrow(
          `画像「${fileName}」のサイズ(11.00MB)が1ファイルの上限(10MB)を超過しています。`,
        );
        expect(createImageBitmapMock).not.toHaveBeenCalled();
        expect(globalThis.fetch).not.toHaveBeenCalled();
      } finally {
        restore();
      }
    },
  );

  it('原本のメタデータを除去できない画像は、署名の前に ImageMetadataError で中止。', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const params = await preparePublishWithImage('broken.png', 'not-an-image');

    await expect(executePublishPipeline(params)).rejects.toThrow(
      ImageMetadataError,
    );
    await expect(executePublishPipeline(params)).rejects.toThrow(
      '画像「broken.png」',
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('未解決画像が存在しても、allowIncompletePublishがtrueの場合は公開が成功すること', async () => {
    const mdContent = `
# 容認テスト
![存在する画像](images/exists.png)
![存在しない画像](images/missing.png)
`;
    const markdownVirtualFile: VirtualFile = {
      file: new File([mdContent], 'doc.md', { type: 'text/markdown' }),
      relativePath: 'doc.md',
      isSizeExceeded: false,
      isTypeUnsupported: false,
    };

    const assetFiles = new Map<string, VirtualFile>([
      ['images/exists.png', createVirtualFile('images/exists.png')],
    ]);

    const parsedFiles: ParsedFiles = {
      markdownFile: markdownVirtualFile,
      assetFiles,
      otherMarkdownFiles: [],
      totalSize: 500,
    };

    const parseResult = await parseMarkdown(mdContent);
    const reconciliation = reconcileAssets(parseResult.imageRefs, assetFiles);
    expect(reconciliation.isComplete).toBe(false);
    expect(reconciliation.resolved.size).toBe(1);
    expect(reconciliation.missing.length).toBe(1);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/upload/sign')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              files: [
                {
                  fileId: 'uuid-img-1',
                  fileName: 'exists.png',
                  r2Key: 'temp/uploads/uuid-img-1/exists.png',
                  uploadUrl: 'https://r2.example.com/put-1',
                },
                {
                  fileId: 'uuid-md',
                  fileName: 'doc.md',
                  r2Key: 'temp/uploads/uuid-md/doc.md',
                  uploadUrl: 'https://r2.example.com/put-2',
                },
              ],
            }),
          } as Response;
        }
        if (url.startsWith('https://r2.example.com/put-')) {
          return { ok: true, status: 200 } as Response;
        }
        if (url.includes('/api/documents')) {
          return {
            ok: true,
            status: 201,
            json: async () => ({
              id: 'partialSlug',
              url: '/p/partialSlug',
              title: '容認テスト',
              expiresAt: null,
              createdAt: '2026-10-29T00:00:00.000Z',
            }),
          } as Response;
        }
        return { ok: false, status: 404 } as Response;
      }),
    );

    const result = await executePublishPipeline({
      parsedFiles,
      reconciliation,
      parseResult,
      markdownContent: mdContent,
      expiration: 'never',
      allowIncompletePublish: true,
      baseUrl: 'http://localhost:8787',
    });

    expect(result).not.toBeNull();
    expect(result.id).toBe('partialSlug');
  });

  it('公開済みの画像 (/api/assets/...) の参照は、未解決にせず、アップロードもせずにそのまま公開する。', async () => {
    const mdContent = '# 再公開\n\n![公開済み](/api/assets/doc/old.png)\n';
    const parsedFiles: ParsedFiles = {
      markdownFile: {
        file: new File([mdContent], 'doc.md', { type: 'text/markdown' }),
        relativePath: 'doc.md',
        isSizeExceeded: false,
        isTypeUnsupported: false,
      },
      otherMarkdownFiles: [],
      assetFiles: new Map(),
      totalSize: mdContent.length,
    };
    const parseResult = await parseMarkdown(mdContent);
    const reconciliation = reconcileAssets(parseResult.imageRefs, new Map());
    expect(reconciliation.isComplete).toBe(true);

    /** 署名を求めたファイルの名前。 */
    const signedNames: string[] = [];
    /** アップロードした本文。 */
    let uploadedMarkdown: string | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          const body = JSON.parse(init?.body as string) as {
            files: { name: string }[];
          };
          signedNames.push(...body.files.map((file) => file.name));
          return new Response(
            JSON.stringify({
              files: [
                {
                  fileId: 'uuid-md',
                  fileName: 'doc.md',
                  r2Key: 'temp/uploads/uuid-md/doc.md',
                  uploadUrl: 'https://r2.example.com/put-md',
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.startsWith('https://r2.example.com/put-')) {
          uploadedMarkdown = await (init?.body as Blob).text();
          return new Response(null, { status: 200 });
        }
        return new Response(
          JSON.stringify({
            id: 'hostedSlug',
            url: '/p/hostedSlug',
            title: '再公開',
            expiresAt: null,
            createdAt: '2026-12-11T00:00:00.000Z',
          }),
          { status: 201 },
        );
      }),
    );

    await executePublishPipeline({
      parsedFiles,
      reconciliation,
      parseResult,
      markdownContent: mdContent,
      expiration: 'never',
      baseUrl: 'http://localhost:8787',
    });

    expect(signedNames).toEqual(['doc.md']);
    expect(uploadedMarkdown).toBe(mdContent);
  });

  it('R2アップロードが失敗した場合、コミットAPIを呼ばずに例外を投げること', async () => {
    const mdContent = '# エラー検証';
    const markdownVirtualFile: VirtualFile = {
      file: new File([mdContent], 'test.md', { type: 'text/markdown' }),
      relativePath: 'test.md',
      isSizeExceeded: false,
      isTypeUnsupported: false,
    };

    const parsedFiles: ParsedFiles = {
      markdownFile: markdownVirtualFile,
      assetFiles: new Map(),
      otherMarkdownFiles: [],
      totalSize: 100,
    };

    const parseResult = await parseMarkdown(mdContent);
    const reconciliation = reconcileAssets(parseResult.imageRefs, new Map());

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/upload/sign')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              files: [
                {
                  fileId: 'uuid-md',
                  fileName: 'test.md',
                  r2Key: 'temp/uploads/uuid-md/test.md',
                  uploadUrl: 'https://r2.example.com/put-fail',
                },
              ],
            }),
          } as Response;
        }
        if (url.startsWith('https://r2.example.com/put-fail')) {
          return { ok: false, status: 500 } as Response;
        }
        return { ok: false, status: 404 } as Response;
      }),
    );

    await expect(
      executePublishPipeline({
        parsedFiles,
        reconciliation,
        parseResult,
        markdownContent: mdContent,
        expiration: '1day',
        allowIncompletePublish: false,
        baseUrl: 'http://localhost:8787',
      }),
    ).rejects.toThrow();

    const commitCall = vi
      .mocked(globalThis.fetch)
      .mock.calls.find((call) => String(call[0]).includes('/api/documents'));
    expect(commitCall).toBeUndefined();
  });

  describe('resolveFileMimeType の空文字列フォールバック検証', () => {
    it('file.type が空文字列の場合でも拡張子から適切なMIMEタイプを推定すること', () => {
      const pngFile = new File(['dummy'], 'diagram.png', { type: '' });
      expect(resolveFileMimeType(pngFile)).toBe('image/png');

      const jpegFile = new File(['dummy'], 'photo.jpeg', { type: '' });
      expect(resolveFileMimeType(jpegFile)).toBe('image/jpeg');

      const jpgFile = new File(['dummy'], 'photo.jpg', { type: '' });
      expect(resolveFileMimeType(jpgFile)).toBe('image/jpeg');

      const svgFile = new File(['dummy'], 'icon.svg', { type: '' });
      expect(resolveFileMimeType(svgFile)).toBe('image/svg+xml');

      const webpFile = new File(['dummy'], 'banner.webp', { type: '' });
      expect(resolveFileMimeType(webpFile)).toBe('image/webp');

      const gifFile = new File(['dummy'], 'anim.gif', { type: '' });
      expect(resolveFileMimeType(gifFile)).toBe('image/gif');

      const mdFile = new File(['dummy'], 'README.md', { type: '' });
      expect(resolveFileMimeType(mdFile)).toBe('text/markdown');
    });

    it('file.type が正常に設定されている場合はその値を維持すること', () => {
      const pngFile = new File(['dummy'], 'sample.png', { type: 'image/png' });
      expect(resolveFileMimeType(pngFile)).toBe('image/png');
    });

    it('拡張子から判定できない場合は指定されたフォールバック値を使用すること', () => {
      const unknownFile = new File(['dummy'], 'unknown_file', { type: '' });
      expect(resolveFileMimeType(unknownFile, 'image/png')).toBe('image/png');
    });

    it('file.typeが空文字のファイルを含むドキュメントが正常に署名・アップロードされること', async () => {
      const mdContent = '# 空MIMEタイプ検証\n![アイコン](icons/logo.svg)';
      const mdFile = new File([mdContent], 'doc.md', { type: '' });
      const svgFile = new File(['<svg></svg>'], 'logo.svg', { type: '' });

      const markdownVirtualFile: VirtualFile = {
        file: mdFile,
        relativePath: 'doc.md',
        isSizeExceeded: false,
        isTypeUnsupported: false,
      };

      const assetFiles = new Map<string, VirtualFile>([
        [
          'icons/logo.svg',
          {
            file: svgFile,
            relativePath: 'icons/logo.svg',
            isSizeExceeded: false,
            isTypeUnsupported: false,
          },
        ],
      ]);

      const parsedFiles: ParsedFiles = {
        markdownFile: markdownVirtualFile,
        assetFiles,
        otherMarkdownFiles: [],
        totalSize: 100,
      };

      const parseResult = await parseMarkdown(mdContent);
      const reconciliation = reconcileAssets(parseResult.imageRefs, assetFiles);

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
          if (url.includes('/api/upload/sign')) {
            const body = JSON.parse(init?.body as string);
            expect(body.files[0].type).toBe('image/svg+xml');
            expect(body.files[1].type).toBe('text/markdown');

            return {
              ok: true,
              status: 200,
              json: async () => ({
                files: [
                  {
                    fileId: 'svg-uuid',
                    fileName: 'logo.svg',
                    r2Key: 'temp/uploads/svg-uuid/logo.svg',
                    uploadUrl: 'https://r2.example.com/put-svg',
                  },
                  {
                    fileId: 'md-uuid',
                    fileName: 'doc.md',
                    r2Key: 'temp/uploads/md-uuid/doc.md',
                    uploadUrl: 'https://r2.example.com/put-md',
                  },
                ],
              }),
            } as Response;
          }

          if (url.startsWith('https://r2.example.com/put-')) {
            return { ok: true, status: 200 } as Response;
          }

          if (url.includes('/api/documents')) {
            const commitBody = JSON.parse(init?.body as string);
            expect(commitBody.attachments[0].mimeType).toBe('image/svg+xml');

            return {
              ok: true,
              status: 201,
              json: async () => ({
                id: 'svgDocSlug',
                url: '/p/svgDocSlug',
                title: '空MIMEタイプ検証',
                expiresAt: null,
                createdAt: '2026-10-30T00:00:00.000Z',
              }),
            } as Response;
          }

          return { ok: false, status: 404 } as Response;
        }),
      );

      const result = await executePublishPipeline({
        parsedFiles,
        reconciliation,
        parseResult,
        markdownContent: mdContent,
        expiration: 'never',
        baseUrl: 'http://localhost:8787',
      });

      expect(result).not.toBeNull();
      expect(result.id).toBe('svgDocSlug');
    });

    it('Turnstile トークンが指定された場合、パイプラインの署名発行リクエストヘッダーへ正しく伝搬されること。', async () => {
      const mdContent = '# トークン検証ドキュメント\n本文テキスト。';
      const markdownVirtualFile: VirtualFile = {
        file: new File([mdContent], 'doc.md', { type: 'text/markdown' }),
        relativePath: 'doc.md',
        isSizeExceeded: false,
        isTypeUnsupported: false,
      };

      const parsedFiles: ParsedFiles = {
        markdownFile: markdownVirtualFile,
        assetFiles: new Map(),
        otherMarkdownFiles: [],
        totalSize: markdownVirtualFile.file.size,
      };

      const parseResult = await parseMarkdown(mdContent, {
        basePath: 'doc.md',
        fallbackTitle: 'doc',
      });
      const reconciliation = reconcileAssets(
        parseResult.imageRefs,
        parsedFiles.assetFiles,
      );

      let capturedSignHeaders: HeadersInit | undefined;

      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockImplementation(
            async (input: RequestInfo | URL, init?: RequestInit) => {
              const url = String(input);

              if (url.includes('/api/upload/sign')) {
                capturedSignHeaders = init?.headers;
                return {
                  ok: true,
                  status: 200,
                  json: async () => ({
                    files: [
                      {
                        fileId: 'mock-file-1',
                        fileName: 'doc.md',
                        r2Key: 'temp/uploads/mock-file-1/doc.md',
                        uploadUrl: 'https://r2.example.com/put-doc',
                      },
                    ],
                  }),
                } as Response;
              }

              if (url.startsWith('https://r2.example.com/put-')) {
                return { ok: true, status: 200 } as Response;
              }

              if (url.includes('/api/documents')) {
                return {
                  ok: true,
                  status: 201,
                  json: async () => ({
                    id: 'tokenDocSlug',
                    url: '/p/tokenDocSlug',
                    title: 'トークン検証ドキュメント',
                    expiresAt: null,
                    createdAt: '2026-10-30T00:00:00.000Z',
                  }),
                } as Response;
              }

              return { ok: false, status: 404 } as Response;
            },
          ),
      );

      const result = await executePublishPipeline({
        parsedFiles,
        reconciliation,
        parseResult,
        markdownContent: mdContent,
        expiration: 'never',
        turnstileToken: 'test-turnstile-token-value',
        baseUrl: 'http://localhost:8787',
      });

      expect(result.id).toBe('tokenDocSlug');
      expect(capturedSignHeaders).toBeDefined();
      expect(
        (capturedSignHeaders as Record<string, string>)['x-turnstile-token'],
      ).toBe('test-turnstile-token-value');
    });

    it('ブラウザCanvas API対応環境において画像がWebPへ事前圧縮され、Markdown内の参照URLがWebP拡張子へ置換されてコミットされること。', async () => {
      const originalCreateImageBitmap = globalThis.createImageBitmap;
      const originalOffscreenCanvas = globalThis.OffscreenCanvas;

      const mockBitmapClose = vi.fn();
      globalThis.createImageBitmap = vi.fn().mockResolvedValue({
        width: 3840,
        height: 2160,
        close: mockBitmapClose,
      } as unknown as ImageBitmap);

      class MockOffscreenCanvas {
        constructor(
          public width: number,
          public height: number,
        ) {}
        getContext() {
          return { drawImage: vi.fn() };
        }
        convertToBlob = vi
          .fn()
          .mockResolvedValue(
            new Blob(['compressed-webp'], { type: 'image/webp' }),
          );
      }
      globalThis.OffscreenCanvas =
        MockOffscreenCanvas as unknown as typeof OffscreenCanvas;

      try {
        const mdContent = '# 最適化検証\n![写真](images/large-photo.png)';
        const markdownVirtualFile: VirtualFile = {
          file: new File([mdContent], 'test.md', { type: 'text/markdown' }),
          relativePath: 'test.md',
          isSizeExceeded: false,
          isTypeUnsupported: false,
        };

        const assetFiles = new Map<string, VirtualFile>([
          [
            'images/large-photo.png',
            {
              file: new File(
                [buildPng({ idatSize: 200000 })],
                'large-photo.png',
                {
                  type: 'image/png',
                },
              ),
              relativePath: 'images/large-photo.png',
              isSizeExceeded: false,
              isTypeUnsupported: false,
            },
          ],
        ]);

        const parsedFiles: ParsedFiles = {
          markdownFile: markdownVirtualFile,
          assetFiles,
          otherMarkdownFiles: [],
          totalSize: 200000,
        };

        const parseResult = await parseMarkdown(mdContent);
        const reconciliation = reconcileAssets(
          parseResult.imageRefs,
          assetFiles,
        );

        let signedFileName = '';
        let putBodyMime = '';
        let replacedMarkdownText = '';

        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockImplementation(async (url: string, init?: RequestInit) => {
              if (url.includes('/api/upload/sign')) {
                const body = JSON.parse(init?.body as string);
                signedFileName = body.files[0].name;
                return {
                  ok: true,
                  status: 200,
                  json: async () => ({
                    files: [
                      {
                        fileId: 'photo-uuid',
                        fileName: body.files[0].name,
                        r2Key: `exp-7d/uploads/uuid/${body.files[0].name}`,
                        uploadUrl: 'https://r2.example.com/put-photo',
                      },
                      {
                        fileId: 'md-uuid',
                        fileName: 'test.md',
                        r2Key: 'exp-7d/uploads/uuid/test.md',
                        uploadUrl: 'https://r2.example.com/put-md',
                      },
                    ],
                  }),
                } as Response;
              }

              if (url === 'https://r2.example.com/put-photo') {
                putBodyMime = (init?.headers as Record<string, string>)[
                  'Content-Type'
                ];
                return { ok: true, status: 200 } as Response;
              }

              if (url === 'https://r2.example.com/put-md') {
                const bodyBlob = init?.body as Blob;
                replacedMarkdownText = await bodyBlob.text();
                return { ok: true, status: 200 } as Response;
              }

              if (url.includes('/api/documents')) {
                return {
                  ok: true,
                  status: 201,
                  json: async () => ({
                    id: 'webpDoc',
                    url: '/p/webpDoc',
                    title: '最適化検証',
                    editToken: 'token',
                    modifyToken: 'modToken',
                    expiresAt: '2026-11-07T00:00:00.000Z',
                    createdAt: '2026-10-31T00:00:00.000Z',
                  }),
                } as Response;
              }

              return { ok: false, status: 404 } as Response;
            }),
        );

        const progressHistory: string[] = [];
        await executePublishPipeline({
          parsedFiles,
          reconciliation,
          parseResult,
          markdownContent: mdContent,
          expiration: '7days',
          onProgress: (p) => {
            progressHistory.push(p.stage);
          },
        });

        // 最適化後のファイル名が `.webp` に変更されていること。
        expect(signedFileName).toBe('large-photo.webp');
        // R2 PUTヘッダーのMIMEタイプが `image/webp` であること。
        expect(putBodyMime).toBe('image/webp');
        // Markdown本文内の参照URLがWebPのR2パスに置換されていること。
        expect(replacedMarkdownText).toContain(
          '/api/assets/exp-7d/uploads/uuid/large-photo.webp',
        );
        // `optimizing` ステージが通過していること。
        expect(progressHistory).toContain('optimizing');
        expect(mockBitmapClose).toHaveBeenCalled();
      } finally {
        globalThis.createImageBitmap = originalCreateImageBitmap;
        globalThis.OffscreenCanvas = originalOffscreenCanvas;
      }
    });
  });
});

describe('本文の署名で申告する大きさ', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('画像の URL を置換した後の本文の大きさを申告。', async () => {
    const mdContent =
      '# 図の一覧\n\n![図](<images/図 1.png>)\n\n![b](images/b.png "title")\n';
    const markdownVirtualFile: VirtualFile = {
      file: new File([mdContent], 'spec.md', { type: 'text/markdown' }),
      relativePath: 'spec.md',
      isSizeExceeded: false,
      isTypeUnsupported: false,
    };
    const assetFiles = new Map<string, VirtualFile>([
      ['images/図 1.png', createVirtualFile('images/図 1.png')],
      ['images/b.png', createVirtualFile('images/b.png')],
    ]);
    const parseResult = await parseMarkdown(mdContent, {
      basePath: 'spec.md',
      fallbackTitle: 'spec',
    });
    const reconciliation = reconcileAssets(parseResult.imageRefs, assetFiles);
    expect(reconciliation.isComplete).toBe(true);

    /** 署名で申告した本文の大きさ。 */
    let declaredMarkdownSize: number | undefined;
    /** 本文の PUT の URL。 */
    let markdownUploadUrl: string | undefined;
    /** PUT した本体。キーは URL。 */
    const uploadedBodies = new Map<string, Blob>();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          const body = JSON.parse(init?.body as string) as {
            files: { name: string; size: number; type: string }[];
            expiration?: ExpirationPreset;
          };
          const response: UploadSignResponse = {
            files: body.files.map((f, i) => {
              const fileId = crypto.randomUUID();
              const uploadUrl = `https://r2.example.com/put-${i}`;
              if (f.type === 'text/markdown') {
                declaredMarkdownSize = f.size;
                markdownUploadUrl = uploadUrl;
              }
              return {
                fileId,
                fileName: f.name,
                // API と同じ規則でキーを作る。
                r2Key: generateR2Key(fileId, f.name, body.expiration),
                uploadUrl,
              };
            }),
          };
          return Response.json(response);
        }
        if (url.startsWith('https://r2.example.com/')) {
          uploadedBodies.set(url, init?.body as Blob);
          return new Response(null, { status: 200 });
        }
        if (url.includes('/api/documents')) {
          const response: DocumentCommitResponse = {
            id: 'testSlug123',
            url: '/p/testSlug123',
            title: '図の一覧',
            editToken: 'pt_edt_0123456789abcdef0123456789abcdef0123456789a',
            modifyToken: 'pt_mod_0123456789abcdef0123456789abcdef0123456789a',
            expiresAt: null,
            createdAt: '2026-10-29T00:00:00.000Z',
          };
          return Response.json(response, { status: 201 });
        }
        return new Response(null, { status: 404 });
      }),
    );

    await executePublishPipeline({
      parsedFiles: {
        markdownFile: markdownVirtualFile,
        assetFiles,
        otherMarkdownFiles: [],
        totalSize: 0,
      },
      reconciliation,
      parseResult,
      markdownContent: mdContent,
      expiration: 'never',
      baseUrl: 'http://localhost:8787',
    });

    const uploaded = uploadedBodies.get(markdownUploadUrl!)!;
    expect(await uploaded.text()).toContain('/api/assets/permanent/uploads/');
    expect(declaredMarkdownSize).toBe(uploaded.size);
  });
});
