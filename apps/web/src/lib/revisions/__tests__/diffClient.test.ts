import { describe, expect, it, vi } from 'vitest';
import * as diffModule from '../diff';
import { DiffTooLargeError } from '../diff';
import {
  DiffCancelledError,
  startDiff,
  type DiffWorkerLike,
} from '../diffClient';
import type { DiffWorkerResponse } from '../diffWorkerMessages';

/** 返事を手元で送れる、テスト用の Worker。 */
function createFakeWorker() {
  const worker: DiffWorkerLike & {
    reply(response: DiffWorkerResponse): void;
    fail(): void;
  } = {
    onmessage: null,
    onerror: null,
    postMessage: vi.fn(),
    terminate: vi.fn(),
    reply(response) {
      worker.onmessage?.({
        data: response,
      } as MessageEvent<DiffWorkerResponse>);
    },
    fail() {
      worker.onerror?.(new Event('error') as ErrorEvent);
    },
  };
  return worker;
}

describe('差分の計算の開始 (`startDiff`)', () => {
  it('Worker へ依頼を送り、返ってきた結果で解決して、Worker を止める。', async () => {
    const worker = createFakeWorker();
    const options = { deferWordDiff: true };

    const job = startDiff('a\n', 'b\n', options, {
      createWorker: () => worker,
    });
    expect(worker.postMessage).toHaveBeenCalledWith({
      oldText: 'a\n',
      newText: 'b\n',
      options,
    });
    const result = { rows: [], stats: { added: 1, removed: 1 } };
    worker.reply({ ok: true, result });

    await expect(job.result).resolves.toBe(result);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('Worker が上限の超過を返したら、`DiffTooLargeError` で拒否する。', async () => {
    const worker = createFakeWorker();
    const job = startDiff('a', 'b', {}, { createWorker: () => worker });

    worker.reply({ ok: false, tooLarge: true, message: '大きすぎる。' });

    await expect(job.result).rejects.toBeInstanceOf(DiffTooLargeError);
  });

  it('Worker が上限以外の失敗を返したら、その内容の `Error` で拒否する。', async () => {
    const worker = createFakeWorker();
    const job = startDiff('a', 'b', {}, { createWorker: () => worker });

    worker.reply({ ok: false, tooLarge: false, message: '想定外の失敗。' });

    await expect(job.result).rejects.toThrow('想定外の失敗。');
  });

  it('取り消すと、Worker を止め、`DiffCancelledError` で拒否する。後から届いた返事は無視する。', async () => {
    const worker = createFakeWorker();
    const job = startDiff('a', 'b', {}, { createWorker: () => worker });

    job.cancel();
    worker.reply({
      ok: true,
      result: { rows: [], stats: { added: 0, removed: 0 } },
    });

    await expect(job.result).rejects.toBeInstanceOf(DiffCancelledError);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('計算が終わった後に取り消しても、結果は変わらない。', async () => {
    const worker = createFakeWorker();
    const job = startDiff('a', 'b', {}, { createWorker: () => worker });
    const result = { rows: [], stats: { added: 0, removed: 0 } };
    worker.reply({ ok: true, result });

    job.cancel();

    await expect(job.result).resolves.toBe(result);
  });

  it('Worker を作れない環境では、メインスレッドで計算して解決する。', async () => {
    const job = startDiff('a\nb\n', 'a\nc\n', {}, { createWorker: () => null });

    const result = await job.result;

    expect(result.stats).toEqual({ added: 1, removed: 1 });
  });

  it('Worker がエラーを起こしたら、メインスレッドで計算し直して解決する。', async () => {
    const worker = createFakeWorker();
    const job = startDiff(
      'a\nb\n',
      'a\nc\n',
      {},
      { createWorker: () => worker },
    );

    worker.fail();

    const result = await job.result;
    expect(result.stats).toEqual({ added: 1, removed: 1 });
    expect(worker.terminate).toHaveBeenCalled();
  });

  it('メインスレッドの計算が上限を超えたら、`DiffTooLargeError` で拒否する。', async () => {
    const job = startDiff(
      'a\nb\nc',
      'a\nX\nc',
      { maxEditLength: 1 },
      { createWorker: () => null },
    );

    await expect(job.result).rejects.toBeInstanceOf(DiffTooLargeError);
  });

  it('メインスレッドの計算は、指定が大きくても、既定の上限までで打ち切る。', async () => {
    // 3,001 行の全変更は、編集の数が既定の上限 (6,000) を超える。
    const lines = (prefix: string) =>
      Array.from({ length: 3001 }, (_, i) => `${prefix}${i}`).join('\n');

    const job = startDiff(
      lines('o'),
      lines('n'),
      { maxEditLength: 1_000_000, timeoutMs: 60_000 },
      { createWorker: () => null },
    );

    await expect(job.result).rejects.toBeInstanceOf(DiffTooLargeError);
  });

  it('Worker へは、指定した上限をそのまま渡す。', () => {
    const worker = createFakeWorker();
    const options = { maxEditLength: 20_000, timeoutMs: 6000 };

    startDiff('a', 'b', options, { createWorker: () => worker });

    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ options }),
    );
  });

  it('メインスレッドでの計算の開始前に取り消すと、計算せずに拒否する。', async () => {
    const computeSpy = vi.spyOn(diffModule, 'computeDiff');
    const job = startDiff('a', 'b', {}, { createWorker: () => null });

    job.cancel();

    await expect(job.result).rejects.toBeInstanceOf(DiffCancelledError);
    // 予約済みの計算が走らないことを、次のタスクまで待って確かめる。
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(computeSpy).not.toHaveBeenCalled();
  });
});
