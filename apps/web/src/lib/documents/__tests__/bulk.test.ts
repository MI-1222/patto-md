import { describe, expect, it, vi } from 'vitest';
import { describeBulkError, runBulk } from '../bulk';

/** 指定のミリ秒の後に解決する。 */
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('一括の処理(src/lib/documents/bulk.ts)', () => {
  describe('runBulk', () => {
    it('対象の並びと同じ順序で、成否を返す。', async () => {
      const results = await runBulk(['a', 'b', 'c'], async (id) => {
        if (id === 'b') throw new Error('失敗しました。');
      });

      expect(results.map((result) => result.target)).toEqual(['a', 'b', 'c']);
      expect(results.map((result) => result.error)).toEqual([
        null,
        '失敗しました。',
        null,
      ]);
    });

    it('1 件が失敗しても、残りの対象の処理を続ける。', async () => {
      const worker = vi.fn(async (id: string) => {
        if (id === 'a') throw new Error('x');
      });

      await runBulk(['a', 'b', 'c', 'd'], worker, { concurrency: 1 });

      expect(worker).toHaveBeenCalledTimes(4);
    });

    it('同時に動かす数を、指定の値までに抑える。', async () => {
      let running = 0;
      let peak = 0;
      await runBulk(
        Array.from({ length: 8 }, (_, index) => index),
        async () => {
          running++;
          peak = Math.max(peak, running);
          await sleep(5);
          running--;
        },
        { concurrency: 3 },
      );

      expect(peak).toBe(3);
    });

    it('対象が同時実行数より少なくても、対象の数だけ動かす。', async () => {
      let peak = 0;
      let running = 0;
      await runBulk(
        ['a', 'b'],
        async () => {
          running++;
          peak = Math.max(peak, running);
          await sleep(5);
          running--;
        },
        { concurrency: 10 },
      );

      expect(peak).toBe(2);
    });

    it('1 件ごとに、完了した数と全体の数を通知する。', async () => {
      const onProgress = vi.fn();

      await runBulk(['a', 'b', 'c'], async () => {}, {
        concurrency: 1,
        onProgress,
      });

      expect(onProgress.mock.calls).toEqual([
        [1, 3],
        [2, 3],
        [3, 3],
      ]);
    });

    it('対象が空なら、何も呼ばず空の結果を返す。', async () => {
      const worker = vi.fn();

      expect(await runBulk([], worker)).toEqual([]);
      expect(worker).not.toHaveBeenCalled();
    });
  });

  describe('describeBulkError', () => {
    it('例外のメッセージを返し、読み取れないときは既定の文言を返す。', () => {
      expect(describeBulkError(new Error('通信に失敗。'))).toBe('通信に失敗。');
      expect(describeBulkError(new Error(''))).toContain('原因が分からない');
      expect(describeBulkError('文字列')).toContain('原因が分からない');
    });
  });
});
