import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  executeUpdatePipeline,
  resolveUpdateExpiration,
  UnresolvedImagesError,
} from '../update';
import {
  ApiError,
  isDocumentModifiedError,
  updateDocument,
} from '../../client';
import {
  buildPng,
  mockCanvasEncodingEnvironment,
} from '../../../../test-utils/imageFixtures';
import { ImageMetadataError } from '../../../storage/imageMetadata';
import type { Image } from 'mdast';
import { visit } from 'unist-util-visit';
import { parseMarkdown } from '../../../markdown';
import { buildImageMarkdown } from '../../../editor/imageMarkdown';
import {
  DOCUMENT_MODIFIED_REASON,
  generateR2Key,
  type DocumentUpdateResponse,
  type ExpirationPreset,
  type UploadSignResponse,
} from '@patto-md/shared';
import { installFetchMock } from '../../../../test-utils/fetch';

describe('ドキュメント更新パイプラインの統合テスト', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('既存アセットを維持しつつ、新規画像と更新後Markdownがアップロードされて更新コミットが完了すること', async () => {
    const documentId = 'test-slug-123';
    const token = 'patto_mod_0123456789abcdef0123456789abcdef';
    const updatedTitle = '更新後タイトル';
    const updatedMarkdown = `
# 更新後タイトル
既存画像:
![既存](/api/assets/existing/old.png)
新規追加画像:
![新規](new-diagram.png)
`;

    const existingAttachments = [
      {
        id: 'att-old-1',
        fileName: 'old.png',
        fileSize: 1024,
        mimeType: 'image/png',
        r2Key: 'existing/old.png',
      },
    ];

    const newFiles = [
      new File([buildPng()], 'new-diagram.png', { type: 'image/png' }),
    ];

    const putCalls: { url: string; headers: unknown; body: unknown }[] = [];
    let updateRequestBody: unknown = null;
    let authHeader: string | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          const body = JSON.parse(init?.body as string) as {
            files: { name: string; size: number; type: string }[];
          };

          const response: UploadSignResponse = {
            files: body.files.map((f, i) => ({
              fileId: `new-uuid-${i + 1}`,
              fileName: f.name,
              r2Key: `temp/uploads/new-uuid-${i + 1}/${f.name}`,
              uploadUrl: `https://r2.example.com/upload/new-uuid-${i + 1}/${f.name}`,
            })),
          };

          return new Response(JSON.stringify(response), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (url.includes('https://r2.example.com/upload/')) {
          putCalls.push({
            url,
            headers: init?.headers,
            body: init?.body,
          });
          return new Response(null, { status: 200 });
        }

        if (url.includes(`/api/documents/${documentId}`)) {
          authHeader = (init?.headers as Record<string, string>)[
            'Authorization'
          ];
          updateRequestBody = JSON.parse(init?.body as string);

          const response: DocumentUpdateResponse = {
            id: documentId,
            url: `https://example.com/p/${documentId}`,
            title: updatedTitle,
            visibility: 'public',
            description: '更新後タイトル',
            expiresAt: '2026-11-01T00:00:00.000Z',
            createdAt: '2026-10-31T00:00:00.000Z',
            updatedAt: '2026-10-31T10:00:00.000Z',
          };

          return new Response(JSON.stringify(response), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        return new Response('Not Found', { status: 404 });
      }),
    );

    const progressStages: string[] = [];
    const result = await executeUpdatePipeline({
      documentId,
      token,
      title: updatedTitle,
      markdownContent: updatedMarkdown,
      existingAttachments,
      newFiles,
      baseUrl: 'https://api.example.com',
      onProgress: (p) => {
        progressStages.push(p.stage);
      },
    });

    expect(result.id).toBe(documentId);
    expect(result.title).toBe(updatedTitle);

    expect(progressStages).toContain('optimizing');
    expect(progressStages).toContain('signing');
    expect(progressStages).toContain('uploading');
    expect(progressStages).toContain('committing');

    // 新規画像1件 + Markdown本文1件 = 合計2件のDirect PUTが実行されたこと。
    expect(putCalls.length).toBe(2);

    // `Authorization: Bearer` ヘッダーが正しく付与されていること。
    expect(authHeader).toBe(`Bearer ${token}`);

    // 更新リクエストボディの検証。
    const req = updateRequestBody as {
      title: string;
      contentR2Key: string;
      attachments: { id: string; fileName: string; r2Key: string }[];
    };
    expect(req.title).toBe(updatedTitle);
    expect(req.contentR2Key).toContain('temp/uploads/');

    // 既存添付ファイルと新規画像が統合されていること(合計2件)。
    expect(req.attachments.length).toBe(2);
    expect(req.attachments[0].fileName).toBe('old.png');
    expect(req.attachments[1].fileName).toBe('new-diagram.png');
  });

  it('編集の元にした版の更新日時を指定した場合は、更新の要求に含めることに成功。', async () => {
    const documentId = 'test-slug-789';
    let updateRequestBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          const response: UploadSignResponse = {
            files: [
              {
                fileId: 'sign-md-2',
                fileName: 'content.md',
                r2Key: 'temp/uploads/sign-md-2/content.md',
                uploadUrl: 'https://r2.example.com/upload/sign-md-2/content.md',
              },
            ],
          };
          return new Response(JSON.stringify(response), { status: 200 });
        }
        if (url.includes('https://r2.example.com/upload/')) {
          return new Response(null, { status: 200 });
        }
        updateRequestBody = JSON.parse(init?.body as string);
        const response: DocumentUpdateResponse = {
          id: documentId,
          url: `https://example.com/p/${documentId}`,
          title: '題',
          visibility: 'public',
          description: null,
          expiresAt: null,
          createdAt: '2026-10-31T00:00:00.000Z',
          updatedAt: '2026-10-31T10:00:00.000Z',
        };
        return new Response(JSON.stringify(response), { status: 200 });
      }),
    );

    await executeUpdatePipeline({
      documentId,
      token: 'patto_edit_0123456789abcdef0123456789abcdef',
      title: '題',
      markdownContent: '# 題\n本文。',
      existingAttachments: [],
      expectedUpdatedAt: '2026-10-31T00:00:00.000Z',
      baseUrl: 'https://api.example.com',
    });

    expect(updateRequestBody).toMatchObject({
      expectedUpdatedAt: '2026-10-31T00:00:00.000Z',
    });
  });

  it('編集の元にした版の更新日時を指定しない場合は、更新の要求に含めないことに成功。', async () => {
    const documentId = 'test-slug-790';
    let updateRequestBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          const response: UploadSignResponse = {
            files: [
              {
                fileId: 'sign-md-3',
                fileName: 'content.md',
                r2Key: 'temp/uploads/sign-md-3/content.md',
                uploadUrl: 'https://r2.example.com/upload/sign-md-3/content.md',
              },
            ],
          };
          return new Response(JSON.stringify(response), { status: 200 });
        }
        if (url.includes('https://r2.example.com/upload/')) {
          return new Response(null, { status: 200 });
        }
        updateRequestBody = JSON.parse(init?.body as string);
        const response: DocumentUpdateResponse = {
          id: documentId,
          url: `https://example.com/p/${documentId}`,
          title: '題',
          visibility: 'public',
          description: null,
          expiresAt: null,
          createdAt: '2026-10-31T00:00:00.000Z',
          updatedAt: '2026-10-31T10:00:00.000Z',
        };
        return new Response(JSON.stringify(response), { status: 200 });
      }),
    );

    await executeUpdatePipeline({
      documentId,
      token: 'patto_edit_0123456789abcdef0123456789abcdef',
      title: '題',
      markdownContent: '# 題\n本文。',
      existingAttachments: [],
      baseUrl: 'https://api.example.com',
    });

    expect(updateRequestBody).not.toHaveProperty('expectedUpdatedAt');
  });

  it('新規画像なしで本文のみ更新する場合も正常に完了すること', async () => {
    const documentId = 'test-slug-456';
    const token = 'patto_edit_0123456789abcdef0123456789abcdef';
    const updatedTitle = '本文のみ修正';
    const updatedMarkdown = '# 本文のみ修正\nテキストを更新しました。';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, _init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          const response: UploadSignResponse = {
            files: [
              {
                fileId: 'sign-md-1',
                fileName: 'content.md',
                r2Key: 'temp/uploads/sign-md-1/content.md',
                uploadUrl: 'https://r2.example.com/upload/sign-md-1/content.md',
              },
            ],
          };
          return new Response(JSON.stringify(response), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (url.includes('https://r2.example.com/upload/')) {
          return new Response(null, { status: 200 });
        }

        if (url.includes(`/api/documents/${documentId}`)) {
          const response: DocumentUpdateResponse = {
            id: documentId,
            url: `https://example.com/p/${documentId}`,
            title: updatedTitle,
            visibility: 'public',
            description: '本文のみ修正',
            expiresAt: null,
            createdAt: '2026-10-31T00:00:00.000Z',
            updatedAt: '2026-10-31T10:00:00.000Z',
          };
          return new Response(JSON.stringify(response), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        return new Response('Not Found', { status: 404 });
      }),
    );

    const result = await executeUpdatePipeline({
      documentId,
      token,
      title: updatedTitle,
      markdownContent: updatedMarkdown,
      existingAttachments: [],
      newFiles: [],
      baseUrl: 'https://api.example.com',
    });

    expect(result.id).toBe(documentId);
    expect(result.title).toBe(updatedTitle);
  });

  it('タイトルが空の場合はバリデーションエラーをスローすること', async () => {
    await expect(
      executeUpdatePipeline({
        documentId: 'slug-test',
        token: 'token',
        title: '   ',
        markdownContent: '# テスト本文',
        existingAttachments: [],
      }),
    ).rejects.toThrow('タイトルが入力されていません。');
  });

  it('本文が空の場合はバリデーションエラーをスローすること', async () => {
    await expect(
      executeUpdatePipeline({
        documentId: 'slug-test',
        token: 'token',
        title: 'タイトル',
        markdownContent: '   ',
        existingAttachments: [],
      }),
    ).rejects.toThrow('Markdown本文が入力されていません。');
  });

  it('未解決の新規画像がありallowIncompletePublishがfalseの場合はエラーをスローすること', async () => {
    const mdContent = '# テスト\n![存在しない画像](missing.png)';

    await expect(
      executeUpdatePipeline({
        documentId: 'slug-test',
        token: 'token',
        title: 'タイトル',
        markdownContent: mdContent,
        existingAttachments: [],
        newFiles: [],
        allowIncompletePublish: false,
      }),
    ).rejects.toThrow('未解決の新規追加画像が存在します。');
  });

  it('未解決の画像があれば、署名を求めずに、未解決のパスを持つ UnresolvedImagesError で中止。', async () => {
    const fetchMock = installFetchMock();

    const error = await executeUpdatePipeline({
      documentId: 'slug-test',
      token: 'token',
      title: 'タイトル',
      markdownContent:
        '# テスト\n![a](img/a.png)\n\n![b](img/b.png)\n\n![a](img/a.png)\n',
      existingAttachments: [],
      newFiles: [],
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnresolvedImagesError);
    expect((error as UnresolvedImagesError).missingPaths).toEqual([
      'img/a.png',
      'img/b.png',
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('未解決のまま保存することを許可したパスだけが未解決なら、保存する。', async () => {
    const documentId = 'slug-allowed';
    /** 署名を求めたファイルの名前。 */
    const signedNames: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          const body = JSON.parse(init?.body as string) as {
            files: { name: string }[];
          };
          signedNames.push(...body.files.map((file) => file.name));
          const response: UploadSignResponse = {
            files: [
              {
                fileId: 'sign-md-1',
                fileName: 'content.md',
                r2Key: 'temp/uploads/sign-md-1/content.md',
                uploadUrl: 'https://r2.example.com/upload/sign-md-1/content.md',
              },
            ],
          };
          return new Response(JSON.stringify(response), { status: 200 });
        }
        if (url.includes('https://r2.example.com/upload/')) {
          return new Response(null, { status: 200 });
        }
        return new Response(JSON.stringify({ id: documentId }), {
          status: 200,
        });
      }),
    );

    await executeUpdatePipeline({
      documentId,
      token: 'token',
      title: 'タイトル',
      markdownContent: '# テスト\n![a](img/a.png)\n',
      existingAttachments: [],
      newFiles: [],
      allowedMissingPaths: new Set(['img/a.png']),
      baseUrl: 'https://api.example.com',
    });

    expect(signedNames).toEqual(['content.md']);
  });

  it('許可していないパスが未解決なら、許可したパスがあっても中止し、未解決のパスをすべて示す。', async () => {
    const error = await executeUpdatePipeline({
      documentId: 'slug-test',
      token: 'token',
      title: 'タイトル',
      markdownContent: '![a](img/a.png)\n\n![b](img/b.png)\n',
      existingAttachments: [],
      newFiles: [],
      allowedMissingPaths: new Set(['img/a.png']),
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnresolvedImagesError);
    expect((error as UnresolvedImagesError).missingPaths).toEqual([
      'img/a.png',
      'img/b.png',
    ]);
  });

  it('許可するパスが空の集合なら、未解決の画像があれば中止。', async () => {
    await expect(
      executeUpdatePipeline({
        documentId: 'slug-test',
        token: 'token',
        title: 'タイトル',
        markdownContent: '![a](img/a.png)\n',
        existingAttachments: [],
        newFiles: [],
        allowedMissingPaths: new Set(),
      }),
    ).rejects.toBeInstanceOf(UnresolvedImagesError);
  });

  it.each([
    'my [図] (1).png',
    'fig#1.png',
    'what?.png',
    'a%20b.png',
    '100%.png',
    'a:b.png',
    ' a:b.png',
    'x*y*.png',
    'a&amp;b.png',
    '~a~.png',
    '$x$.png',
  ])(
    '編集画面で挿入した %s の画像の記法は、保存時に追加した画像に解決し、配信パスへ置き換わる。',
    async (fileName) => {
      const documentId = 'slug-insert';
      /** 署名を求めたファイルの数。 */
      let signedCount = 0;
      /** アップロードした本文。 */
      let uploadedMarkdown: string | null = null;
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
          if (url.includes('/api/upload/sign')) {
            const body = JSON.parse(init?.body as string) as {
              files: { name: string }[];
            };
            signedCount = body.files.length;
            const response: UploadSignResponse = {
              files: body.files.map((file, index) => ({
                fileId: `sign-${index + 1}`,
                fileName: file.name,
                r2Key: `temp/uploads/sign-${index + 1}/${file.name}`,
                uploadUrl: `https://r2.example.com/upload/sign-${index + 1}`,
              })),
            };
            return new Response(JSON.stringify(response), { status: 200 });
          }
          if (url.includes('https://r2.example.com/upload/')) {
            if (
              init?.body instanceof Blob &&
              init.body.type.startsWith('text/markdown')
            ) {
              uploadedMarkdown = await init.body.text();
            }
            return new Response(null, { status: 200 });
          }
          return new Response(JSON.stringify({ id: documentId }), {
            status: 200,
          });
        }),
      );

      await executeUpdatePipeline({
        documentId,
        token: 'token',
        title: 'タイトル',
        markdownContent: `本文\n\n${buildImageMarkdown(fileName)}\n`,
        existingAttachments: [],
        newFiles: [new File([buildPng()], fileName, { type: 'image/png' })],
        baseUrl: 'https://api.example.com',
      });

      // 追加した画像 1 件と本文に署名を求める。
      expect(signedCount).toBe(2);
      // 置き換えた参照は公開済みの画像の配信パスになり、照合の対象から外れるため、構文木の画像を見る。
      const parsed = await parseMarkdown(uploadedMarkdown ?? '');
      const images: Image[] = [];
      visit(parsed.ast, 'image', (node: Image) => {
        images.push(node);
      });
      expect(images.map((image) => image.alt)).toEqual([fileName]);
      expect(images[0].url).toMatch(/^\/api\/assets\/temp\/uploads\/sign-1\//);
      expect(parsed.hostedAssetUrls).toEqual([images[0].url]);
    },
  );

  it('添付ファイルの合計サイズが30MBを超過している場合はバリデーションエラーをスローすること', async () => {
    await expect(
      executeUpdatePipeline({
        documentId: 'slug-test',
        token: 'token',
        title: 'タイトル',
        markdownContent: '# テスト本文',
        existingAttachments: [
          {
            id: 'att-1',
            fileName: 'large.png',
            fileSize: 31 * 1024 * 1024,
            mimeType: 'image/png',
            r2Key: 'temp/large.png',
          },
        ],
      }),
    ).rejects.toThrow('添付ファイルの合計サイズが上限(30MB)を超過しています。');
  });

  it('参照していない新しい画像は、生サイズの合計の上限を超えていても、大きさではなく未参照として中止。', async () => {
    const unused = new File([buildPng()], 'huge.png', { type: 'image/png' });
    Object.defineProperty(unused, 'size', { value: 101 * 1024 * 1024 });

    await expect(
      executeUpdatePipeline({
        documentId: 'slug-test',
        token: 'token',
        title: 'タイトル',
        markdownContent: '# テスト本文',
        existingAttachments: [],
        newFiles: [unused],
      }),
    ).rejects.toMatchObject({
      name: 'UnreferencedImagesError',
      fileNames: ['huge.png'],
    });
  });

  it('新しい画像の原本の合計が30MBを超えていても、圧縮後の合計が上限内なら、署名の要求まで進む。', async () => {
    const { restore } = mockCanvasEncodingEnvironment();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const names = ['a.png', 'b.png', 'c.png', 'd.png'];

    try {
      await expect(
        executeUpdatePipeline({
          documentId: 'slug-test',
          token: 'token',
          title: 'タイトル',
          markdownContent: names.map((name) => `![図](${name})`).join('\n'),
          existingAttachments: [],
          newFiles: names.map(
            (name) =>
              new File([buildPng({ idatSize: 8 * 1024 * 1024 })], name, {
                type: 'image/png',
              }),
          ),
        }),
      ).rejects.toThrow();

      const signCall = fetchMock.mock.calls.find(([url]) =>
        String(url).includes('/api/upload/sign'),
      );
      expect(signCall).toBeDefined();
    } finally {
      restore();
    }
  });

  it('原本のメタデータを除去できない画像は、署名の前に ImageMetadataError で中止。', async () => {
    vi.stubGlobal('fetch', vi.fn());

    await expect(
      executeUpdatePipeline({
        documentId: 'slug-test',
        token: 'token',
        title: 'タイトル',
        markdownContent: '# テスト\n![壊れた画像](broken.png)',
        existingAttachments: [],
        newFiles: [
          new File(['not-an-image'], 'broken.png', { type: 'image/png' }),
        ],
      }),
    ).rejects.toThrow(ImageMetadataError);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('本文から参照していない新しい画像がある場合は、署名の前にファイル名を添えて中止。', async () => {
    vi.stubGlobal('fetch', vi.fn());

    await expect(
      executeUpdatePipeline({
        documentId: 'slug-test',
        token: 'token',
        title: 'タイトル',
        markdownContent: '# テスト\n![使う画像](used.png)',
        existingAttachments: [],
        newFiles: [
          new File([buildPng()], 'used.png', { type: 'image/png' }),
          new File([buildPng()], 'unused.png', { type: 'image/png' }),
        ],
      }),
    ).rejects.toMatchObject({
      name: 'UnreferencedImagesError',
      fileNames: ['unused.png'],
    });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('変換できる環境でも、10MB を超える APNG は再エンコードせず、署名の前にファイル名付きのエラーで中止。', async () => {
    const { createImageBitmapMock, restore } = mockCanvasEncodingEnvironment();
    vi.stubGlobal('fetch', vi.fn());
    try {
      await expect(
        executeUpdatePipeline({
          documentId: 'slug-test',
          token: 'token',
          title: 'タイトル',
          markdownContent: '# テスト\n![動き](anim.png)',
          existingAttachments: [],
          newFiles: [
            new File(
              [buildPng({ animated: true, idatSize: 11 * 1024 * 1024 })],
              'anim.png',
              { type: 'image/png' },
            ),
          ],
        }),
      ).rejects.toThrow(
        '画像「anim.png」のサイズ(11.00MB)が1ファイルの上限(10MB)を超過しています。',
      );
      expect(createImageBitmapMock).not.toHaveBeenCalled();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});

describe('updateDocument クライアントAPI関数の検証', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('APIエラー発生時にステータスコードとメッセージを保持したApiErrorをスローすること', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: { message: '更新権限がありません。' },
          }),
          {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      ),
    );

    await expect(
      updateDocument(
        'test-id',
        {
          title: 'テスト',
          contentR2Key: 'test.md',
          attachments: [],
        },
        'invalid-token',
        'https://api.example.com',
      ),
    ).rejects.toThrow('更新権限がありません。');
  });
});

describe('更新の統合の要否の判定 (`isDocumentModifiedError`)', () => {
  it('編集の元にした版の後の更新による 409 は、統合が要ると判定することに成功。', () => {
    const error = new ApiError('更新されています。', 409, {
      reason: DOCUMENT_MODIFIED_REASON,
    });

    expect(isDocumentModifiedError(error)).toBe(true);
  });

  it('理由の無い 409、他の状態、他の種類のエラーは、統合が要らないと判定することに成功。', () => {
    expect(isDocumentModifiedError(new ApiError('競合。', 409))).toBe(false);
    expect(
      isDocumentModifiedError(new ApiError('競合。', 409, { reason: 'other' })),
    ).toBe(false);
    expect(
      isDocumentModifiedError(
        new ApiError('権限なし。', 403, { reason: DOCUMENT_MODIFIED_REASON }),
      ),
    ).toBe(false);
    expect(isDocumentModifiedError(new Error('失敗。'))).toBe(false);
    expect(isDocumentModifiedError(null)).toBe(false);
  });

  it('更新の応答の 409 から、統合が要る断りを読み取ることに成功。', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              message: '更新されています。',
              details: { reason: DOCUMENT_MODIFIED_REASON },
            },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    const error = await updateDocument(
      'test-id',
      { title: 'T', contentR2Key: 'k.md', attachments: [] },
      'token',
      'https://api.example.com',
    ).catch((caught: unknown) => caught);

    expect(isDocumentModifiedError(error)).toBe(true);
  });
});

describe('resolveUpdateExpiration 有効期限判定関数の検証', () => {
  it('明示的な指定がある場合は最優先でその値を返すこと', () => {
    const result = resolveUpdateExpiration({
      explicitExpiration: '30days',
      existingAttachments: [
        {
          id: '1',
          fileName: 'img.png',
          fileSize: 100,
          mimeType: 'image/png',
          r2Key: 'exp-1d/uploads/uuid/img.png',
        },
      ],
      expiresAt: null,
    });
    expect(result).toBe('30days');
  });

  it('既存添付ファイルがある場合はそのキーのプレフィックスから判定すること', () => {
    expect(
      resolveUpdateExpiration({
        existingAttachments: [
          {
            id: '1',
            fileName: 'img.png',
            fileSize: 100,
            mimeType: 'image/png',
            r2Key: 'exp-1d/uploads/uuid/img.png',
          },
        ],
      }),
    ).toBe('1day');

    expect(
      resolveUpdateExpiration({
        existingAttachments: [
          {
            id: '2',
            fileName: 'img.png',
            fileSize: 100,
            mimeType: 'image/png',
            r2Key: 'exp-7d/uploads/uuid/img.png',
          },
        ],
      }),
    ).toBe('7days');

    expect(
      resolveUpdateExpiration({
        existingAttachments: [
          {
            id: '3',
            fileName: 'img.png',
            fileSize: 100,
            mimeType: 'image/png',
            r2Key: 'exp-30d/uploads/uuid/img.png',
          },
        ],
      }),
    ).toBe('30days');

    expect(
      resolveUpdateExpiration({
        existingAttachments: [
          {
            id: '4',
            fileName: 'img.png',
            fileSize: 100,
            mimeType: 'image/png',
            r2Key: 'permanent/uploads/uuid/img.png',
          },
        ],
      }),
    ).toBe('never');
  });

  it('既存添付ファイルがなく expiresAt が null の場合は never を返すこと', () => {
    const result = resolveUpdateExpiration({
      existingAttachments: [],
      expiresAt: null,
      createdAt: '2026-10-31T00:00:00.000Z',
    });
    expect(result).toBe('never');
  });

  it('既存添付ファイルがなく expiresAt と createdAt の差分からプリセットを判定すること', () => {
    // 1日 (24時間)
    expect(
      resolveUpdateExpiration({
        existingAttachments: [],
        createdAt: '2026-10-31T00:00:00.000Z',
        expiresAt: '2026-11-01T00:00:00.000Z',
      }),
    ).toBe('1day');

    // 7日
    expect(
      resolveUpdateExpiration({
        existingAttachments: [],
        createdAt: '2026-10-31T00:00:00.000Z',
        expiresAt: '2026-11-07T00:00:00.000Z',
      }),
    ).toBe('7days');

    // 30日
    expect(
      resolveUpdateExpiration({
        existingAttachments: [],
        createdAt: '2026-10-31T00:00:00.000Z',
        expiresAt: '2026-11-30T00:00:00.000Z',
      }),
    ).toBe('30days');
  });

  it('有効期限の判定材料がない場合は undefined を返すこと', () => {
    expect(resolveUpdateExpiration({})).toBeUndefined();
    expect(
      resolveUpdateExpiration({
        existingAttachments: [
          {
            id: 'legacy',
            fileName: 'img.png',
            fileSize: 100,
            mimeType: 'image/png',
            r2Key: 'temp/uploads/uuid/img.png',
          },
        ],
      }),
    ).toBeUndefined();
  });

  it('Canvas APIモック環境下で新規追加画像がWebPへ圧縮され、更新コミットされること。', async () => {
    const originalCreateImageBitmap = globalThis.createImageBitmap;
    const originalOffscreenCanvas = globalThis.OffscreenCanvas;

    const mockBitmapClose = vi.fn();
    globalThis.createImageBitmap = vi.fn().mockResolvedValue({
      width: 3000,
      height: 2000,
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
          new Blob(['compressed-webp-bytes'], { type: 'image/webp' }),
        );
    }
    globalThis.OffscreenCanvas =
      MockOffscreenCanvas as unknown as typeof OffscreenCanvas;

    try {
      const documentId = 'webp-update-test';
      const token = 'token';
      const newFiles = [
        new File([buildPng({ idatSize: 100000 })], 'screen.png', {
          type: 'image/png',
        }),
      ];

      let signedFileName = '';
      let updateAttachments: unknown[] = [];

      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
          if (url.includes('/api/upload/sign')) {
            const body = JSON.parse(init?.body as string);
            signedFileName = body.files[0].name;
            return new Response(
              JSON.stringify({
                files: [
                  {
                    fileId: 'new-id',
                    fileName: body.files[0].name,
                    r2Key: `exp-7d/uploads/uuid/${body.files[0].name}`,
                    uploadUrl: 'https://r2.example.com/put-new',
                  },
                  {
                    fileId: 'md-id',
                    fileName: 'content.md',
                    r2Key: 'exp-7d/uploads/uuid/content.md',
                    uploadUrl: 'https://r2.example.com/put-md',
                  },
                ],
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }

          if (url.startsWith('https://r2.example.com/put-')) {
            return new Response(null, { status: 200 });
          }

          if (url.includes(`/api/documents/${documentId}`)) {
            const body = JSON.parse(init?.body as string);
            updateAttachments = body.attachments;
            return new Response(
              JSON.stringify({
                id: documentId,
                url: `/p/${documentId}`,
                title: '更新タイトル',
                visibility: 'public',
                description: '更新タイトル',
                expiresAt: '2026-11-07T00:00:00.000Z',
                createdAt: '2026-10-31T00:00:00.000Z',
                updatedAt: '2026-10-31T12:00:00.000Z',
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }

          return new Response('Not Found', { status: 404 });
        }),
      );

      await executeUpdatePipeline({
        documentId,
        token,
        title: '更新タイトル',
        markdownContent: '# 更新\n![画像](screen.png)',
        existingAttachments: [],
        newFiles,
      });

      expect(signedFileName).toBe('screen.webp');
      expect(updateAttachments.length).toBe(1);
      expect((updateAttachments[0] as { fileName: string }).fileName).toBe(
        'screen.webp',
      );
      expect(mockBitmapClose).toHaveBeenCalled();
    } finally {
      globalThis.createImageBitmap = originalCreateImageBitmap;
      globalThis.OffscreenCanvas = originalOffscreenCanvas;
    }
  });
});

describe('更新で本文の署名に申告する大きさ', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('新しい画像の URL を置換した後の本文の大きさを申告。', async () => {
    const documentId = 'test-slug-123';
    const markdownContent =
      '# 更新\n\n![既存](/api/assets/exp-30d/uploads/old/old.png)\n\n![新規](<新しい 図.png>)\n';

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
              const uploadUrl = `https://r2.example.com/upload/${i}`;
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
        if (url.startsWith('https://r2.example.com/upload/')) {
          uploadedBodies.set(url, init?.body as Blob);
          return new Response(null, { status: 200 });
        }
        if (url.includes(`/api/documents/${documentId}`)) {
          const response: DocumentUpdateResponse = {
            id: documentId,
            url: `https://example.com/p/${documentId}`,
            title: '更新',
            visibility: 'public',
            description: '更新',
            expiresAt: '2026-11-01T00:00:00.000Z',
            createdAt: '2026-10-31T00:00:00.000Z',
            updatedAt: '2026-10-31T10:00:00.000Z',
          };
          return Response.json(response);
        }
        return new Response(null, { status: 404 });
      }),
    );

    await executeUpdatePipeline({
      documentId,
      token: 'patto_mod_0123456789abcdef0123456789abcdef',
      title: '更新',
      markdownContent,
      existingAttachments: [
        {
          id: 'att-old-1',
          fileName: 'old.png',
          fileSize: 1024,
          mimeType: 'image/png',
          r2Key: 'exp-30d/uploads/old/old.png',
        },
      ],
      newFiles: [
        new File([buildPng()], '新しい 図.png', { type: 'image/png' }),
      ],
      baseUrl: 'http://localhost:8787',
    });

    const uploaded = uploadedBodies.get(markdownUploadUrl!)!;
    expect(await uploaded.text()).toContain('/api/assets/exp-30d/uploads/');
    expect(declaredMarkdownSize).toBe(uploaded.size);
  });
});

describe('無期限の文書の更新の署名', () => {
  const documentId = 'AbCdEf123456';
  /** 実在する形式 (`pt_mod_` と 43 文字) の更新用のトークン。 */
  const token = `pt_mod_${'a'.repeat(43)}`;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** 本文だけを更新し、署名の要求のヘッダーと本体を返す。 */
  const updateAndCaptureSign = async (
    timing: Pick<
      Parameters<typeof executeUpdatePipeline>[0],
      'expiresAt' | 'createdAt'
    >,
    updateToken: string | null = token,
  ) => {
    let signInit: RequestInit | undefined;
    let updateInit: RequestInit | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.includes('/api/upload/sign')) {
          signInit = init;
          const body = JSON.parse(init?.body as string) as {
            files: { name: string }[];
            expiration?: ExpirationPreset;
          };
          const response: UploadSignResponse = {
            files: body.files.map((f, i) => {
              const fileId = crypto.randomUUID();
              return {
                fileId,
                fileName: f.name,
                r2Key: generateR2Key(fileId, f.name, body.expiration),
                uploadUrl: `https://r2.example.com/upload/${i}`,
              };
            }),
          };
          return Response.json(response);
        }
        if (url.startsWith('https://r2.example.com/upload/')) {
          return new Response(null, { status: 200 });
        }
        if (url.includes(`/api/documents/${documentId}`)) {
          updateInit = init;
          const response: DocumentUpdateResponse = {
            id: documentId,
            url: `https://example.com/p/${documentId}`,
            title: '更新',
            visibility: 'public',
            description: '更新',
            expiresAt: timing.expiresAt ?? null,
            createdAt: '2026-10-31T00:00:00.000Z',
            updatedAt: '2026-10-31T10:00:00.000Z',
          };
          return Response.json(response);
        }
        return new Response(null, { status: 404 });
      }),
    );

    await executeUpdatePipeline({
      documentId,
      token: updateToken ?? undefined,
      title: '更新',
      markdownContent: '# 更新\n',
      existingAttachments: [],
      baseUrl: 'http://localhost:8787',
      ...timing,
    });

    return {
      updateInit,
      headers: signInit?.headers as Record<string, string>,
      body: JSON.parse(signInit?.body as string) as {
        expiration?: ExpirationPreset;
        documentId?: string;
      },
    };
  };

  // ログインしていない共同編集者でも、トークンで無期限の文書を更新できるようにする。
  it('無期限の文書は、文書の ID とトークンを付けて無期限の署名を要求。', async () => {
    const { headers, body } = await updateAndCaptureSign({ expiresAt: null });

    expect(body.expiration).toBe('never');
    expect(body.documentId).toBe(documentId);
    expect(headers.Authorization).toBe(`Bearer ${token}`);
  });

  // トークンを持たないログイン中の所有者は、セッションの Cookie で署名と更新を認可される。
  it('トークンが無い場合は、文書の ID もトークンも付けずに署名と更新を要求し、Cookie を送る。', async () => {
    const { headers, body, updateInit } = await updateAndCaptureSign(
      { expiresAt: null },
      null,
    );

    expect(body.expiration).toBe('never');
    expect(body.documentId).toBeUndefined();
    expect(headers.Authorization).toBeUndefined();
    expect(updateInit?.credentials).toBe('include');
    expect(
      (updateInit?.headers as Record<string, string>).Authorization,
    ).toBeUndefined();
  });

  // 匿名の作成を禁止するサイトでは、署名の要求が既存の文書の更新だと分かる必要がある。
  it('有期の文書も、文書の ID とトークンを付けて署名を要求。', async () => {
    const { headers, body } = await updateAndCaptureSign({
      createdAt: '2026-10-31T00:00:00.000Z',
      expiresAt: '2026-11-07T00:00:00.000Z',
    });

    expect(body.expiration).toBe('7days');
    expect(body.documentId).toBe(documentId);
    expect(headers.Authorization).toBe(`Bearer ${token}`);
  });

  it('有期の文書でも、トークンが無い場合は、文書の ID もトークンも付けずに署名を要求。', async () => {
    const { headers, body } = await updateAndCaptureSign(
      {
        createdAt: '2026-10-31T00:00:00.000Z',
        expiresAt: '2026-11-07T00:00:00.000Z',
      },
      null,
    );

    expect(body.documentId).toBeUndefined();
    expect(headers.Authorization).toBeUndefined();
  });
});
