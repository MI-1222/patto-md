import {
  MAX_TITLE_LENGTH,
  OGP_IMAGE_PROTECTED_MESSAGE,
  type DocumentCommitResponse,
  type DocumentUpdateResponse,
  type UploadSignResponse,
} from '@patto-md/shared';
import { parseMarkdown } from '@patto-md/shared/markdown';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedFiles } from '../../../components/dropzone/types';
import { reconcileAssets } from '../../markdown/reconcile';
import { generateOgpImage } from '../../ogp/image';
import { isOgpImageRejectedError } from '../ogpImage';
import { ApiError } from '../client';
import { executePublishPipeline } from '../publish';
import { executeUpdatePipeline } from '../update';

vi.mock('../../ogp/image', () => ({ generateOgpImage: vi.fn() }));

/** 生成した画像の代わりに返す、指定の大きさの PNG。 */
const OGP_BLOB = new Blob([new Uint8Array(2048)], { type: 'image/png' });

/** 画像の署名と送信先。 */
const OGP_UPLOAD_URL = 'https://r2.example.com/put-ogp';

/** サーバーの代わりに、通信を記録して応答する。 */
interface FakeServer {
  /** 署名の要求の本文。 */
  signBodies: Array<{ files: unknown[]; ogpImage?: unknown }>;
  /** 登録または更新の要求の本文。 */
  commitBodies: Array<Record<string, unknown>>;
  /** 送信を始めた URL。 */
  puts: string[];
  /** 画像の送信を止めている場合に、続きを進める。 */
  releaseOgpUpload: () => void;
}

/**
 * fetch を差し替える。
 *
 * @param options.commitFailures - 登録または更新の要求に、順に返す失敗の応答。使い切ると成功を返す。
 * @param options.ogpUploadFails - 画像の送信を失敗させる。
 * @param options.withOgpSign - 署名の応答に画像の分を含める。
 */
function installFakeServer(
  options: {
    commitFailures?: Array<{ status: number; message: string }>;
    ogpUploadFails?: boolean;
    /** 画像の送信を、`releaseOgpUpload` が呼ばれるまで終えない。 */
    holdOgpUpload?: boolean;
    withOgpSign?: boolean;
  } = {},
): FakeServer {
  const { withOgpSign = true } = options;
  const failures = [...(options.commitFailures ?? [])];
  let release: () => void = () => {};
  const server: FakeServer = {
    signBodies: [],
    commitBodies: [],
    puts: [],
    releaseOgpUpload: () => release(),
  };
  globalThis.fetch = vi
    .fn()
    .mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/api/upload/sign')) {
        const body = JSON.parse(init?.body as string) as {
          files: Array<{ name: string }>;
          ogpImage?: unknown;
        };
        server.signBodies.push(body);
        const response: UploadSignResponse = {
          files: body.files.map((file, index) => ({
            fileId: `uuid-${index + 1}`,
            fileName: file.name,
            r2Key: `temp/uploads/uuid-${index + 1}/${file.name}`,
            uploadUrl: `https://r2.example.com/put-${index + 1}`,
          })),
          ...(body.ogpImage && withOgpSign
            ? {
                ogpImage: {
                  fileId: 'uuid-ogp',
                  fileName: 'og.png',
                  r2Key: 'temp/uploads/uuid-ogp/og.png',
                  uploadUrl: OGP_UPLOAD_URL,
                },
              }
            : {}),
        };
        return new Response(JSON.stringify(response), { status: 200 });
      }
      if (url.startsWith('https://r2.example.com/')) {
        server.puts.push(url);
        if (options.holdOgpUpload && url === OGP_UPLOAD_URL) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        if (options.ogpUploadFails && url === OGP_UPLOAD_URL) {
          return new Response(null, { status: 500 });
        }
        return new Response(null, { status: 200 });
      }
      if (url.includes('/api/documents')) {
        server.commitBodies.push(JSON.parse(init?.body as string));
        const failure = failures.shift();
        if (failure) {
          return new Response(
            JSON.stringify({ error: { message: failure.message } }),
            { status: failure.status },
          );
        }
        if (init?.method === 'PUT') {
          const response: DocumentUpdateResponse = {
            id: 'doc1',
            url: '/p/doc1',
            title: 't',
            visibility: 'public',
            description: null,
            expiresAt: '2026-11-01T00:00:00.000Z',
            createdAt: '2026-10-31T00:00:00.000Z',
            updatedAt: '2026-10-31T10:00:00.000Z',
          };
          return new Response(JSON.stringify(response), { status: 200 });
        }
        const response: DocumentCommitResponse = {
          id: 'doc1',
          url: '/p/doc1',
          title: 't',
          editToken: 'pt_edt_0123456789abcdef0123456789abcdef0123456789a',
          modifyToken: 'pt_mod_0123456789abcdef0123456789abcdef0123456789a',
          expiresAt: '2026-11-05T00:00:00.000Z',
          createdAt: '2026-10-29T00:00:00.000Z',
        };
        return new Response(JSON.stringify(response), { status: 201 });
      }
      return new Response('Not Found', { status: 404 });
    });
  return server;
}

const MARKDOWN = '# 公開する文書\n\n本文の説明。\n';

/** 画像を含まない文書を公開する。 */
async function publish(
  options: {
    visibility?: 'public' | 'protected';
    ogpImageAllowed?: boolean;
  } = {},
) {
  const markdownFile = {
    file: new File([MARKDOWN], 'doc.md', { type: 'text/markdown' }),
    relativePath: 'doc.md',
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
    basePath: 'doc.md',
    fallbackTitle: 'doc',
  });
  return executePublishPipeline({
    parsedFiles,
    reconciliation: reconcileAssets(parseResult.imageRefs, new Map()),
    parseResult,
    markdownContent: MARKDOWN,
    expiration: '7days',
    visibility: options.visibility,
    passcode: options.visibility === 'protected' ? 'abcd1234' : undefined,
    ogpImageAllowed: options.ogpImageAllowed,
    baseUrl: 'http://localhost:8787',
  });
}

/** 画像を含まない文書を更新する。 */
function update(options: { ogpImageAllowed?: boolean } = {}) {
  return executeUpdatePipeline({
    documentId: 'doc1',
    token: 'patto_mod_0123456789abcdef0123456789abcdef',
    title: '更新後の題名',
    markdownContent: '# 更新後の題名\n\n更新後の本文。\n',
    existingAttachments: [],
    ogpImageAllowed: options.ogpImageAllowed,
    expectedUpdatedAt: '2026-10-31T00:00:00.000Z',
    baseUrl: 'http://localhost:8787',
  });
}

describe('公開のパイプラインと OGP 画像', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.mocked(generateOgpImage).mockReset();
    vi.mocked(generateOgpImage).mockResolvedValue(OGP_BLOB);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('題名と説明から画像を生成し、署名、送信、登録の順に画像を含めること。', async () => {
    const server = installFakeServer();

    await publish();

    expect(generateOgpImage).toHaveBeenCalledWith({
      title: '公開する文書',
      description: expect.stringContaining('本文の説明'),
    });
    expect(server.signBodies[0].ogpImage).toEqual({
      name: 'og.png',
      size: 2048,
      type: 'image/png',
    });
    expect(server.puts).toContain(OGP_UPLOAD_URL);
    expect(server.commitBodies[0].ogpImage).toEqual({
      r2Key: 'temp/uploads/uuid-ogp/og.png',
      fileSize: 2048,
    });
  });

  it('パスコード保護の文書では、画像を生成せず、署名にも登録にも含めないこと。', async () => {
    const server = installFakeServer();

    await publish({ visibility: 'protected' });

    expect(generateOgpImage).not.toHaveBeenCalled();
    expect(server.signBodies[0].ogpImage).toBeUndefined();
    expect(server.commitBodies[0].ogpImage).toBeUndefined();
  });

  it('保護のフォルダへ投稿する場合は、画像を生成せず、署名にも登録にも含めないこと。', async () => {
    const server = installFakeServer();

    await publish({ ogpImageAllowed: false });

    expect(generateOgpImage).not.toHaveBeenCalled();
    expect(server.signBodies[0].ogpImage).toBeUndefined();
    expect(server.commitBodies).toHaveLength(1);
    expect(server.commitBodies[0].ogpImage).toBeUndefined();
  });

  it('画像を生成できない場合は、画像なしで公開に成功すること。', async () => {
    vi.mocked(generateOgpImage).mockResolvedValue(null);
    const server = installFakeServer();

    const response = await publish();

    expect(response.id).toBe('doc1');
    expect(server.signBodies[0].ogpImage).toBeUndefined();
    expect(server.commitBodies[0].ogpImage).toBeUndefined();
  });

  it('画像の送信に失敗した場合は、画像なしで公開に成功すること。', async () => {
    const server = installFakeServer({ ogpUploadFails: true });

    const response = await publish();

    expect(response.id).toBe('doc1');
    expect(server.commitBodies).toHaveLength(1);
    expect(server.commitBodies[0].ogpImage).toBeUndefined();
  });

  it('署名の応答に画像の分が無い場合は、画像なしで公開に成功すること。', async () => {
    const server = installFakeServer({ withOgpSign: false });

    await publish();

    expect(server.puts).not.toContain(OGP_UPLOAD_URL);
    expect(server.commitBodies[0].ogpImage).toBeUndefined();
  });

  it('保護を理由に画像を断られた場合は、画像なしで登録をやり直すこと。', async () => {
    const server = installFakeServer({
      commitFailures: [{ status: 400, message: OGP_IMAGE_PROTECTED_MESSAGE }],
    });

    const response = await publish();

    expect(response.id).toBe('doc1');
    expect(server.commitBodies).toHaveLength(2);
    expect(server.commitBodies[0].ogpImage).toBeDefined();
    // やり直しの要求は、画像だけが外れ、他の内容は同じ。
    const { ogpImage: _first, ...firstWithoutImage } = server.commitBodies[0];
    expect(server.commitBodies[1]).toEqual(firstWithoutImage);
  });

  it('やり直した登録も失敗した場合は、その失敗を送出すること。', async () => {
    installFakeServer({
      commitFailures: [
        { status: 400, message: OGP_IMAGE_PROTECTED_MESSAGE },
        { status: 500, message: '二度目の失敗。' },
      ],
    });

    await expect(publish()).rejects.toThrow('二度目の失敗。');
  });

  it('画像を付けていない登録で保護の文言が返っても、やり直さず送出すること。', async () => {
    vi.mocked(generateOgpImage).mockResolvedValue(null);
    const server = installFakeServer({
      commitFailures: [{ status: 400, message: OGP_IMAGE_PROTECTED_MESSAGE }],
    });

    await expect(publish()).rejects.toThrow(OGP_IMAGE_PROTECTED_MESSAGE);
    expect(server.commitBodies).toHaveLength(1);
  });

  it('画像の送信が終わらない間にも、本体の送信を始めること。', async () => {
    const server = installFakeServer({ holdOgpUpload: true });

    const done = publish();
    // 画像の送信を止めたまま、本体の送信が始まるまで待つ。
    await vi.waitFor(() => {
      expect(server.puts).toContain(OGP_UPLOAD_URL);
      expect(server.puts.length).toBeGreaterThanOrEqual(2);
    });
    server.releaseOgpUpload();
    await done;

    expect(server.commitBodies[0].ogpImage).toBeDefined();
  });

  it('画像と関係の無い登録の失敗は、やり直さず送出すること。', async () => {
    const server = installFakeServer({
      commitFailures: [{ status: 400, message: '別の理由の拒否。' }],
    });

    await expect(publish()).rejects.toThrow('別の理由の拒否。');
    expect(server.commitBodies).toHaveLength(1);
  });
});

describe('更新のパイプラインと OGP 画像', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.mocked(generateOgpImage).mockReset();
    vi.mocked(generateOgpImage).mockResolvedValue(OGP_BLOB);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('更新後の題名と説明から画像を生成し、更新の要求に含めること。', async () => {
    const server = installFakeServer();

    await update();

    expect(generateOgpImage).toHaveBeenCalledWith({
      title: '更新後の題名',
      description: expect.stringContaining('更新後の本文'),
    });
    expect(server.signBodies[0].ogpImage).toBeDefined();
    expect(server.commitBodies[0].ogpImage).toEqual({
      r2Key: 'temp/uploads/uuid-ogp/og.png',
      fileSize: 2048,
    });
  });

  it('画像を付けられない文書では、画像を生成せず、更新の要求に含めないこと。', async () => {
    const server = installFakeServer();

    await update({ ogpImageAllowed: false });

    expect(generateOgpImage).not.toHaveBeenCalled();
    expect(server.commitBodies[0].ogpImage).toBeUndefined();
  });

  it('画像を生成できない場合と、画像の送信に失敗した場合は、画像なしで更新に成功すること。', async () => {
    vi.mocked(generateOgpImage).mockResolvedValueOnce(null);
    const unavailable = installFakeServer();
    await update();
    expect(unavailable.commitBodies[0].ogpImage).toBeUndefined();

    const failedUpload = installFakeServer({ ogpUploadFails: true });
    await update();
    expect(failedUpload.commitBodies[0].ogpImage).toBeUndefined();
  });

  it('保護を理由に画像を断られた場合は、画像なしで更新をやり直すこと。', async () => {
    const server = installFakeServer({
      commitFailures: [{ status: 400, message: OGP_IMAGE_PROTECTED_MESSAGE }],
    });

    await update();

    expect(server.commitBodies).toHaveLength(2);
    // やり直しの要求は、画像だけが外れ、編集の元にした版の更新日時も含めて同じ。
    const { ogpImage: _first, ...firstWithoutImage } = server.commitBodies[0];
    expect(server.commitBodies[1]).toEqual(firstWithoutImage);
    expect(server.commitBodies[1].expectedUpdatedAt).toBe(
      '2026-10-31T00:00:00.000Z',
    );
  });

  it('画像の送信が終わらない間にも、本体の送信を始めること。', async () => {
    const server = installFakeServer({ holdOgpUpload: true });

    const done = update();
    // 画像の送信を止めたまま、本体の送信が始まるまで待つ。
    await vi.waitFor(() => {
      expect(server.puts).toContain(OGP_UPLOAD_URL);
      expect(server.puts.length).toBeGreaterThanOrEqual(2);
    });
    server.releaseOgpUpload();
    await done;

    expect(server.commitBodies[0].ogpImage).toBeDefined();
  });

  it('やり直した更新も失敗した場合は、その失敗を送出すること。', async () => {
    installFakeServer({
      commitFailures: [
        { status: 400, message: OGP_IMAGE_PROTECTED_MESSAGE },
        { status: 500, message: '二度目の失敗。' },
      ],
    });

    await expect(update()).rejects.toThrow('二度目の失敗。');
  });

  it('画像を付けていない更新で保護の文言が返っても、やり直さず送出すること。', async () => {
    vi.mocked(generateOgpImage).mockResolvedValue(null);
    const server = installFakeServer({
      commitFailures: [{ status: 400, message: OGP_IMAGE_PROTECTED_MESSAGE }],
    });

    await expect(update()).rejects.toThrow(OGP_IMAGE_PROTECTED_MESSAGE);
    expect(server.commitBodies).toHaveLength(1);
  });

  it('題名が上限を超える場合は、登録と同じ長さに切った題名で画像を生成すること。', async () => {
    installFakeServer();

    await executeUpdatePipeline({
      documentId: 'doc1',
      token: 'patto_mod_0123456789abcdef0123456789abcdef',
      title: 'あ'.repeat(MAX_TITLE_LENGTH + 20),
      markdownContent: '本文。\n',
      existingAttachments: [],
      baseUrl: 'http://localhost:8787',
    });

    expect(generateOgpImage).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'あ'.repeat(MAX_TITLE_LENGTH) }),
    );
  });

  it('画像と関係の無い更新の失敗は、やり直さず送出すること。', async () => {
    const server = installFakeServer({
      commitFailures: [{ status: 409, message: '競合の拒否。' }],
    });

    await expect(update()).rejects.toThrow('競合の拒否。');
    expect(server.commitBodies).toHaveLength(1);
  });
});

describe('画像が原因の拒否の判定 (`isOgpImageRejectedError`)', () => {
  it('保護を理由とする 400 の ApiError だけを真とすること。', () => {
    expect(
      isOgpImageRejectedError(new ApiError(OGP_IMAGE_PROTECTED_MESSAGE, 400)),
    ).toBe(true);
    expect(
      isOgpImageRejectedError(new ApiError(OGP_IMAGE_PROTECTED_MESSAGE, 403)),
    ).toBe(false);
    expect(isOgpImageRejectedError(new ApiError('別の理由。', 400))).toBe(
      false,
    );
    expect(
      isOgpImageRejectedError(new Error(OGP_IMAGE_PROTECTED_MESSAGE)),
    ).toBe(false);
  });
});
