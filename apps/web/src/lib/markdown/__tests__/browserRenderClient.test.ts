import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BROWSER_RENDER_TIMEOUT_MS,
  BrowserRenderCancelledError,
  BrowserRenderFailedError,
  startBrowserRender,
  type BrowserRenderWorkerLike,
} from '../browserRenderClient';
import type { BrowserRenderResponse } from '../browserRenderMessages';

/** 返事を手元で送れる、テスト用の Worker。 */
function createFakeWorker() {
  const worker: BrowserRenderWorkerLike & {
    reply(response: BrowserRenderResponse): void;
    fail(): void;
    failToReceive(): void;
  } = {
    onmessage: null,
    onmessageerror: null,
    onerror: null,
    postMessage: vi.fn(),
    terminate: vi.fn(),
    reply(response) {
      worker.onmessage?.({
        data: response,
      } as MessageEvent<BrowserRenderResponse>);
    },
    fail() {
      worker.onerror?.(new Event('error') as ErrorEvent);
    },
    failToReceive() {
      worker.onmessageerror?.(new Event('messageerror') as MessageEvent);
    },
  };
  return worker;
}

describe('Markdown の描画の開始 (`startBrowserRender`)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('Worker へ依頼を送り、返ってきた HTML で解決して、Worker を止めることに成功。', async () => {
    const worker = createFakeWorker();

    const job = startBrowserRender(
      '# 題\n',
      { assetBaseUrl: 'https://api.example.test' },
      { createWorker: () => worker },
    );
    expect(worker.postMessage).toHaveBeenCalledWith({
      markdown: '# 題\n',
      assetBaseUrl: 'https://api.example.test',
    });
    worker.reply({ ok: true, html: '<h1>題</h1>' });

    await expect(job.result).resolves.toBe('<h1>題</h1>');
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('タイトルを、Worker への依頼に含めることに成功。', async () => {
    const worker = createFakeWorker();

    const job = startBrowserRender(
      '# 題\n',
      { documentTitle: '題' },
      { createWorker: () => worker },
    );
    worker.reply({ ok: true, html: '' });
    await job.result;

    expect(worker.postMessage).toHaveBeenCalledWith({
      markdown: '# 題\n',
      documentTitle: '題',
    });
  });

  it('描画の失敗の返事で、内容を添えて拒否することに成功。', async () => {
    const worker = createFakeWorker();
    const job = startBrowserRender('x', {}, { createWorker: () => worker });

    worker.reply({ ok: false, message: 'スタックの溢れ' });

    await expect(job.result).rejects.toThrow(BrowserRenderFailedError);
    await expect(job.result).rejects.toThrow('スタックの溢れ');
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('Worker を作れない場合は、メインスレッドで描かず、失敗にすることに成功。', async () => {
    const job = startBrowserRender('x', {}, { createWorker: () => null });

    await expect(job.result).rejects.toThrow(BrowserRenderFailedError);
  });

  it('Worker の実行のエラーで、失敗にして Worker を止めることに成功。', async () => {
    const worker = createFakeWorker();
    const job = startBrowserRender('x', {}, { createWorker: () => worker });

    worker.fail();

    await expect(job.result).rejects.toThrow(BrowserRenderFailedError);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('結果の復元に失敗した場合は、時間切れを待たず、失敗にして Worker を止めることに成功。', async () => {
    const worker = createFakeWorker();
    const job = startBrowserRender('x', {}, { createWorker: () => worker });

    worker.failToReceive();

    await expect(job.result).rejects.toThrow(
      '描画の結果を受け取れませんでした。',
    );
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('時間切れの直前までは、失敗にせず待つことに成功。', async () => {
    vi.useFakeTimers();
    const worker = createFakeWorker();
    const job = startBrowserRender(
      'x',
      {},
      { createWorker: () => worker, timeoutMs: 1000 },
    );
    const settled = vi.fn();
    job.result.then(settled, settled);

    await vi.advanceTimersByTimeAsync(999);

    expect(settled).not.toHaveBeenCalled();
    expect(worker.terminate).not.toHaveBeenCalled();
    worker.reply({ ok: true, html: '<p>x</p>' });
    await expect(job.result).resolves.toBe('<p>x</p>');
  });

  it('描画が終わった後は、時間切れのタイマーが残らないことに成功。', async () => {
    vi.useFakeTimers();
    const worker = createFakeWorker();
    const job = startBrowserRender('x', {}, { createWorker: () => worker });

    worker.reply({ ok: true, html: '<p>x</p>' });
    await job.result;

    expect(vi.getTimerCount()).toBe(0);
  });

  it('既定の時間切れが 60 秒であることに成功。', async () => {
    vi.useFakeTimers();
    const worker = createFakeWorker();
    const job = startBrowserRender('x', {}, { createWorker: () => worker });
    const settled = vi.fn();
    job.result.then(settled, settled);

    await vi.advanceTimersByTimeAsync(BROWSER_RENDER_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(BROWSER_RENDER_TIMEOUT_MS).toBe(60_000);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('Worker の実装が無い環境で、メインスレッドで描かず、失敗にすることに成功。', async () => {
    vi.stubGlobal('Worker', undefined);

    const job = startBrowserRender('x');

    await expect(job.result).rejects.toThrow(BrowserRenderFailedError);
  });

  it('既定の作成処理が、モジュール形式の Worker を作って依頼を送ることに成功。', async () => {
    const created: Array<{ url: URL; options: WorkerOptions | undefined }> = [];
    const postMessage = vi.fn();
    vi.stubGlobal(
      'Worker',
      class {
        onmessage: unknown = null;
        onmessageerror: unknown = null;
        onerror: unknown = null;
        postMessage = postMessage;
        terminate = vi.fn();
        constructor(url: URL, options?: WorkerOptions) {
          created.push({ url, options });
        }
      },
    );

    const job = startBrowserRender('# 題', { assetBaseUrl: 'https://a.test' });
    job.cancel();
    await expect(job.result).rejects.toThrow(BrowserRenderCancelledError);

    expect(created).toHaveLength(1);
    expect(created[0].url.pathname).toMatch(/browserRenderWorker\.ts$/);
    expect(created[0].options).toEqual({ type: 'module' });
    expect(postMessage).toHaveBeenCalledWith({
      markdown: '# 題',
      assetBaseUrl: 'https://a.test',
    });
  });

  it('Worker の作成が例外になる環境で、失敗にすることに成功。', async () => {
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('作成できません');
        }
      },
    );

    const job = startBrowserRender('x');

    await expect(job.result).rejects.toThrow(BrowserRenderFailedError);
  });

  it('時間内に返事が無い場合は、失敗にして Worker を止めることに成功。', async () => {
    vi.useFakeTimers();
    const worker = createFakeWorker();
    const job = startBrowserRender(
      'x',
      {},
      { createWorker: () => worker, timeoutMs: 1000 },
    );
    const assertion = expect(job.result).rejects.toThrow(
      '描画が時間内に終わりませんでした。',
    );

    await vi.advanceTimersByTimeAsync(1000);

    await assertion;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('取り消すと、取り消しの理由で拒否して Worker を止め、後の返事を無視することに成功。', async () => {
    const worker = createFakeWorker();
    const job = startBrowserRender('x', {}, { createWorker: () => worker });

    job.cancel();
    worker.reply({ ok: true, html: '<p>x</p>' });

    await expect(job.result).rejects.toThrow(BrowserRenderCancelledError);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('描画が終わった後に取り消しても、結果は変わらないことに成功。', async () => {
    const worker = createFakeWorker();
    const job = startBrowserRender('x', {}, { createWorker: () => worker });
    worker.reply({ ok: true, html: '<p>x</p>' });

    job.cancel();

    await expect(job.result).resolves.toBe('<p>x</p>');
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});
