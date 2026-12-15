import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { RUN_ABORTED_MESSAGE, describeBulkError, runBulk } from '../bulk';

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

    it('回数の上限 (429) で断られた文書は、示された秒数だけ待ち、同じ文書をやり直して成功にする。', async () => {
      const waits: number[] = [];
      const attempts: Record<string, number> = {};
      const results = await runBulk(
        ['a', 'b', 'c'],
        async (id) => {
          attempts[id] = (attempts[id] ?? 0) + 1;
          if (id === 'b' && attempts[id] === 1) {
            throw new ApiError('上限を超えました。', 429, undefined, {
              retryAfterSeconds: 30,
            });
          }
        },
        {
          concurrency: 1,
          sleep: async (milliseconds) => {
            waits.push(milliseconds);
          },
        },
      );

      expect(results.map((result) => result.error)).toEqual([null, null, null]);
      expect(attempts).toEqual({ a: 1, b: 2, c: 1 });
      expect(waits).toEqual([30000]);
    });

    /** 回数の上限で断られたことを表す例外。 */
    const rateLimited = (retryAfterSeconds?: number) =>
      new ApiError('上限を超えました。', 429, undefined, { retryAfterSeconds });

    it('回数の上限で待つ間は、他の対象も始めず、待ち終えてから再開する。', async () => {
      const events: string[] = [];
      let released = false;
      const results = await runBulk(
        ['a', 'b', 'c', 'd'],
        async (id) => {
          events.push(`始め:${id}`);
          if (id === 'a' && !released) {
            released = true;
            throw rateLimited(5);
          }
        },
        {
          concurrency: 1,
          sleep: async (milliseconds) => {
            events.push(`待つ:${milliseconds}`);
          },
          onRateLimitWait: (seconds) => events.push(`通知:${seconds}`),
        },
      );

      expect(results.every((result) => result.error === null)).toBe(true);
      expect(events).toEqual([
        '始め:a',
        '通知:5',
        '待つ:5000',
        '通知:null',
        '始め:a',
        '始め:b',
        '始め:c',
        '始め:d',
      ]);
    });

    it('並列の処理の 1 件が断られたら、他の処理も、新しい対象を始めずに待つ。', async () => {
      const started: string[] = [];
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      let rejected = false;
      const run = runBulk(
        ['a', 'b', 'c', 'd', 'e'],
        async (id) => {
          started.push(id);
          if (id === 'a' && !rejected) {
            rejected = true;
            throw rateLimited(1);
          }
        },
        {
          concurrency: 3,
          sleep: () => waiting,
        },
      );
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 5));

      // a が断られた時点で、b と c は実行中だったが、d と e は始めていない。
      expect(started).toEqual(['a', 'b', 'c']);

      release();
      const results = await run;
      expect(results.every((result) => result.error === null)).toBe(true);
      expect(started.sort()).toEqual(['a', 'a', 'b', 'c', 'd', 'e']);
    });

    it('同じ対象が上限を超えて断られ続けたら、その断りを失敗として記録する。', async () => {
      const worker = vi.fn(async () => {
        throw rateLimited(2);
      });
      const results = await runBulk(['a'], worker, {
        maxRateLimitRetries: 2,
        sleep: async () => undefined,
      });

      expect(worker).toHaveBeenCalledTimes(3);
      expect(results[0].error).toBe('上限を超えました。');
    });

    it('回数の上限以外の失敗は、待たず、やり直さない。', async () => {
      const sleep = vi.fn(async () => undefined);
      const worker = vi.fn(async () => {
        throw new ApiError('見つかりません。', 404);
      });
      const results = await runBulk(['a'], worker, { sleep });

      expect(worker).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
      expect(results[0].error).toBe('見つかりません。');
    });

    it.each([
      ['示されない', undefined, 60000],
      ['0 秒', 0, 1000],
      ['極端に長い', 3600, 120000],
    ])(
      '待つ秒数が%sときは、%s → %i ミリ秒にする。',
      async (_label, seconds, expected) => {
        const waits: number[] = [];
        let thrown = false;
        await runBulk(
          ['a'],
          async () => {
            if (!thrown) {
              thrown = true;
              throw rateLimited(seconds);
            }
          },
          {
            sleep: async (milliseconds) => {
              waits.push(milliseconds);
            },
          },
        );

        expect(waits).toEqual([expected]);
      },
    );

    it('中止の合図で、待機を打ち切り、始めていない対象を中止の失敗として返す。', async () => {
      const controller = new AbortController();
      const worker = vi.fn(async (id: string) => {
        if (id === 'b') throw rateLimited(30);
      });
      const results = await runBulk(['a', 'b', 'c'], worker, {
        concurrency: 1,
        signal: controller.signal,
        sleep: (_milliseconds, signal) =>
          new Promise<void>((resolve) => {
            controller.abort();
            signal?.addEventListener('abort', () => resolve());
            resolve();
          }),
      });

      expect(results.map((result) => result.error)).toEqual([
        null,
        RUN_ABORTED_MESSAGE,
        RUN_ABORTED_MESSAGE,
      ]);
      expect(worker).toHaveBeenCalledTimes(2);
    });

    it('進捗は、やり直しの分を数えず、対象ごとの完了だけを数える。', async () => {
      const progress: number[] = [];
      let thrown = false;
      await runBulk(
        ['a', 'b'],
        async (id) => {
          if (id === 'a' && !thrown) {
            thrown = true;
            throw rateLimited(1);
          }
        },
        {
          concurrency: 1,
          sleep: async () => undefined,
          onProgress: (completed) => progress.push(completed),
        },
      );

      expect(progress).toEqual([1, 2]);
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
