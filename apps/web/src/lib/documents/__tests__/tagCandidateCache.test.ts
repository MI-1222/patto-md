import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TagCountResponse } from '@patto-md/shared';
import {
  clearTagCandidates,
  getTagCandidates,
  tagCandidateScopeKey,
} from '../tagCandidateCache';

const sample: TagCountResponse = {
  items: [{ tag: 'rust', count: 3 }],
  basis: 'all',
};

describe('タグの候補のキャッシュ(src/lib/documents/tagCandidateCache.ts)', () => {
  beforeEach(() => {
    clearTagCandidates();
  });

  describe('tagCandidateScopeKey', () => {
    it('範囲ごとに、異なるキーにする。', () => {
      const keys = new Set([
        tagCandidateScopeKey({}),
        tagCandidateScopeKey({ mine: true }),
        tagCandidateScopeKey({ folder: 'a' }),
        tagCandidateScopeKey({ folder: 'a', descendants: true }),
        tagCandidateScopeKey({ folder: 'b' }),
      ]);
      expect(keys.size).toBe(5);
    });

    it('フォルダの範囲でも、mine の有無を区別する。', () => {
      expect(tagCandidateScopeKey({ folder: 'a', mine: true })).not.toBe(
        tagCandidateScopeKey({ folder: 'a' }),
      );
    });

    it('フォルダを指定しない場合は、子孫の指定を無視する。', () => {
      expect(tagCandidateScopeKey({ descendants: true })).toBe(
        tagCandidateScopeKey({}),
      );
    });
  });

  describe('getTagCandidates', () => {
    it('同じ範囲では、2 回目から取得せず、覚えた結果を返す。', async () => {
      const fetcher = vi.fn().mockResolvedValue(sample);
      await getTagCandidates({ mine: true }, fetcher);
      const second = await getTagCandidates({ mine: true }, fetcher);
      expect(second).toEqual(sample);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('取得中に同じ範囲で呼ばれても、取得は 1 回にまとめる。', async () => {
      const fetcher = vi.fn().mockResolvedValue(sample);
      await Promise.all([
        getTagCandidates({}, fetcher),
        getTagCandidates({}, fetcher),
      ]);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('範囲が違えば、それぞれ取得する。', async () => {
      const fetcher = vi.fn().mockResolvedValue(sample);
      await getTagCandidates({}, fetcher);
      await getTagCandidates({ mine: true }, fetcher);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('取得に失敗した場合は覚えず、次の呼び出しで取り直す。', async () => {
      const fetcher = vi
        .fn()
        .mockRejectedValueOnce(new Error('失敗'))
        .mockResolvedValueOnce(sample);
      await expect(getTagCandidates({}, fetcher)).rejects.toThrow('失敗');
      await expect(getTagCandidates({}, fetcher)).resolves.toEqual(sample);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('捨てる前の取得が後から失敗しても、取り直した新しい結果は消さない。', async () => {
      let rejectOld: (reason: Error) => void = () => {};
      const oldFetcher = vi.fn(
        () =>
          new Promise<TagCountResponse>((_, reject) => {
            rejectOld = reject;
          }),
      );
      const oldPromise = getTagCandidates({}, oldFetcher);
      const oldSettled = oldPromise.catch(() => undefined);
      clearTagCandidates();
      const fresh = vi.fn().mockResolvedValue(sample);
      await getTagCandidates({}, fresh);
      rejectOld(new Error('古い取得の失敗'));
      await oldSettled;
      await getTagCandidates({}, fresh);
      expect(fresh).toHaveBeenCalledTimes(1);
    });

    it('捨てた後は、取り直す。', async () => {
      const fetcher = vi.fn().mockResolvedValue(sample);
      await getTagCandidates({}, fetcher);
      clearTagCandidates();
      await getTagCandidates({}, fetcher);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
  });
});
