import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedAsset } from '../../../markdown/reconcile';
import {
  assertCompressedImagesWithinSingleFileLimit,
  compressImagesConcurrently,
  type CompressedImageResult,
} from '../../../storage';
import { optimizeAssets, type PipelineProgressInfo } from '../steps';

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
});
