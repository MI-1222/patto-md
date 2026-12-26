import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedAsset } from '../../../markdown/reconcile';
import {
  assertCompressedImagesWithinSingleFileLimit,
  compressImagesConcurrently,
  type CompressedImageResult,
} from '../../../storage';
import { parseMarkdown } from '../../../markdown';
import { ApiError, requestUploadSign, uploadToR2 } from '../../client';
import { OGP_IMAGE_PROTECTED_MESSAGE } from '@patto-md/shared';
import {
  buildAssetSignItems,
  buildAttachmentCommits,
  commitWithOgpFallback,
  optimizeAssets,
  signAndUpload,
  type PipelineProgressInfo,
  type SignAndUploadParams,
} from '../steps';

vi.mock('../../client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../client')>()),
  requestUploadSign: vi.fn(),
  uploadToR2: vi.fn(),
}));

vi.mock('../../../storage', () => ({
  assertCompressedImagesWithinSingleFileLimit: vi.fn(),
  compressImagesConcurrently: vi.fn(),
}));

/** 圧縮結果の見本を作る。 */
function compressed(name: string): CompressedImageResult {
  return {
    blob: new Blob(['x']),
    fileName: name,
    mimeType: 'image/webp',
    size: 1,
    originalSize: 10,
    wasCompressed: true,
  };
}

/** 解決済みの画像を作る。 */
function asset(relativePath: string): ResolvedAsset {
  return {
    cleanPath: relativePath,
    file: new File(['abc'], relativePath, { type: 'image/png' }),
    relativePath,
    matchType: 'exact',
    refs: [],
  };
}

describe('公開と更新に共通の工程(src/lib/api/pipeline/steps.ts)', () => {
  beforeEach(() => {
    vi.mocked(compressImagesConcurrently).mockReset();
    vi.mocked(assertCompressedImagesWithinSingleFileLimit).mockReset();
  });

  describe('optimizeAssets', () => {
    it('画像が無い場合は、通知も圧縮もせず空の表を返却。', async () => {
      const onProgress = vi.fn();

      const result = await optimizeAssets([], onProgress);

      expect(result.size).toBe(0);
      expect(onProgress).not.toHaveBeenCalled();
      expect(compressImagesConcurrently).not.toHaveBeenCalled();
      expect(
        assertCompressedImagesWithinSingleFileLimit,
      ).not.toHaveBeenCalled();
    });

    it('相対パスから圧縮結果を引ける表を返却。', async () => {
      const first = compressed('a.webp');
      const second = compressed('b.webp');
      vi.mocked(compressImagesConcurrently).mockResolvedValue([first, second]);
      const assets = [asset('a.png'), asset('dir/b.png')];

      const result = await optimizeAssets(assets);

      expect(result.get('a.png')).toBe(first);
      expect(result.get('dir/b.png')).toBe(second);
      expect(compressImagesConcurrently).toHaveBeenCalledWith(
        assets.map((item) => item.file),
        expect.objectContaining({ concurrency: 2 }),
      );
      expect(assertCompressedImagesWithinSingleFileLimit).toHaveBeenCalledWith([
        first,
        second,
      ]);
    });

    it('開始時に 5%、圧縮の進行に応じて 5〜20% を通知。', async () => {
      vi.mocked(compressImagesConcurrently).mockImplementation(
        async (files, options) => {
          options?.onProgress?.(1, files.length);
          options?.onProgress?.(2, files.length);
          return files.map((file) => compressed(file.name));
        },
      );
      const events: PipelineProgressInfo[] = [];

      await optimizeAssets([asset('a.png'), asset('b.png')], (progress) =>
        events.push(progress),
      );

      expect(events).toEqual([
        {
          stage: 'optimizing',
          current: 0,
          total: 2,
          message: '画像を最適化中 (0/2)...',
          percent: 5,
        },
        {
          stage: 'optimizing',
          current: 1,
          total: 2,
          message: '画像を最適化中 (1/2)...',
          percent: 12,
        },
        {
          stage: 'optimizing',
          current: 2,
          total: 2,
          message: '画像を最適化中 (2/2)...',
          percent: 20,
        },
      ]);
    });

    it('圧縮を始める前に 0 件の進捗を通知し、圧縮の後に上限を検査。', async () => {
      const order: string[] = [];
      vi.mocked(compressImagesConcurrently).mockImplementation(
        async (files) => {
          order.push('compress');
          return files.map((file) => compressed(file.name));
        },
      );
      vi.mocked(assertCompressedImagesWithinSingleFileLimit).mockImplementation(
        () => {
          order.push('assert');
        },
      );

      await optimizeAssets([asset('a.png')], (progress) =>
        order.push(`progress:${progress.current}`),
      );

      expect(order).toEqual(['progress:0', 'compress', 'assert']);
    });

    it('圧縮が失敗した場合は、その例外を送出し、上限を検査しない。', async () => {
      vi.mocked(compressImagesConcurrently).mockRejectedValue(
        new Error('圧縮に失敗'),
      );

      await expect(optimizeAssets([asset('a.png')])).rejects.toThrow(
        '圧縮に失敗',
      );
      expect(
        assertCompressedImagesWithinSingleFileLimit,
      ).not.toHaveBeenCalled();
    });

    it('圧縮後の画像が上限を超える場合は、その例外を送出。', async () => {
      vi.mocked(compressImagesConcurrently).mockResolvedValue([
        compressed('a.webp'),
      ]);
      vi.mocked(assertCompressedImagesWithinSingleFileLimit).mockImplementation(
        () => {
          throw new Error('上限を超過');
        },
      );

      await expect(optimizeAssets([asset('a.png')])).rejects.toThrow(
        '上限を超過',
      );
    });
  });
  describe('buildAssetSignItems', () => {
    it('圧縮した画像は、圧縮後のファイル名、大きさ、MIME タイプを申告。', () => {
      const target = asset('dir/a.png');
      const result = buildAssetSignItems(
        [target],
        new Map([['dir/a.png', compressed('a.webp')]]),
      );

      expect(result).toEqual([{ name: 'a.webp', size: 1, type: 'image/webp' }]);
    });

    it('圧縮の結果を採用しなかった画像は、圧縮結果のファイル名と大きさ、原本の MIME タイプを申告。', () => {
      const target = asset('dir/a.png');
      const result = buildAssetSignItems(
        [target],
        new Map([
          [
            'dir/a.png',
            {
              ...compressed('original-name.png'),
              wasCompressed: false,
              size: 7,
            },
          ],
        ]),
      );

      expect(result).toEqual([
        { name: 'original-name.png', size: 7, type: 'image/png' },
      ]);
    });

    it('圧縮の結果が無い画像は、相対パスの末尾のファイル名と、原本の大きさを申告。', () => {
      const result = buildAssetSignItems([asset('dir/a.png')], new Map());

      expect(result).toEqual([{ name: 'a.png', size: 3, type: 'image/png' }]);
    });

    it('相対パスの末尾が空の場合は、ファイルの名前を申告。', () => {
      const target = asset('dir/');
      target.file = new File(['abc'], 'actual.png', { type: 'image/png' });

      const result = buildAssetSignItems([target], new Map());

      expect(result[0].name).toBe('actual.png');
    });

    it('相対パスの末尾もファイルの名前も空の場合は、既定のファイル名を申告。', () => {
      const target = asset('dir/');
      target.file = new File(['abc'], '', { type: 'image/png' });

      const result = buildAssetSignItems([target], new Map());

      expect(result[0].name).toBe('image');
    });

    it('MIME タイプが空のファイルは、拡張子から補って申告。', () => {
      const target = asset('photo.jpg');
      target.file = new File(['abc'], 'photo.jpg', { type: '' });

      const result = buildAssetSignItems([target], new Map());

      expect(result[0].type).toBe('image/jpeg');
    });

    it('MIME タイプが空で、拡張子からも判定できない場合は、PNG を申告。', () => {
      const target = asset('data.unknown');
      target.file = new File(['abc'], 'data.unknown', { type: '' });

      const result = buildAssetSignItems([target], new Map());

      expect(result[0].type).toBe('image/png');
    });

    it('入力と同じ順に返却。', () => {
      const result = buildAssetSignItems(
        [asset('b.png'), asset('a.png')],
        new Map(),
      );

      expect(result.map((item) => item.name)).toEqual(['b.png', 'a.png']);
    });
  });

  describe('signAndUpload', () => {
    const markdownSignItem = {
      name: 'doc.md',
      size: 20,
      type: 'text/markdown',
    } as const;

    /** 署名の応答の 1 件分を作る。 */
    const signed = (name: string) => ({
      fileId: `id-${name}`,
      fileName: name,
      r2Key: `permanent/uploads/id-${name}/${name}`,
      uploadUrl: `https://r2.test/${name}`,
    });

    /** OGP 画像の準備結果を作る。 */
    const ogpPrepared = () => ({
      blob: new Blob(['ogp']),
      signRequest: { name: 'og.png', size: 3, type: 'image/png' } as const,
    });

    /** 画像 1 枚と、それを参照する本文から、実行の設定を作る。 */
    async function buildParams(
      overrides: Partial<SignAndUploadParams> = {},
    ): Promise<SignAndUploadParams> {
      const markdownContent = '# 題名\n\n![図](a.png)\n';
      const parseResult = await parseMarkdown(markdownContent);
      const target = asset('a.png');
      return {
        assets: [target],
        compressedAssetMap: new Map(),
        assetSignItems: [{ name: 'a.png', size: 3, type: 'image/png' }],
        markdownSignItem,
        markdownContent,
        imageRefs: parseResult.imageRefs,
        resolved: new Map([['a.png', target]]),
        expiration: '7days',
        ogpImage: null,
        ...overrides,
      };
    }

    beforeEach(() => {
      vi.mocked(requestUploadSign).mockReset();
      vi.mocked(uploadToR2).mockReset();
      vi.mocked(uploadToR2).mockResolvedValue(undefined);
      vi.mocked(requestUploadSign).mockResolvedValue({
        files: [signed('a.png'), signed('doc.md')],
      });
    });

    it('画像と本文の署名の要求を、この順に 1 回で送信。', async () => {
      const params = await buildParams({
        turnstileToken: 'ts-token',
        documentAuth: { documentId: 'doc-1', token: 'pt_mod_x' },
        baseUrl: 'https://api.test',
      });

      await signAndUpload(params);

      expect(requestUploadSign).toHaveBeenCalledTimes(1);
      expect(requestUploadSign).toHaveBeenCalledWith(
        [{ name: 'a.png', size: 3, type: 'image/png' }, markdownSignItem],
        'https://api.test',
        'ts-token',
        '7days',
        { documentId: 'doc-1', token: 'pt_mod_x' },
        undefined,
      );
    });

    it('OGP 画像がある場合は、その署名の要求を添える。', async () => {
      const ogpImage = ogpPrepared();

      await signAndUpload(await buildParams({ ogpImage }));

      expect(vi.mocked(requestUploadSign).mock.calls[0][5]).toEqual(
        ogpImage.signRequest,
      );
    });

    it('画像の URL を署名のキーへ置換した本文を、本文の署名先へアップロード。', async () => {
      const result = await signAndUpload(await buildParams());

      expect(result.replacedMarkdown).toContain(
        '/api/assets/permanent/uploads/id-a.png/a.png',
      );
      const markdownCall = vi
        .mocked(uploadToR2)
        .mock.calls.find(([url]) => url === 'https://r2.test/doc.md')!;
      expect(markdownCall[2]).toBe('text/markdown');
      expect(await (markdownCall[1] as Blob).text()).toBe(
        result.replacedMarkdown,
      );
      expect(result.markdownSign.fileName).toBe('doc.md');
      expect(result.assetSignMap.get('a.png')?.fileId).toBe('id-a.png');
      expect(result.totalUploads).toBe(2);
    });

    it('圧縮した画像は、圧縮後の実体と MIME タイプでアップロード。', async () => {
      const compressedResult = compressed('a.webp');
      const params = await buildParams({
        compressedAssetMap: new Map([['a.png', compressedResult]]),
      });

      await signAndUpload(params);

      const assetCall = vi
        .mocked(uploadToR2)
        .mock.calls.find(([url]) => url === 'https://r2.test/a.png')!;
      expect(assetCall[1]).toBe(compressedResult.blob);
      expect(assetCall[2]).toBe('image/webp');
    });

    it('署名、アップロードの開始、各ファイルの完了を、この順に通知。', async () => {
      const events: PipelineProgressInfo[] = [];

      await signAndUpload({
        ...(await buildParams()),
        onProgress: (progress) => events.push(progress),
      });

      expect(events).toEqual([
        {
          stage: 'signing',
          current: 0,
          total: 2,
          message: '署名を発行中...',
          percent: 25,
        },
        {
          stage: 'uploading',
          current: 0,
          total: 2,
          message: 'ファイルをアップロード中 (0/2)...',
          percent: 30,
        },
        {
          stage: 'uploading',
          current: 1,
          total: 2,
          message: 'ファイルをアップロード中 (1/2)...',
          percent: 52,
        },
        {
          stage: 'uploading',
          current: 2,
          total: 2,
          message: 'ファイルをアップロード中 (2/2)...',
          percent: 75,
        },
      ]);
    });

    it('OGP 画像がない場合は、OGP 画像の送信の結果が null。', async () => {
      const result = await signAndUpload(await buildParams());

      await expect(result.ogpUpload).resolves.toBeNull();
    });

    it('OGP 画像を署名先へ送信し、確定の要求に使う内容を返却。', async () => {
      vi.mocked(requestUploadSign).mockResolvedValue({
        files: [signed('a.png'), signed('doc.md')],
        ogpImage: signed('og.png'),
      });

      const result = await signAndUpload(
        await buildParams({ ogpImage: ogpPrepared() }),
      );

      await expect(result.ogpUpload).resolves.toEqual({
        r2Key: 'permanent/uploads/id-og.png/og.png',
        fileSize: 3,
      });
      expect(uploadToR2).toHaveBeenCalledWith(
        'https://r2.test/og.png',
        expect.any(Blob),
        'image/png',
      );
    });

    it('OGP 画像の送信が失敗しても、例外にせず null を返却。', async () => {
      vi.mocked(requestUploadSign).mockResolvedValue({
        files: [signed('a.png'), signed('doc.md')],
        ogpImage: signed('og.png'),
      });
      vi.mocked(uploadToR2).mockImplementation(async (url) => {
        if (String(url).endsWith('og.png')) {
          throw new Error('送信に失敗');
        }
      });

      const result = await signAndUpload(
        await buildParams({ ogpImage: ogpPrepared() }),
      );

      await expect(result.ogpUpload).resolves.toBeNull();
    });

    it('画像が複数ある場合は、署名の応答を要求と同じ順に画像と対応づけ、最後を本文とする。', async () => {
      const first = asset('a.png');
      const second = asset('b.png');
      vi.mocked(requestUploadSign).mockResolvedValue({
        files: [signed('a.png'), signed('b.png'), signed('doc.md')],
      });

      const result = await signAndUpload(
        await buildParams({
          assets: [first, second],
          assetSignItems: [
            { name: 'a.png', size: 3, type: 'image/png' },
            { name: 'b.png', size: 3, type: 'image/png' },
          ],
          resolved: new Map([
            ['a.png', first],
            ['b.png', second],
          ]),
        }),
      );

      expect(result.assetSignMap.get('a.png')?.fileName).toBe('a.png');
      expect(result.assetSignMap.get('b.png')?.fileName).toBe('b.png');
      expect(result.markdownSign.fileName).toBe('doc.md');
      expect(result.totalUploads).toBe(3);
    });

    it('圧縮の結果を採用しなかった画像は、圧縮結果の実体と、原本の MIME タイプでアップロード。', async () => {
      const notAdopted = { ...compressed('a.png'), wasCompressed: false };

      await signAndUpload(
        await buildParams({
          compressedAssetMap: new Map([['a.png', notAdopted]]),
        }),
      );

      const assetCall = vi
        .mocked(uploadToR2)
        .mock.calls.find(([url]) => url === 'https://r2.test/a.png')!;
      expect(assetCall[1]).toBe(notAdopted.blob);
      expect(assetCall[2]).toBe('image/png');
    });

    it('圧縮の結果が無い画像は、原本の実体と MIME タイプでアップロード。', async () => {
      const params = await buildParams();

      await signAndUpload(params);

      const assetCall = vi
        .mocked(uploadToR2)
        .mock.calls.find(([url]) => url === 'https://r2.test/a.png')!;
      expect(assetCall[1]).toBe(params.assets[0].file);
      expect(assetCall[2]).toBe('image/png');
    });

    it('本文の署名の要求の MIME タイプを、本文のアップロードにも使用。', async () => {
      await signAndUpload(
        await buildParams({
          markdownSignItem: { ...markdownSignItem, type: 'text/plain' },
        }),
      );

      const markdownCall = vi
        .mocked(uploadToR2)
        .mock.calls.find(([url]) => url === 'https://r2.test/doc.md')!;
      expect(markdownCall[2]).toBe('text/plain');
    });

    it('すべてのアップロードを、完了を待たずに同時に開始。', async () => {
      const releases: Array<() => void> = [];
      vi.mocked(uploadToR2).mockImplementation(
        () => new Promise<void>((resolve) => releases.push(resolve)),
      );

      const pending = signAndUpload(await buildParams());
      await vi.waitFor(() => expect(uploadToR2).toHaveBeenCalledTimes(2));
      releases.forEach((release) => release());

      await expect(pending).resolves.toMatchObject({ totalUploads: 2 });
    });

    it('OGP 画像の送信を、本体のアップロードの完了を待たずに開始。', async () => {
      vi.mocked(requestUploadSign).mockResolvedValue({
        files: [signed('a.png'), signed('doc.md')],
        ogpImage: signed('og.png'),
      });
      const releases: Array<() => void> = [];
      vi.mocked(uploadToR2).mockImplementation(
        () => new Promise<void>((resolve) => releases.push(resolve)),
      );

      const pending = signAndUpload(
        await buildParams({ ogpImage: ogpPrepared() }),
      );
      await vi.waitFor(() => expect(uploadToR2).toHaveBeenCalledTimes(3));
      expect(vi.mocked(uploadToR2).mock.calls.map(([url]) => url)).toContain(
        'https://r2.test/og.png',
      );
      releases.forEach((release) => release());

      await expect(pending).resolves.toBeDefined();
    });

    it('署名の応答に OGP 画像の分が無い場合は、送信せずに null を返却。', async () => {
      const result = await signAndUpload(
        await buildParams({ ogpImage: ogpPrepared() }),
      );

      await expect(result.ogpUpload).resolves.toBeNull();
      expect(uploadToR2).toHaveBeenCalledTimes(2);
    });

    it('更新する文書の指定が無い場合は、署名の要求にも指定を付けない。', async () => {
      await signAndUpload(await buildParams());

      expect(requestUploadSign).toHaveBeenCalledWith(
        expect.anything(),
        undefined,
        undefined,
        '7days',
        undefined,
        undefined,
      );
    });

    it('本体のアップロードが失敗した場合は、その例外を送出。', async () => {
      vi.mocked(uploadToR2).mockRejectedValue(new Error('アップロード失敗'));

      await expect(signAndUpload(await buildParams())).rejects.toThrow(
        'アップロード失敗',
      );
    });

    it('1 件のアップロードが失敗した後は、残りが完了しても進捗を通知しない。', async () => {
      let finishRemaining!: () => void;
      vi.mocked(uploadToR2).mockImplementation((url) =>
        String(url).endsWith('a.png')
          ? Promise.reject(new Error('アップロード失敗'))
          : new Promise<void>((resolve) => {
              finishRemaining = resolve;
            }),
      );
      const events: PipelineProgressInfo[] = [];

      await expect(
        signAndUpload({
          ...(await buildParams()),
          onProgress: (progress) => events.push(progress),
        }),
      ).rejects.toThrow('アップロード失敗');
      const eventsAtFailure = [...events];
      finishRemaining();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(events).toEqual(eventsAtFailure);
    });

    it('署名の発行が失敗した場合は、アップロードせずにその例外を送出。', async () => {
      vi.mocked(requestUploadSign).mockRejectedValue(new Error('署名失敗'));

      await expect(signAndUpload(await buildParams())).rejects.toThrow(
        '署名失敗',
      );
      expect(uploadToR2).not.toHaveBeenCalled();
    });
  });

  describe('buildAttachmentCommits', () => {
    it('画像が無い場合は、空の配列を返却。', () => {
      expect(buildAttachmentCommits([], new Map(), new Map())).toEqual([]);
    });

    /** 署名の応答の 1 件分を作る。 */
    const signed = (name: string) => ({
      fileId: `id-${name}`,
      fileName: name,
      r2Key: `permanent/uploads/id-${name}/${name}`,
      uploadUrl: `https://r2.test/${name}`,
    });

    it('圧縮した画像は、圧縮後の大きさと MIME タイプを登録。', () => {
      const result = buildAttachmentCommits(
        [asset('a.png')],
        new Map([['a.png', signed('a.webp')]]),
        new Map([['a.png', compressed('a.webp')]]),
      );

      expect(result).toEqual([
        {
          id: 'id-a.webp',
          fileName: 'a.webp',
          fileSize: 1,
          mimeType: 'image/webp',
          r2Key: 'permanent/uploads/id-a.webp/a.webp',
        },
      ]);
    });

    it('圧縮の結果を採用しなかった画像は、圧縮結果の大きさと原本の MIME タイプを登録。', () => {
      const result = buildAttachmentCommits(
        [asset('a.png')],
        new Map([['a.png', signed('a.png')]]),
        new Map([['a.png', { ...compressed('a.png'), wasCompressed: false }]]),
      );

      expect(result[0]).toMatchObject({ fileSize: 1, mimeType: 'image/png' });
    });

    it('圧縮の結果が無い画像は、原本の大きさと MIME タイプを登録。', () => {
      const result = buildAttachmentCommits(
        [asset('a.png')],
        new Map([['a.png', signed('a.png')]]),
        new Map(),
      );

      expect(result[0]).toMatchObject({ fileSize: 3, mimeType: 'image/png' });
    });

    it('入力と同じ順に、署名の情報と対応づけて返却。', () => {
      const result = buildAttachmentCommits(
        [asset('b.png'), asset('a.png')],
        new Map([
          ['a.png', signed('a.png')],
          ['b.png', signed('b.png')],
        ]),
        new Map(),
      );

      expect(result.map((item) => item.id)).toEqual(['id-b.png', 'id-a.png']);
    });
  });

  describe('commitWithOgpFallback', () => {
    const ogpImage = { r2Key: 'permanent/uploads/og/og.png', fileSize: 3 };
    const payload: { title: string; ogpImage?: typeof ogpImage } = {
      title: 't',
    };

    it('OGP 画像がある場合は、画像を付けて 1 回だけ送信。', async () => {
      const send = vi.fn(async (_payload: object) => 'ok');

      const result = await commitWithOgpFallback(payload, ogpImage, send);

      expect(result).toBe('ok');
      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith({ title: 't', ogpImage });
    });

    it('OGP 画像がない場合は、要求をそのまま 1 回だけ送信。', async () => {
      const send = vi.fn(async (_payload: object) => 'ok');

      await commitWithOgpFallback(payload, null, send);

      expect(send).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledWith({ title: 't' });
      expect(send.mock.calls[0][0]).not.toHaveProperty('ogpImage');
    });

    it('画像が原因の拒否の場合は、画像なしでやり直した結果を返却。', async () => {
      const send = vi
        .fn()
        .mockRejectedValueOnce(new ApiError(OGP_IMAGE_PROTECTED_MESSAGE, 400))
        .mockResolvedValueOnce('retried');

      const result = await commitWithOgpFallback(payload, ogpImage, send);

      expect(result).toBe('retried');
      expect(send).toHaveBeenCalledTimes(2);
      expect(send).toHaveBeenNthCalledWith(1, { title: 't', ogpImage });
      expect(send).toHaveBeenNthCalledWith(2, { title: 't' });
      expect(send.mock.calls[1][0]).not.toHaveProperty('ogpImage');
    });

    it('やり直しも失敗した場合は、その例外を送出。', async () => {
      const send = vi
        .fn()
        .mockRejectedValueOnce(new ApiError(OGP_IMAGE_PROTECTED_MESSAGE, 400))
        .mockRejectedValueOnce(new Error('再度の失敗'));

      await expect(
        commitWithOgpFallback(payload, ogpImage, send),
      ).rejects.toThrow('再度の失敗');
    });

    it('画像が原因でない失敗は、やり直さずに送出。', async () => {
      const send = vi.fn().mockRejectedValue(new ApiError('別の理由', 400));

      await expect(
        commitWithOgpFallback(payload, ogpImage, send),
      ).rejects.toThrow('別の理由');
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('ステータスが違う場合は、同じメッセージでもやり直さずに送出。', async () => {
      const send = vi
        .fn()
        .mockRejectedValue(new ApiError(OGP_IMAGE_PROTECTED_MESSAGE, 409));

      await expect(
        commitWithOgpFallback(payload, ogpImage, send),
      ).rejects.toThrow(OGP_IMAGE_PROTECTED_MESSAGE);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it('OGP 画像がない場合の失敗は、やり直さずに送出。', async () => {
      const send = vi
        .fn()
        .mockRejectedValue(new ApiError(OGP_IMAGE_PROTECTED_MESSAGE, 400));

      await expect(commitWithOgpFallback(payload, null, send)).rejects.toThrow(
        OGP_IMAGE_PROTECTED_MESSAGE,
      );
      expect(send).toHaveBeenCalledTimes(1);
    });
  });
});
